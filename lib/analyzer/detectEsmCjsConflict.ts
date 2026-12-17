import { Project, SourceFile, SyntaxKind } from "ts-morph";
import * as fs from "fs";
import * as path from "path";

interface Finding {
  patternId: string;
  filePath: string;
  lineNumber: number;
  severity: "LOW" | "MEDIUM" | "HIGH";
  title: string;
  description: string;
}

export function detectEsmCjsConflict(sourceFile: SourceFile, projectRoot: string): Finding[] {
  const findings: Finding[] = [];
  const filePath = sourceFile.getFilePath();

  const pkgPath = path.join(projectRoot, "package.json");
  if (!fs.existsSync(pkgPath)) return findings;
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
  if (pkg.type !== "module") return findings;

  const usesRequire = sourceFile
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .some((c) => c.getExpression().getText() === "require");

  if (usesRequire) {
    findings.push({
      patternId: "esm-cjs-conflict",
      filePath,
      lineNumber: 1,
      severity: "MEDIUM",
      title: "CommonJS require() in an ESM package",
      description:
        'package.json declares "type": "module", but this file uses require(). Node.js treats .js files as ES Modules in this mode, so require() throws a ReferenceError at build or runtime.',
    });
  }
  return findings;
}

export function runTest(filePath: string, projectRoot: string) {
  const project = new Project();
  const sourceFile = project.addSourceFileAtPath(filePath);
  const out = detectEsmCjsConflict(sourceFile, projectRoot);
  console.log(JSON.stringify(out, null, 2));
  return out;
}