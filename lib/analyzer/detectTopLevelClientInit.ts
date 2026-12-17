import { Project, SourceFile, SyntaxKind } from "ts-morph";

interface Finding {
  patternId: string;
  filePath: string;
  lineNumber: number;
  severity: "LOW" | "MEDIUM" | "HIGH";
  title: string;
  description: string;
}

// Common SDK/client class names that should never be instantiated at module scope
const CLIENT_CLASS_NAMES = [
  "Anthropic", "OpenAI",  "Groq", "Stripe", "Razorpay",
];

export function detectTopLevelClientInit(sourceFile: SourceFile): Finding[] {
  const findings: Finding[] = [];
  const filePath = sourceFile.getFilePath();

  // Get all top-level variable statements (i.e. NOT inside a function/arrow function)
  const topLevelStatements = sourceFile.getVariableStatements();

  for (const stmt of topLevelStatements) {
    // Skip if this statement is actually nested inside a function
    const isTopLevel = stmt.getParent()?.getKind() === SyntaxKind.SourceFile;
    if (!isTopLevel) continue;

    const newExpressions = stmt.getDescendantsOfKind(SyntaxKind.NewExpression);
    for (const newExpr of newExpressions) {
      const className = newExpr.getExpression().getText();
      if (CLIENT_CLASS_NAMES.includes(className)) {
        findings.push({
          patternId: "top-level-client-init",
          filePath,
          lineNumber: newExpr.getStartLineNumber(),
          severity: "HIGH",
          title: "Top-level client instantiation",
          description: `${className} is instantiated at the top level of this module. This runs at build time, before Vercel injects real environment variables, which can cause the client to initialize with undefined credentials.`,
        });
      }
    }
  }

  return findings;
}

export function runTest(filePath: string) {
  const project = new Project();
  const sourceFile = project.addSourceFileAtPath(filePath);
  const results = detectTopLevelClientInit(sourceFile);
  const out = results;
  console.log(JSON.stringify(out, null, 2));
  return out;
}