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

export function detectImageDomainNotWhitelisted(sourceFile: SourceFile, projectRoot: string): Finding[] {
  const findings: Finding[] = [];
  const filePath = sourceFile.getFilePath();

  const jsxEls = [
    ...sourceFile.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement),
    ...sourceFile.getDescendantsOfKind(SyntaxKind.JsxOpeningElement),
  ];

  const externalRefs: { domain: string; line: number }[] = [];
  for (const el of jsxEls) {
    if (el.getTagNameNode().getText() !== "Image") continue;
    const srcAttr = el.getAttribute("src");
    if (!srcAttr) continue;
    const match = srcAttr.getText().match(/https?:\/\/([^/"'\s]+)/);
    if (match) externalRefs.push({ domain: match[1], line: el.getStartLineNumber() });
  }
  if (externalRefs.length === 0) return findings;

  const configPath = ["next.config.js", "next.config.ts", "next.config.mjs"]
    .map((f) => path.join(projectRoot, f))
    .find((p) => fs.existsSync(p));
  const configContent = configPath ? fs.readFileSync(configPath, "utf-8") : "";

  for (const { domain, line } of externalRefs) {
    if (!configContent.includes(domain)) {
      findings.push({
        patternId: "image-domain-not-whitelisted",
        filePath,
        lineNumber: line,
        severity: "MEDIUM",
        title: "Image domain not whitelisted",
        description: `The <Image> component references an external domain (${domain}) not listed in next.config.js under images.domains or images.remotePatterns. Next.js will block this at runtime with a 400 error.`,
      });
    }
  }
  return findings;
}

export function runTest(filePath: string, projectRoot: string) {
  const project = new Project({ compilerOptions: { jsx: 4 } });
  const sourceFile = project.addSourceFileAtPath(filePath);
  const out = detectImageDomainNotWhitelisted(sourceFile, projectRoot);
  console.log(JSON.stringify(out, null, 2));
  return out;
}