// import-not-in-package-json: code imports a package that package.json does not list. It works
// locally because the package happens to be in node_modules; Vercel installs only what package.json
// and the lockfile list, so the build fails with "Module not found: Can't resolve '...'".
import { ProjectContext } from "../context";
import { importSpecifiers } from "../ast";
import { Finding } from "../types";

// Provided by Next.js itself, so they resolve without being listed.
// Installed with next itself (@next/env is what Next.js recommends for loading .env in config files).
const PROVIDED_BY_NEXT = new Set(["server-only", "client-only", "styled-jsx", "react", "react-dom", "@next/env"]);

export function detectImportNotInPackageJson(ctx: ProjectContext): Finding[] {
  // Without a root package.json, or in a monorepo (packages are declared per workspace), we can't tell.
  if (!ctx.pkg || ctx.isMonorepo) return [];
  const declared = ctx.declaredDeps;
  const seen = new Set<string>();
  const findings: Finding[] = [];

  const files = [...ctx.codeFiles];
  const cfg = ctx.nextConfigPath;
  if (cfg && !files.includes(cfg)) files.push(cfg);

  for (const rel of files) {
    const sf = ctx.sourceFile(rel);
    if (!sf) continue;
    for (const { spec, line } of importSpecifiers(sf)) {
      if (/^(npm|jsr|https?|data|bun):/.test(spec)) continue; // Deno / URL imports, not node_modules packages
      const r = ctx.resolveSpecifier(rel, spec);
      if (r.kind !== "package") continue;
      const name = r.name;
      if (!name || seen.has(name) || name in declared || PROVIDED_BY_NEXT.has(name)) continue;
      // An alias that points nowhere ("@/x" with a tsconfig we couldn't read) is not a package.
      if (name.startsWith("@/") || name === "@" || name.startsWith("~")) continue;
      seen.add(name);
      // With npm or Yarn 1, a dependency of a dependency is hoisted to the top of node_modules,
      // so the import still resolves on Vercel. Fragile, but not a failure.
      if (ctx.isHoisted(name)) continue;
      findings.push({
        patternId: "import-not-in-package-json",
        filePath: rel,
        lineNumber: line,
        severity: "HIGH",
        title: `"${name}" is imported but not in package.json`,
        description: `${rel} imports "${spec}", but "${name}" is not listed in package.json dependencies or devDependencies${ctx.lockfiles.length ? " and is not in the lockfile" : ""}. It works locally because the package is already in your node_modules, but Vercel installs only what package.json lists, so the build fails with "Module not found: Can't resolve '${spec}'". Run npm install ${name} (or your package manager's equivalent) and commit package.json and the lockfile.`,
      });
    }
  }
  return findings;
}
