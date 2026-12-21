// image-domain-not-whitelisted: a next/image <Image> loads an external host that next.config does
// not allow. The deploy succeeds, but the image fails to load (a runtime risk, not a build failure).
import { Node, SyntaxKind } from "ts-morph";
import { ProjectContext } from "../context";
import { importMap } from "../ast";
import { Finding } from "../types";

// Hostnames allowed in next.config: images.remotePatterns[].hostname and images.domains[].
function allowedHosts(config: string): string[] {
  const hosts = [...config.matchAll(/hostname\s*:\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1]);
  const domains = config.match(/domains\s*:\s*\[([^\]]*)\]/);
  if (domains) hosts.push(...[...domains[1].matchAll(/['"`]([^'"`]+)['"`]/g)].map((m) => m[1]));
  // remotePatterns: [new URL("https://cdn.example.com/**")]
  hosts.push(...[...config.matchAll(/new URL\(\s*['"`]https?:\/\/([^/'"`]+)/g)].map((m) => m[1]));
  return hosts;
}

function hostAllowed(host: string, patterns: string[]): boolean {
  return patterns.some((p) => {
    if (p === host) return true;
    if (p.startsWith("**.")) return host.endsWith(p.slice(2)) || host === p.slice(3);
    if (p.startsWith("*.")) return host.endsWith(p.slice(1)) && host.split(".").length === p.split(".").length;
    return false;
  });
}

export function detectImageDomainNotWhitelisted(ctx: ProjectContext): Finding[] {
  const config = ctx.nextConfigText;
  // No optimization (or a custom loader) means Next.js does not check hosts.
  if (/unoptimized\s*:\s*true|loader\s*:\s*['"`]custom['"`]|loaderFile\s*:/.test(config)) return [];
  const allowed = allowedHosts(config);
  const findings: Finding[] = [];

  for (const rel of ctx.codeFiles) {
    const sf = ctx.sourceFile(rel);
    if (!sf || !sf.getFullText().includes("next/image")) continue;
    const imageNames = [...importMap(sf)].filter(([, v]) => (v.module === "next/image" || v.module === "next/legacy/image") && v.imported === "default").map(([k]) => k);
    if (imageNames.length === 0) continue;
    const els = [...sf.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement), ...sf.getDescendantsOfKind(SyntaxKind.JsxOpeningElement)];
    const reported = new Set<string>();
    for (const el of els) {
      if (!imageNames.includes(el.getTagNameNode().getText())) continue;
      if (el.getAttribute("unoptimized")) continue;
      const src = el.getAttribute("src");
      if (!src || !Node.isJsxAttribute(src)) continue;
      const m = src.getText().match(/https?:\/\/([^/"'`\s}$]+)/);
      if (!m) continue;
      const host = m[1].replace(/:\d+$/, "");
      if (reported.has(host) || hostAllowed(host, allowed)) continue;
      reported.add(host);
      findings.push({
        patternId: "image-domain-not-whitelisted",
        filePath: rel,
        lineNumber: el.getStartLineNumber(),
        severity: "LOW",
        title: `Image host ${host} is not allowed in next.config`,
        description: `<Image> in ${rel} loads from ${host}, which is not listed in images.remotePatterns${ctx.nextConfigPath ? ` in ${ctx.nextConfigPath}` : " (there is no next.config)"}. The deploy succeeds, but Next.js refuses to optimize the image, so it does not load in production. Add { protocol: "https", hostname: "${host}" } to images.remotePatterns.`,
      });
    }
  }
  return findings;
}
