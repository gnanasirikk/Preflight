import * as fs from "fs";
import * as path from "path";
import { Node, Project, SourceFile, SyntaxKind } from "ts-morph";

interface Finding {
  patternId: string;
  filePath: string;
  lineNumber: number;
  severity: "LOW" | "MEDIUM" | "HIGH";
  title: string;
  description: string;
}

const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json"];

// macOS and Windows file systems ignore case, Vercel's Linux build does not:
// `import "./button"` finds Button.tsx locally and fails with "Module not found" on Vercel.
//
// relPath:   this file's path inside the repo, with forward slashes (e.g. "app/page.tsx")
// repoFiles: every file path in the repo, same form (from the GitHub tree or a walk of a clone)
export function detectImportPathCaseMismatch(sourceFile: SourceFile, relPath: string, repoFiles: string[]): Finding[] {
  const findings: Finding[] = [];
  const exact = new Set(repoFiles);
  const byLower = new Map<string, string>();
  for (const f of repoFiles) if (!byLower.has(f.toLowerCase())) byLower.set(f.toLowerCase(), f);

  const specifiers: { spec: string; line: number }[] = [];
  for (const d of sourceFile.getImportDeclarations()) {
    specifiers.push({ spec: d.getModuleSpecifierValue(), line: d.getStartLineNumber() });
  }
  for (const d of sourceFile.getExportDeclarations()) {
    const spec = d.getModuleSpecifierValue();
    if (spec) specifiers.push({ spec, line: d.getStartLineNumber() });
  }
  for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    const isDynamicImport = callee.getKind() === SyntaxKind.ImportKeyword;
    const isRequire = Node.isIdentifier(callee) && callee.getText() === "require";
    const arg = call.getArguments()[0];
    if ((isDynamicImport || isRequire) && arg && Node.isStringLiteral(arg)) {
      specifiers.push({ spec: arg.getLiteralValue(), line: call.getStartLineNumber() });
    }
  }

  const dir = path.posix.dirname(relPath.replace(/\\/g, "/"));
  for (const { spec, line } of specifiers) {
    let bases: string[];
    if (spec.startsWith("./") || spec.startsWith("../")) bases = [path.posix.join(dir, spec)];
    else if (spec.startsWith("@/") || spec.startsWith("~/")) bases = [spec.slice(2), `src/${spec.slice(2)}`]; // common tsconfig aliases
    else continue; // packages: not checked
    bases = bases.map((b) => path.posix.normalize(b)).filter((b) => !b.startsWith(".."));

    const candidates = bases.flatMap((b) => [b, ...EXTENSIONS.map((e) => b + e), ...EXTENSIONS.map((e) => `${b}/index${e}`)]);
    if (candidates.some((c) => exact.has(c))) continue;
    const actual = candidates.map((c) => byLower.get(c.toLowerCase())).find(Boolean);
    if (!actual) continue; // not in the repo at all: a different problem

    findings.push({
      patternId: "import-path-case-mismatch",
      filePath: relPath,
      lineNumber: line,
      severity: "MEDIUM",
      title: "Import path casing does not match the file",
      description: `"${spec}" resolves to ${actual} only on a case-insensitive file system (macOS, Windows). Vercel builds on Linux, where the casing must match exactly, so the build fails with "Module not found". Change the import to match ${actual}.`,
    });
  }
  return findings;
}

// Lists every file in a fixture project and checks one entry file.
export function listRepoFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === ".git" || e.name === ".next") continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(path.relative(root, p).split(path.sep).join("/"));
    }
  };
  walk(root);
  return out;
}

export function runTest(projectRoot: string) {
  const files = listRepoFiles(projectRoot);
  const project = new Project({ compilerOptions: { jsx: 4 } });
  const findings = files
    .filter((f) => /\.(tsx?|jsx?)$/.test(f))
    .flatMap((f) => detectImportPathCaseMismatch(project.addSourceFileAtPath(path.join(projectRoot, f)), f, files));
  const out = findings;
  console.log(JSON.stringify(out, null, 2));
  return out;
}
