// build-time-fetch: code that runs while `next build` prerenders a page requests a server that is
// not there at build time: localhost, the app's own /api routes, or a relative URL. The build fails
// with "fetch failed" / ECONNREFUSED and "Error occurred prerendering page".
import { CallExpression, Node, SourceFile, SyntaxKind } from "ts-morph";
import { ProjectContext, appFileKind, isPagesRouterFile } from "../context";
import { envVarName, exportedConst, hasDirective, importMap, isForcedDynamic } from "../ast";
import { Finding, Severity } from "../types";

// App Router files that are prerendered at build time unless they opt into dynamic rendering.
const PRERENDERED_APP_FILES = new Set(["page", "layout", "default", "not-found", "template", "sitemap", "robots", "opengraph-image", "twitter-image", "icon", "apple-icon", "manifest"]);
const PAGES_BUILD_FUNCTIONS = new Set(["getStaticProps", "getStaticPaths"]);
const FETCHERS = /^(fetch|axios|axios\.(get|post|request|put|delete|head)|ky|ky\.(get|post)|\$fetch|ofetch)$/;

type Bad = { kind: "localhost" | "relative" | "own-api"; url: string; line: number };

function urlText(arg: Node, sf: SourceFile): string | null {
  if (Node.isStringLiteral(arg) || Node.isNoSubstitutionTemplateLiteral(arg)) return arg.getLiteralValue();
  if (Node.isTemplateExpression(arg)) return arg.getText().slice(1, -1);
  if (Node.isBinaryExpression(arg)) return arg.getText();
  if (Node.isIdentifier(arg)) {
    const init = sf.getVariableDeclaration(arg.getText())?.getInitializer();
    return init ? urlText(init, sf) : null;
  }
  return null;
}

function classify(call: CallExpression, sf: SourceFile): Bad | null {
  const arg = call.getArguments()[0];
  if (!arg) return null;
  const opts = call.getArguments()[1]?.getText() ?? "";
  // cache: "no-store" or revalidate: 0 make the page render per request, not at build time
  if (/cache\s*:\s*['"]no-store['"]|revalidate\s*:\s*(0|false)\b/.test(opts)) return null;
  const url = urlText(arg, sf);
  if (url == null) return null;
  const line = call.getStartLineNumber();
  if (/\b(localhost|127\.0\.0\.1|0\.0\.0\.0)\b/.test(url)) return { kind: "localhost", url, line };
  if ((Node.isStringLiteral(arg) || Node.isNoSubstitutionTemplateLiteral(arg) || Node.isTemplateExpression(arg)) && url.startsWith("/") && !url.startsWith("//")) return { kind: "relative", url, line };
  // `${process.env.SITE_URL}/api/...` or `${baseUrl}/api/...`: the app calling its own API route
  if (Node.isTemplateExpression(arg) && arg.getHead().getLiteralText() === "" && /\/api\//.test(url)) {
    const first = arg.getTemplateSpans()[0]?.getExpression();
    if (first && (envVarName(first) || Node.isIdentifier(first) || Node.isBinaryExpression(first))) return { kind: "own-api", url, line };
  }
  return null;
}

function badFetches(node: Node, sf: SourceFile): Bad[] {
  return node
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .filter((c) => FETCHERS.test(c.getExpression().getText()))
    .map((c) => classify(c, sf))
    .filter((b): b is Bad => !!b);
}

// Functions a helper module exports, with the bad requests inside each.
function badFetchesByExport(sf: SourceFile): Map<string, Bad[]> {
  const out = new Map<string, Bad[]>();
  for (const fn of sf.getFunctions()) {
    const name = fn.getName();
    if (name && fn.isExported()) {
      const b = badFetches(fn, sf);
      if (b.length) out.set(name, b);
    }
  }
  for (const vs of sf.getVariableStatements()) {
    if (!vs.isExported()) continue;
    for (const d of vs.getDeclarations()) {
      const b = badFetches(d, sf);
      if (b.length) out.set(d.getName(), b);
    }
  }
  return out;
}

const MESSAGES: Record<Bad["kind"], { sev: Severity; why: string }> = {
  localhost: { sev: "HIGH", why: "During the build there is no server on localhost (it is the build machine), so the request fails with ECONNREFUSED / \"fetch failed\"" },
  relative: { sev: "HIGH", why: "On the server, fetch needs an absolute URL, so a relative URL fails with \"Failed to parse URL\"" },
  "own-api": { sev: "MEDIUM", why: "The app's own API routes are not running while it is being built, so on the first deploy (or when the URL points at the new deployment) the request fails" },
};

export function detectBuildTimeFetch(ctx: ProjectContext): Finding[] {
  const findings: Finding[] = [];
  for (const rel of ctx.codeFiles) {
    const kind = appFileKind(rel);
    const isApp = !!kind && PRERENDERED_APP_FILES.has(kind);
    const isPages = isPagesRouterFile(rel);
    if (!isApp && !isPages) continue;
    const sf = ctx.sourceFile(rel);
    if (!sf || hasDirective(sf, "use client")) continue;

    let scopes: Node[] = [];
    if (isApp) {
      if (isForcedDynamic(sf) || exportedConst(sf, "dynamic") === "force-dynamic") continue;
      // reading the searchParams prop also makes the page dynamic
      if (kind === "page" && /\bsearchParams\b/.test(sf.getFullText())) continue;
      scopes = [sf];
    } else {
      scopes = sf.getFunctions().filter((f) => PAGES_BUILD_FUNCTIONS.has(f.getName() ?? ""));
      for (const vs of sf.getVariableStatements()) for (const d of vs.getDeclarations()) if (PAGES_BUILD_FUNCTIONS.has(d.getName())) scopes.push(d);
      if (scopes.length === 0) continue;
    }

    const hits: { bad: Bad; via?: string }[] = scopes.flatMap((s) => badFetches(s, sf).map((bad) => ({ bad })));

    // One level into local helper modules: getPosts() from "@/lib/api" that fetches localhost.
    const imports = importMap(sf);
    const calledNames = new Set(scopes.flatMap((s) => s.getDescendantsOfKind(SyntaxKind.CallExpression).map((c) => c.getExpression().getText())));
    const byModule = new Map<string, string[]>();
    for (const [local, { module, imported }] of imports) {
      if (!calledNames.has(local) || imported === "*" || imported === "default") continue;
      byModule.set(module, [...(byModule.get(module) ?? []), imported]);
    }
    for (const [module, names] of byModule) {
      const target = ctx.resolveLocal(rel, module);
      const tsf = target ? ctx.sourceFile(target) : null;
      if (!target || !tsf || hasDirective(tsf, "use client")) continue;
      const exported = badFetchesByExport(tsf);
      for (const n of names) for (const bad of exported.get(n) ?? []) hits.push({ bad, via: `${n}() in ${target}:${bad.line}` });
    }

    const seen = new Set<string>();
    for (const { bad, via } of hits) {
      if (seen.has(bad.kind)) continue;
      seen.add(bad.kind);
      const m = MESSAGES[bad.kind];
      const when = isApp ? "This page is prerendered during next build" : "getStaticProps/getStaticPaths run during next build";
      findings.push({
        patternId: "build-time-fetch",
        filePath: rel,
        lineNumber: via ? 1 : bad.line,
        severity: m.sev,
        title: bad.kind === "own-api" ? "Page calls its own API route during the build" : `Build-time request to ${bad.kind === "localhost" ? "localhost" : "a relative URL"}`,
        description: `${when}, and it requests "${bad.url.slice(0, 80)}"${via ? ` (through ${via})` : ""}. ${m.why}, and the build stops with "Error occurred prerendering page". Fetch the data directly instead (query the database or call the function behind the API route), make the page dynamic if it must fetch per request (export const dynamic = "force-dynamic" or fetch with cache: "no-store"), and read external base URLs from an environment variable set in Vercel.`,
      });
    }
  }
  return findings;
}
