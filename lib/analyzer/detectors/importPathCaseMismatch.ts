// import-path-case-mismatch: a local import whose letter casing differs from the file on disk.
// macOS and Windows ignore case, so it works locally; Vercel builds on Linux and fails with
// "Module not found".
import { ProjectContext } from "../context";
import { importSpecifiers } from "../ast";
import { Finding } from "../types";

export function detectImportPathCaseMismatch(ctx: ProjectContext): Finding[] {
  const findings: Finding[] = [];
  for (const rel of ctx.codeFiles) {
    const sf = ctx.sourceFile(rel);
    if (!sf) continue;
    for (const { spec, line } of importSpecifiers(sf)) {
      const r = ctx.resolveSpecifier(rel, spec);
      if (r.kind !== "local") continue;
      if (r.candidates.some((c) => ctx.has(c))) continue; // resolves with exact casing
      const actual = r.candidates.map((c) => ctx.findIgnoringCase(c)).find(Boolean);
      if (!actual) continue; // not in the repo at all: a different problem
      findings.push({
        patternId: "import-path-case-mismatch",
        filePath: rel,
        lineNumber: line,
        severity: "HIGH",
        title: `Import "${spec}" does not match the casing of ${actual}`,
        description: `"${spec}" only finds ${actual} on a case-insensitive file system (macOS, Windows). Vercel builds on Linux, where casing must match exactly, so the build fails with "Module not found". Change the import to match ${actual}. If you renamed the file only by changing its case, rename it with git mv so Git records the change.`,
      });
    }
  }
  return findings;
}
