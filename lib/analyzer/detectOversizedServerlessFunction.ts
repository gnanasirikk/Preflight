import { Project, SourceFile } from "ts-morph";

interface Finding {
  patternId: string;
  filePath: string;
  lineNumber: number;
  severity: "LOW" | "MEDIUM" | "HIGH";
  title: string;
  description: string;
}

const HEAVY_PACKAGES = ["@tensorflow/tfjs-node", "puppeteer", "playwright", "sharp", "aws-sdk", "canvas"];

export function detectOversizedServerlessFunction(sourceFile: SourceFile): Finding[] {
  const findings: Finding[] = [];
  const filePath = sourceFile.getFilePath();

  for (const imp of sourceFile.getImportDeclarations()) {
    const mod = imp.getModuleSpecifierValue();
    if (HEAVY_PACKAGES.includes(mod)) {
      findings.push({
        patternId: "oversized-serverless-function",
        filePath,
        lineNumber: imp.getStartLineNumber(),
        severity: "MEDIUM",
        title: "Heavy dependency in a serverless function",
        description: `This file imports "${mod}", a large dependency known to push serverless function bundles past Vercel's size limit. Consider a separate service or dynamic imports.`,
      });
    }
  }
  return findings;
}

export function runTest(filePath: string) {
  const project = new Project();
  const sourceFile = project.addSourceFileAtPath(filePath);
  const out = detectOversizedServerlessFunction(sourceFile);
  console.log(JSON.stringify(out, null, 2));
  return out;
}