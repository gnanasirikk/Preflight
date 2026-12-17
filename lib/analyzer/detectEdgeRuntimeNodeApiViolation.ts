import { Project, SourceFile } from "ts-morph";

interface Finding {
  patternId: string;
  filePath: string;
  lineNumber: number;
  severity: "LOW" | "MEDIUM" | "HIGH";
  title: string;
  description: string;
}

const NODE_ONLY_MODULES = ["fs", "path", "child_process", "os", "crypto"];

export function detectEdgeRuntimeNodeApiViolation(sourceFile: SourceFile): Finding[] {
  const findings: Finding[] = [];
  const filePath = sourceFile.getFilePath();

  const isEdge = sourceFile
    .getVariableStatements()
    .some((s) => s.getText().includes("runtime") && s.getText().includes("edge"));
  if (!isEdge) return findings;

  for (const imp of sourceFile.getImportDeclarations()) {
    const mod = imp.getModuleSpecifierValue().replace(/^node:/, "");
    if (NODE_ONLY_MODULES.includes(mod)) {
      findings.push({
        patternId: "edge-runtime-node-api-violation",
        filePath,
        lineNumber: imp.getStartLineNumber(),
        severity: "MEDIUM",
        title: "Node API used in Edge runtime",
        description: `This file declares runtime = "edge" but imports "${mod}", a Node.js-only module unsupported in the restricted Edge runtime, causing a build/runtime failure specific to Edge deployments.`,
      });
    }
  }
  return findings;
}

export function runTest(filePath: string) {
  const project = new Project();
  const sourceFile = project.addSourceFileAtPath(filePath);
  const out = detectEdgeRuntimeNodeApiViolation(sourceFile);
  console.log(JSON.stringify(out, null, 2));
  return out;
}