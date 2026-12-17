import { Project, SourceFile, SyntaxKind, Node } from "ts-morph";

interface Finding {
  patternId: string;
  filePath: string;
  lineNumber: number;
  severity: "LOW" | "MEDIUM" | "HIGH";
  title: string;
  description: string;
}

export function detectLlmJsonMarkdownWrapping(sourceFile: SourceFile): Finding[] {
  const findings: Finding[] = [];
  const filePath = sourceFile.getFilePath();
  const fullText = sourceFile.getFullText();

  const usesLlmSdk = /@anthropic-ai\/sdk|openai|groq-sdk/.test(fullText);
  if (!usesLlmSdk) return findings;

  for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (call.getExpression().getText() !== "JSON.parse") continue;
    const args = call.getArguments();
    if (args.length === 0) continue;

    const arg = args[0];
    let stripsMarkdown = arg.getText().includes(".replace(");

    if (!stripsMarkdown && Node.isIdentifier(arg)) {
      const varName = arg.getText();
      const declarations = sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration);
      const matchingDecl = declarations.find((d) => d.getName() === varName);
      if (matchingDecl) {
        const initializer = matchingDecl.getInitializer();
        if (initializer && initializer.getText().includes(".replace(")) {
          stripsMarkdown = true;
        }
      }
    }

    if (!stripsMarkdown) {
      findings.push({
        patternId: "llm-json-markdown-wrapping",
        filePath,
        lineNumber: call.getStartLineNumber(),
        severity: "MEDIUM",
        title: "Unstripped LLM response passed to JSON.parse",
        description:
          "JSON.parse() is called directly on what appears to be an LLM response, without stripping markdown code fences first. If the model wraps output in ```json fences, this throws at runtime.",
      });
    }
  }
  return findings;
}

export function runTest(filePath: string) {
  const project = new Project();
  const sourceFile = project.addSourceFileAtPath(filePath);
  const out = detectLlmJsonMarkdownWrapping(sourceFile);
  console.log(JSON.stringify(out, null, 2));
  return out;
}