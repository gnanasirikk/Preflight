// use-search-params-without-suspense: a client component calls useSearchParams() and is rendered
// by a statically prerendered page or layout with no <Suspense> boundary above it. The build fails
// with "useSearchParams() should be wrapped in a suspense boundary at page ...".
import * as path from "path";
import { Node, SourceFile, SyntaxKind } from "ts-morph";
import { ProjectContext, appFileKind } from "../context";
import { defaultExportFunction, enclosingFunction, exportedConst, importMap, isForcedDynamic } from "../ast";
import { Finding } from "../types";

function callsUseSearchParams(sf: SourceFile): Node | undefined {
  const names = [...importMap(sf)].filter(([, v]) => v.module === "next/navigation" && v.imported === "useSearchParams").map(([k]) => k);
  if (names.length === 0) return undefined;
  return sf.getDescendantsOfKind(SyntaxKind.CallExpression).find((c) => names.includes(c.getExpression().getText()));
}

// A loading.* file in `dir` or any parent up to the app folder wraps the segment in Suspense.
function hasLoadingAbove(ctx: ProjectContext, dir: string, includeSelf: boolean): boolean {
  let d = includeSelf ? dir : path.posix.dirname(dir);
  while (/(^|\/)app(\/|$)/.test(d)) {
    if (["tsx", "jsx", "js", "ts"].some((e) => ctx.has(`${d}/loading.${e}`))) return true;
    if (/(^|\/)app$/.test(d)) break;
    d = path.posix.dirname(d);
  }
  return false;
}

// A route under a [param] segment is rendered per request (not prerendered) unless that segment's
// page or a layout above it lists params with generateStaticParams, or the app is a static export.
function isRenderedPerRequest(ctx: ProjectContext, dir: string): boolean {
  if (!/\/\[[^/]+\]/.test(dir) || /output\s*:\s*['"]export['"]/.test(ctx.nextConfigText)) return false;
  for (let d = dir; /(^|\/)app(\/|$)/.test(d) && !/(^|\/)app$/.test(d); d = path.posix.dirname(d)) {
    for (const f of ["page", "layout"]) for (const e of ["tsx", "ts", "jsx", "js"]) {
      if (/export\s+(async\s+)?function\s+generateStaticParams\b|export\s+(const|let)\s+generateStaticParams\b/.test(ctx.read(`${d}/${f}.${e}`) ?? "")) return false;
    }
  }
  return true;
}

function insideSuspense(node: Node): boolean {
  return !!node.getFirstAncestor((a) => {
    if (!Node.isJsxElement(a)) return false;
    const tag = a.getOpeningElement().getTagNameNode().getText();
    return tag === "Suspense" || tag === "React.Suspense";
  });
}

// Name of the component function around a node (function Foo / const Foo = () => ...).
function componentName(node: Node): string | undefined {
  for (let fn: Node | undefined = Node.isFunctionDeclaration(node) || Node.isArrowFunction(node) || Node.isFunctionExpression(node) ? node : enclosingFunction(node); fn; fn = enclosingFunction(fn)) {
    const name = Node.isFunctionDeclaration(fn) ? fn.getName() : (() => { const p = fn!.getParent(); return p && Node.isVariableDeclaration(p) ? p.getName() : undefined; })();
    if (name && /^[A-Z]/.test(name)) return name;
  }
  return undefined;
}

function jsxElementsNamed(sf: SourceFile, name: string): Node[] {
  return [...sf.getDescendantsOfKind(SyntaxKind.JsxOpeningElement), ...sf.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement)].filter((e) => e.getTagNameNode().getText() === name);
}

// Is a JSX element covered by <Suspense>: directly, or because the component it sits in is itself
// only rendered inside <Suspense> in this file (Page -> <Suspense><Switcher/></Suspense> -> <Inner/>)?
function coveredBySuspense(sf: SourceFile, el: Node, depth = 0): boolean {
  if (insideSuspense(el)) return true;
  const owner = componentName(el);
  if (!owner || depth >= 4) return false;
  const uses = jsxElementsNamed(sf, owner);
  return uses.length > 0 && uses.every((u) => coveredBySuspense(sf, u, depth + 1));
}

const DYNAMIC_API_CALL = /\b(cookies|headers|draftMode|connection)\s*\(\s*\)/;

// Layouts from the page's folder up to app/: one that renders {children} inside <Suspense> covers
// the page; one that calls cookies()/headers() makes everything below it render per request.
function ancestorLayouts(ctx: ProjectContext, dir: string, includeSelf: boolean): string[] {
  const out: string[] = [];
  for (let d = includeSelf ? dir : path.posix.dirname(dir); /(^|\/)app(\/|$)/.test(d); d = path.posix.dirname(d)) {
    for (const e of ["tsx", "jsx", "js", "ts"]) if (ctx.has(`${d}/layout.${e}`)) out.push(`${d}/layout.${e}`);
    if (/(^|\/)app$/.test(d)) break;
  }
  return out;
}

function layoutWrapsChildrenInSuspense(ctx: ProjectContext, rel: string): boolean {
  const sf = ctx.sourceFile(rel);
  if (!sf || !sf.getFullText().includes("Suspense")) return false;
  return sf.getDescendantsOfKind(SyntaxKind.JsxExpression).some((e) => /^\{\s*(props\.)?children\s*\}$/.test(e.getText()) && insideSuspense(e));
}

function usesDynamicApi(ctx: ProjectContext, rel: string): boolean {
  const t = ctx.read(rel) ?? "";
  return /from\s+['"]next\/(headers|server)['"]/.test(t) && DYNAMIC_API_CALL.test(t);
}

export function detectUseSearchParamsWithoutSuspense(ctx: ProjectContext): Finding[] {
  const major = ctx.nextMajor;
  if (major != null && major < 14) return [];
  if (major === 14 && /missingSuspenseWithCSRBailout\s*:\s*false/.test(ctx.nextConfigText)) return [];

  // Files whose component calls useSearchParams().
  const users = new Map<string, number>();
  for (const rel of ctx.codeFiles) {
    const sf = ctx.sourceFile(rel);
    const call = sf && sf.getFullText().includes("useSearchParams") ? callsUseSearchParams(sf) : undefined;
    if (call) users.set(rel, call.getStartLineNumber());
  }
  if (users.size === 0) return [];

  const findings: Finding[] = [];
  for (const rel of ctx.codeFiles) {
    const kind = appFileKind(rel);
    if (kind !== "page" && kind !== "layout") continue;
    const sf = ctx.sourceFile(rel);
    if (!sf) continue;
    if (isForcedDynamic(sf) || exportedConst(sf, "dynamic") === "force-dynamic") continue;
    if (kind === "page" && /\bsearchParams\b/.test(sf.getFullText()) && !users.has(rel)) continue; // page reads searchParams prop: dynamic
    const dir = path.posix.dirname(rel);
    if (isRenderedPerRequest(ctx, dir)) continue;
    const layouts = ancestorLayouts(ctx, dir, kind === "page");
    if (layouts.some((l) => layoutWrapsChildrenInSuspense(ctx, l))) continue;
    if (usesDynamicApi(ctx, rel) || layouts.some((l) => usesDynamicApi(ctx, l))) continue;
    const loading = hasLoadingAbove(ctx, dir, kind === "page");

    if (users.has(rel)) {
      if (loading) continue;
      // Which component in this file calls the hook? If it is a local component that the page
      // renders inside <Suspense>, the page is fine.
      const call = callsUseSearchParams(sf)!;
      const owner = componentName(call);
      const def = defaultExportFunction(sf);
      const ownerIsPage = !owner || (def && (def === enclosingFunction(call) || componentName(def) === owner));
      if (!ownerIsPage && owner) {
        const els = jsxElementsNamed(sf, owner);
        if (els.length === 0 || els.every((e) => coveredBySuspense(sf, e))) continue;
      }
      findings.push({
        patternId: "use-search-params-without-suspense",
        filePath: rel,
        lineNumber: users.get(rel)!,
        severity: "HIGH",
        title: `${kind === "page" ? "Page" : "Layout"} calls useSearchParams() with no Suspense boundary`,
        description: `${rel} calls useSearchParams()${owner && !ownerIsPage ? ` in <${owner}>, which it renders outside <Suspense>` : " in its own component"}, and the route has no loading file. Search params are unknown while the page is prerendered, so next build fails with "useSearchParams() should be wrapped in a suspense boundary". Move the part that reads search params into a child component and wrap it in <Suspense fallback={...}>, add a loading.tsx, or make the page dynamic.`,
      });
      continue;
    }
    if (loading && kind === "page") continue;

    // Components imported into this page/layout that call useSearchParams, rendered outside <Suspense>.
    const imports = importMap(sf);
    for (const [local, { module, imported }] of imports) {
      const target = ctx.resolveLocal(rel, module);
      if (!target || !users.has(target)) continue;
      // The imported component may wrap its own search-params child in <Suspense>
      // (PostHogProvider -> <Suspense><PageView/></Suspense>): then rendering it is fine.
      const tsf = ctx.sourceFile(target);
      const hookCall = tsf ? callsUseSearchParams(tsf) : undefined;
      const owner = hookCall ? componentName(hookCall) : undefined;
      const exportedName = imported === "default" ? (tsf?.getFunctions().find((f) => f.isDefaultExport())?.getName() ?? componentName(defaultExportFunction(tsf!) ?? tsf!)) : imported;
      if (tsf && owner && owner !== exportedName) {
        const uses = jsxElementsNamed(tsf, owner);
        if (uses.length > 0 && uses.every((u) => coveredBySuspense(tsf, u))) continue;
      }
      const elements = jsxElementsNamed(sf, local);
      const unwrapped = elements.find((e) => !coveredBySuspense(sf, e));
      if (!unwrapped) continue;
      findings.push({
        patternId: "use-search-params-without-suspense",
        filePath: rel,
        lineNumber: unwrapped.getStartLineNumber(),
        severity: "HIGH",
        title: `<${local}> uses useSearchParams() outside a Suspense boundary`,
        description: `${rel} renders <${local}> (from ${target}), which calls useSearchParams(), and it is not inside <Suspense>${kind === "layout" ? " (a layout is not covered by its own loading file)" : " and the route has no loading file"}. Search params are unknown while the ${kind} is prerendered, so next build fails with "useSearchParams() should be wrapped in a suspense boundary". Wrap it: <Suspense fallback={null}><${local} /></Suspense>.`,
      });
      break;
    }
  }
  return findings;
}
