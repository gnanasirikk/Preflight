import { Project, SourceFile, SyntaxKind } from "ts-morph";

interface Finding {
  patternId: string;
  filePath: string;
  lineNumber: number;
  severity: "LOW" | "MEDIUM" | "HIGH";
  title: string;
  description: string;
}

export function detectHardcodedLocalhostUrl(sourceFile: SourceFile): Finding[] {
  const findings: Finding[] = [];
  const filePath = sourceFile.getFilePath();

  for (const lit of sourceFile.getDescendantsOfKind(SyntaxKind.StringLiteral)) {
    const text = lit.getLiteralValue();
    const call = lit.getParentIfKind(SyntaxKind.CallExpression);
    if (call && /\.(includes|startsWith|endsWith|indexOf|match)$/.test(call.getExpression().getText())) continue;    
    if (/(^|\/\/|\s|@)(localhost|127\.0\.0\.1)(:\d+|\/|\?|$)/.test(text)) {      findings.push({
        patternId: "hardcoded-localhost-url",
        filePath,
        lineNumber: lit.getStartLineNumber(),
        severity: "HIGH",
        title: "Hardcoded localhost URL",
        description: `Found a hardcoded local URL ("${text}"). This will be unreachable once deployed, causing any dependent request to fail in production.`,
      });
    }
  }
  return findings;
}

export function runTest(filePath: string) {
  const project = new Project();
  const sourceFile = project.addSourceFileAtPath(filePath);
  const out = detectHardcodedLocalhostUrl(sourceFile);
  console.log(JSON.stringify(out, null, 2));
  return out;
}