// browser-api-during-render: window, document, localStorage, sessionStorage or navigator used
// while a module loads or while a component renders. During `next build` pages are prerendered on
// the server, where these do not exist, so the build fails with "window is not defined". This holds
// for "use client" components too: they are still rendered on the server first.
import { Node, SourceFile, SyntaxKind } from "ts-morph";
import { ProjectContext, appFileKind } from "../context";
import { enclosingFunction, importMap } from "../ast";
import { serverRenderedFiles } from "../reach";
import { Finding } from "../types";

const BROWSER_GLOBALS = new Set(["window", "document", "localStorage", "sessionStorage", "navigator"]);
// Hooks whose callback runs during render (not after it, like useEffect). useSyncExternalStore is
// left out: on the server React calls only its third argument (getServerSnapshot).
const RENDER_TIME_HOOKS = new Set(["useState", "useMemo", "useReducer", "useRef"]);
const TYPEOF_GUARD = /typeof\s+(window|document|localStorage|navigator)\s*[!=]==?\s*['"]undefined['"]|['"]undefined['"]\s*[!=]==?\s*typeof\s+(window|document)/;

// Names the file declares itself, which shadow the browser globals.
function declaredNames(sf: SourceFile): Set<string> {
  const names = new Set<string>();
  const add = (n: Node | undefined) => {
    if (n && Node.isIdentifier(n)) names.add(n.getText());
  };
  for (const d of sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) add(d.getNameNode());
  for (const d of sf.getDescendantsOfKind(SyntaxKind.BindingElement)) add(d.getNameNode());
  for (const d of sf.getDescendantsOfKind(SyntaxKind.Parameter)) add(d.getNameNode());
  for (const d of sf.getDescendantsOfKind(SyntaxKind.FunctionDeclaration)) add(d.getNameNode());
  for (const d of sf.getDescendantsOfKind(SyntaxKind.ImportSpecifier)) add(d.getAliasNode() ?? d.getNameNode());
  for (const d of sf.getDescendantsOfKind(SyntaxKind.ImportClause)) add(d.getDefaultImport());
  return names;
}

// Is this identifier a reference to the global (not a property name, type, JSX attribute...)?
function isValueReference(id: Node): boolean {
  const p = id.getParent();
  if (!p) return false;
  if (Node.isPropertyAccessExpression(p) && p.getNameNode() === id) return false;
  if ((Node.isPropertyAssignment(p) || Node.isPropertySignature(p) || Node.isPropertyDeclaration(p) || Node.isMethodDeclaration(p)) && p.getNameNode() === id) return false;
  if (Node.isShorthandPropertyAssignment(p)) return true;
  if (Node.isBindingElement(p) && p.getPropertyNameNode() === id) return false; // const { document: doc } = ...
  if (Node.isJsxAttribute(p)) return false;
  if (Node.isTypeOfExpression(p)) return false; // `typeof window` is the safe check itself
  if (id.getFirstAncestor((a) => Node.isTypeNode(a))) return false;
  return true;
}

function functionName(fn: Node): string | undefined {
  if (Node.isFunctionDeclaration(fn) || Node.isFunctionExpression(fn)) {
    const n = fn.getName();
    if (n) return n;
  }
  const p = fn.getParent();
  if (p && Node.isVariableDeclaration(p)) return p.getName();
  // memo(() => ...), forwardRef(function (...) {...}) assigned to a variable
  if (p && Node.isCallExpression(p) && /(^|\.)(memo|forwardRef)$/.test(p.getExpression().getText())) {
    const v = p.getParent();
    if (v && Node.isVariableDeclaration(v)) return v.getName();
  }
  return undefined;
}

// A component's render body: a function named like a component, or the default export of a .tsx/.jsx file.
function isComponent(fn: Node, rel: string): boolean {
  const name = functionName(fn);
  if (name && /^[A-Z]/.test(name)) return true;
  if (!/\.(tsx|jsx|js)$/.test(rel)) return false;
  if (Node.isFunctionDeclaration(fn) && fn.isDefaultExport()) return true;
  const p = fn.getParent();
  return !!p && Node.isExportAssignment(p);
}

// The component function whose render runs this identifier (skipping render-time hook callbacks).
function renderFunction(id: Node): Node | undefined {
  let fn = enclosingFunction(id);
  while (fn) {
    const call = fn.getParent();
    if (call && Node.isCallExpression(call) && RENDER_TIME_HOOKS.has(call.getExpression().getText().replace(/^React\./, ""))) fn = enclosingFunction(call);
    else break;
  }
  return fn;
}

// A component the file does not export, and renders only behind a condition ({open && <Share/>}),
// is not rendered while the page is prerendered.
function jsxNamed(sf: SourceFile, name: string): Node[] {
  return [...sf.getDescendantsOfKind(SyntaxKind.JsxOpeningElement), ...sf.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement)].filter((e) => e.getTagNameNode().getText() === name);
}

// A component that is rendered only behind a condition ({open && <Share/>}), in this file and in
// every rendered file that imports it, does not render while the page is prerendered.
function onlyRenderedConditionally(ctx: ProjectContext, rel: string, sf: SourceFile, fn: Node | undefined, rendered: Set<string>): boolean {
  if (!fn) return false;
  const name = functionName(fn);
  if (!name) return false;
  const isDefault = (Node.isFunctionDeclaration(fn) && fn.isDefaultExport()) || sf.getExportAssignments().some((e) => e.getExpression().getText() === name);
  const exported = isDefault || (Node.isFunctionDeclaration(fn) && fn.isExported()) || sf.getVariableStatements().some((v) => v.isExported() && v.getDeclarations().some((d) => d.getName() === name)) || sf.getExportDeclarations().some((e) => e.getNamedExports().some((n) => n.getName() === name));
  const uses = jsxNamed(sf, name);
  if (exported) {
    // Page and layout files are rendered by Next.js itself, not through JSX we can see.
    if (appFileKind(rel)) return false;
    for (const other of rendered) {
      if (other === rel) continue;
      const osf = ctx.sourceFile(other);
      if (!osf) continue;
      for (const [local, { module, imported }] of importMap(osf)) {
        if ((imported === name || (isDefault && imported === "default")) && ctx.resolveLocal(other, module) === rel) uses.push(...jsxNamed(osf, local));
      }
    }
  }
  return uses.length > 0 && uses.every((u) => isConditionalOrCaught(u, renderFunction(u)));
}

// Where does the identifier run? "module" (on import), "render" (while a component renders), or null (later: effects, handlers).
function runsAt(id: Node, rel: string): "module" | "render" | null {
  let fn = enclosingFunction(id);
  if (!fn) return "module";
  // A callback passed to useState/useMemo/... runs during render, so look at the function around it.
  while (fn) {
    const call = fn.getParent();
    if (call && Node.isCallExpression(call) && RENDER_TIME_HOOKS.has(call.getExpression().getText().replace(/^React\./, ""))) {
      fn = enclosingFunction(call);
      if (!fn) return "module";
      continue;
    }
    break;
  }
  return isComponent(fn, rel) ? "render" : null;
}

// Code between the identifier and `stop` that only runs sometimes, or cannot crash the render:
//   try { ... } catch        the ReferenceError is caught
//   a && b, a ? b : c, if    e.g. {open && createPortal(..., document.body)}: open is false while prerendering
//   if (...) return null;    an earlier early return, e.g. if (!mounted) return null
function isConditionalOrCaught(id: Node, stop: Node | undefined): boolean {
  let child: Node = id;
  for (let a = id.getParent(); a && a !== stop; child = a, a = a.getParent()) {
    if (Node.isTryStatement(a) && a.getTryBlock() === child) return true;
    if (Node.isBinaryExpression(a) && a.getRight() === child && ["&&", "||", "??"].includes(a.getOperatorToken().getText())) return true;
    if (Node.isConditionalExpression(a) && a.getCondition() !== child) return true;
    if (Node.isIfStatement(a) && a.getExpression() !== child) return true;
    if (Node.isBlock(a)) {
      const statements = a.getStatements();
      const idx = statements.indexOf(child as never);
      for (const st of statements.slice(0, Math.max(0, idx))) {
        if (Node.isIfStatement(st) && st.getThenStatement().getDescendantsOfKind(SyntaxKind.ReturnStatement).length + (Node.isReturnStatement(st.getThenStatement()) ? 1 : 0) > 0) return true;
      }
    }
  }
  return false;
}

export function detectBrowserApiDuringRender(ctx: ProjectContext): Finding[] {
  const findings: Finding[] = [];
  const rendered = serverRenderedFiles(ctx);
  for (const rel of ctx.codeFiles) {
    // Only code the build renders on the server can fail it.
    if (!rendered.has(rel)) continue;
    if (rel === ctx.nextConfigPath || /(^|\/)(middleware|proxy|instrumentation)\.[jt]s$/.test(rel) || /(^|\/)pages\/api\//.test(rel) || /(^|\/)route\.[jt]s$/.test(rel)) continue;
    const sf = ctx.sourceFile(rel);
    if (!sf) continue;
    const text = sf.getFullText();
    if (![...BROWSER_GLOBALS].some((g) => text.includes(g))) continue;
    const declared = declaredNames(sf);
    const used = new Map<string, { line: number; at: "module" | "render" }>();

    for (const id of sf.getDescendantsOfKind(SyntaxKind.Identifier)) {
      const name = id.getText();
      if (!BROWSER_GLOBALS.has(name) || declared.has(name) || used.has(name) || !isValueReference(id)) continue;
      const at = runsAt(id, rel);
      if (!at) continue;
      // A typeof check in the same function (or file, at module level) guards it.
      const scope = enclosingFunction(id) ?? sf;
      if (isConditionalOrCaught(id, at === "render" ? renderFunction(id) : undefined)) continue;
      if (at === "render" && onlyRenderedConditionally(ctx, rel, sf, renderFunction(id), rendered)) continue;
      if (TYPEOF_GUARD.test(scope.getText())) continue;
      used.set(name, { line: id.getStartLineNumber(), at });
    }
    if (used.size === 0) continue;

    const names = [...used.keys()];
    const first = [...used.values()].sort((a, b) => a.line - b.line)[0];
    const where = first.at === "module" ? "when the module is imported" : "while the component renders";
    findings.push({
      patternId: "browser-api-during-render",
      filePath: rel,
      lineNumber: first.line,
      severity: "HIGH",
      title: `${names.join(", ")} used ${where}`,
      description: `${rel} uses ${names.join(", ")} ${where}. During the build Next.js prerenders pages on the server, where browser globals do not exist, so the build fails with "ReferenceError: ${names[0]} is not defined" (this also applies to "use client" components, which are still rendered on the server first). Move the code into useEffect or an event handler, guard it with typeof window !== "undefined", or load the component with next/dynamic and { ssr: false }.`,
    });
  }
  return findings;
}
