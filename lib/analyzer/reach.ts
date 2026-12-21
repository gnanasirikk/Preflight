// Which files does the server render while `next build` prerenders pages? Starts from the App
// Router and Pages Router files and follows local imports. It does not follow
// next/dynamic(() => import(...), { ssr: false }), because that code only runs in the browser.
import { Node, SyntaxKind } from "ts-morph";
import { ProjectContext, appFileKind, isPagesRouterFile } from "./context";
import { enclosingFunction, importSpecifiers } from "./ast";

const RENDERED_APP_FILES = new Set(["page", "layout", "template", "default", "not-found", "error", "global-error", "loading", "forbidden", "unauthorized"]);
const cache = new WeakMap<ProjectContext, Set<string>>();

// Imports the server never runs while rendering: next/dynamic with { ssr: false }, and import()
// inside a function (an effect or event handler loads it later, in the browser), unless the same
// module is also imported normally.
function clientOnlyImports(rel: string, ctx: ProjectContext): Set<string> {
  const sf = ctx.sourceFile(rel);
  const out = new Set<string>();
  if (!sf) return out;
  const staticSpecs = new Set(sf.getImportDeclarations().map((d) => d.getModuleSpecifierValue()));
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const arg = call.getArguments()[0];
    const fn = enclosingFunction(call);
    // dynamic(() => import(...)) and lazy(() => import(...)) still render on the server (unless ssr: false, below)
    const loaderOf = fn?.getParent();
    const isLoader = !!loaderOf && Node.isCallExpression(loaderOf) && /(^|\.)(dynamic|lazy)$/.test(loaderOf.getExpression().getText());
    if (call.getExpression().getKind() === SyntaxKind.ImportKeyword && fn && !isLoader && arg && (Node.isStringLiteral(arg) || Node.isNoSubstitutionTemplateLiteral(arg)) && !staticSpecs.has(arg.getLiteralValue())) {
      out.add(arg.getLiteralValue());
    }
  }
  if (!sf.getFullText().includes("ssr")) return out;
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const [loader, opts] = call.getArguments();
    if (!loader || !opts || !/ssr\s*:\s*false/.test(opts.getText())) continue;
    for (const inner of loader.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const arg = inner.getArguments()[0];
      if (inner.getExpression().getKind() === SyntaxKind.ImportKeyword && arg && (Node.isStringLiteral(arg) || Node.isNoSubstitutionTemplateLiteral(arg))) out.add(arg.getLiteralValue());
    }
  }
  return out;
}

export function serverRenderedFiles(ctx: ProjectContext): Set<string> {
  const hit = cache.get(ctx);
  if (hit) return hit;
  const code = new Set(ctx.codeFiles);
  const seen = new Set<string>();
  const queue = [...code].filter((f) => {
    const kind = appFileKind(f);
    return (kind && RENDERED_APP_FILES.has(kind)) || isPagesRouterFile(f);
  });
  while (queue.length) {
    const rel = queue.pop()!;
    if (seen.has(rel)) continue;
    seen.add(rel);
    const sf = ctx.sourceFile(rel);
    if (!sf) continue;
    const skip = clientOnlyImports(rel, ctx);
    for (const { spec } of importSpecifiers(sf)) {
      if (skip.has(spec)) continue;
      const target = ctx.resolveLocal(rel, spec);
      if (target && code.has(target) && !seen.has(target)) queue.push(target);
    }
  }
  cache.set(ctx, seen);
  return seen;
}
