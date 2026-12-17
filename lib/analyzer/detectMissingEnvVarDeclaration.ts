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

// Variables the platform sets automatically; no need to document them in .env.example
const BUILT_IN_ENV_VARS = new Set(["NODE_ENV", "VERCEL", "VERCEL_ENV", "VERCEL_URL", "CI", "PORT", "NEXT_RUNTIME"]);

export function detectMissingEnvVarDeclaration(
  sourceFile: SourceFile,
  projectRoot: string
): Finding[] {
  const findings: Finding[] = [];
  const filePath = sourceFile.getFilePath();

  // Step 1: find every process.env.X reference in this file
  const propertyAccesses = sourceFile.getDescendantsOfKind(
    SyntaxKind.PropertyAccessExpression
  );

  const referencedVars = new Map<string, number>(); // varName -> line number

  for (const access of propertyAccesses) {
    const text = access.getText();
    const match = text.match(/^process\.env\.([A-Z0-9_]+)$/);
    if (match) {
      referencedVars.set(match[1], access.getStartLineNumber());
    }
  }

  if (referencedVars.size === 0) return findings;

  // Step 2: read .env.example to see which vars are documented
  const envExamplePath = path.join(projectRoot, ".env.example");
  const declaredVars = new Set<string>();

  if (fs.existsSync(envExamplePath)) {
    const content = fs.readFileSync(envExamplePath, "utf-8");
    const lines = content.split("\n");
    for (const line of lines) {
      const match = line.match(/^([A-Z0-9_]+)=/);
      if (match) declaredVars.add(match[1]);
    }
  }

  // Step 3: flag any referenced var that's not documented
  for (const [varName, lineNumber] of referencedVars) {
    if (!declaredVars.has(varName) && !BUILT_IN_ENV_VARS.has(varName)) {
      findings.push({
        patternId: "missing-env-var-declaration",
        filePath,
        lineNumber,
        severity: "MEDIUM",
        title: "Undeclared environment variable",
        description: `process.env.${varName} is used in code but not documented in .env.example. This makes it easy to forget setting it in Vercel's dashboard, causing it to be undefined in production.`,
      });
    }
  }

  return findings;
}

export function runTest(filePath: string, projectRoot: string) {
  const project = new Project();
  const sourceFile = project.addSourceFileAtPath(filePath);
  const results = detectMissingEnvVarDeclaration(sourceFile, projectRoot);
  const out = results;
  console.log(JSON.stringify(out, null, 2));
  return out;
}