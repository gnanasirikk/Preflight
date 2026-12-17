import { Project, SourceFile, SyntaxKind } from "ts-morph";

interface Finding {
  patternId: string;
  filePath: string;
  lineNumber: number;
  severity: "LOW" | "MEDIUM" | "HIGH";
  title: string;
  description: string;
}

const DYNAMIC_APIS = ["headers", "cookies"];

export function detectMissingDynamicExport(sourceFile: SourceFile): Finding[] {
  const findings: Finding[] = [];
  const filePath = sourceFile.getFilePath();

  // Check if file calls headers() or cookies()
  const callExpressions = sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression);
  const usesDynamicApi = callExpressions.some((call) => {
    const text = call.getExpression().getText();
    return DYNAMIC_APIS.includes(text);
  });

  if (!usesDynamicApi) return findings;

  // Check if 'export const dynamic = "force-dynamic"' exists
  const hasForceDynamic = sourceFile
    .getVariableStatements()
    .some((stmt) =>
      stmt.getText().includes("dynamic") && stmt.getText().includes("force-dynamic")
    );

  if (!hasForceDynamic) {
    findings.push({
      patternId: "missing-dynamic-export",
      filePath,
      lineNumber: 1,
      severity: "HIGH",
      title: "Missing dynamic export",
      description:
        "This file uses headers() or cookies() but does not declare export const dynamic = 'force-dynamic', which will cause a build/runtime error on Vercel.",
    });
  }

  return findings;
}

// Quick manual test runner
export function runTest(filePath: string) {
  const project = new Project();
  const sourceFile = project.addSourceFileAtPath(filePath);
  const results = detectMissingDynamicExport(sourceFile);
  const out = results;
  console.log(JSON.stringify(out, null, 2));
  return out;
}