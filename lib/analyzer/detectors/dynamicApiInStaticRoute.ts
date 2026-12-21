// dynamic-api-in-static-route: cookies(), headers() or draftMode() where Next.js cannot switch the
// route to dynamic rendering: a route forced to be static, a static export, or a try/catch that
// swallows the signal Next.js throws. The build fails ("Dynamic server usage", "couldn't be rendered
// statically") or the page is built with empty values.
import { Node, SyntaxKind } from "ts-morph";
import { ProjectContext, appFileKind, isAppRouterFile } from "../context";
import { exportedConst, hasDirective, nextHeadersCalls } from "../ast";
import { Finding } from "../types";

export function detectDynamicApiInStaticRoute(ctx: ProjectContext): Finding[] {
  const staticExport = /output\s*:\s*['"]export['"]/.test(ctx.nextConfigText);

  const findings: Finding[] = [];

  for (const rel of ctx.codeFiles) {
    const sf = ctx.sourceFile(rel);
    if (!sf || !sf.getFullText().includes("next/headers") || hasDirective(sf, "use client")) continue;
    const calls = nextHeadersCalls(sf);
    if (calls.length === 0) continue;
    const first = calls[0];
    const fn = first.getExpression().getText();

    const forced = isAppRouterFile(rel) ? exportedConst(sf, "dynamic") : null;
    if (forced === "force-static" || forced === "error") {
      findings.push({
        patternId: "dynamic-api-in-static-route",
        filePath: rel,
        lineNumber: first.getStartLineNumber(),
        severity: "MEDIUM",
        title: `${fn}() in a route set to dynamic = "${forced}"`,
        description: `${rel} sets export const dynamic = "${forced}" but calls ${fn}(), which only has a value per request. ${forced === "error" ? "The build fails because the route cannot be rendered statically." : "Next.js builds the route once with empty values, so it shows wrong data."} Remove the dynamic setting (Next.js then renders the route per request), or stop using ${fn}() in this route.`,
      });
      continue;
    }

    if (staticExport && isAppRouterFile(rel)) {
      findings.push({
        patternId: "dynamic-api-in-static-route",
        filePath: rel,
        lineNumber: first.getStartLineNumber(),
        severity: "MEDIUM",
        title: `${fn}() in a static export`,
        description: `next.config sets output: "export", which builds every page to static HTML, but ${rel} calls ${fn}(), which needs a server. The build fails ("Page ... couldn't be rendered statically because it used ${fn}"). Remove output: "export", or move this logic to the browser or an external API.`,
      });
      continue;
    }

    // try { cookies() } catch { ... } that neither rethrows nor calls unstable_rethrow
    const kind = appFileKind(rel);
    const isRouteFile = kind === "page" || kind === "layout";
    const inTry = (c: Node) => {
      const t = c.getFirstAncestor((a) => Node.isTryStatement(a));
      return !!t && Node.isTryStatement(t) && t.getTryBlock().containsRange(c.getPos(), c.getEnd());
    };
    // Only a page or layout with no other dynamic call: there the swallowed error means the route is
    // built static with the catch branch's values. (A helper may be called from routes that are
    // dynamic anyway, and with cacheComponents these calls do not throw while prerendering.)
    if (!isRouteFile || calls.some((c) => !inTry(c)) || /cacheComponents\s*:\s*true/.test(ctx.nextConfigText)) continue;
    for (const call of calls) {
      const tryStmt = call.getFirstAncestor((a) => Node.isTryStatement(a));
      if (!tryStmt || !Node.isTryStatement(tryStmt) || !tryStmt.getTryBlock().containsRange(call.getPos(), call.getEnd())) continue;
      const handler = tryStmt.getCatchClause()?.getBlock();
      if (!handler) continue;
      const rethrows = handler.getDescendantsOfKind(SyntaxKind.ThrowStatement).length > 0 || /unstable_rethrow\s*\(/.test(handler.getText());
      if (rethrows) continue;
      findings.push({
        patternId: "dynamic-api-in-static-route",
        filePath: rel,
        lineNumber: call.getStartLineNumber(),
        severity: "MEDIUM",
        title: `${call.getExpression().getText()}() inside a try/catch that swallows errors`,
        description: `${rel} calls ${call.getExpression().getText()}() inside try { } catch { } without rethrowing. Next.js throws a special error from ${call.getExpression().getText()}() to switch the route to dynamic rendering; catching it hides that, so the route is built statically with the catch branch's result, or the build reports "Dynamic server usage". Call it outside the try, or call unstable_rethrow(error) at the start of the catch block.`,
      });
      break;
    }
  }
  return findings;
}
