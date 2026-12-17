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

const VERCEL_SUPPORTED_MAJORS = [18, 20, 22];

export function detectNodeEngineMismatch(projectRoot: string): Finding[] {
  const findings: Finding[] = [];
  const pkgPath = path.join(projectRoot, "package.json");
  if (!fs.existsSync(pkgPath)) return findings;
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
  const engineNode = pkg.engines?.node;
  if (!engineNode) return findings;

  const match = engineNode.match(/(\d+)/);
  const major = match ? parseInt(match[1], 10) : null;

  if (major !== null && !VERCEL_SUPPORTED_MAJORS.includes(major)) {
    findings.push({
      patternId: "node-engine-mismatch",
      filePath: pkgPath,
      lineNumber: 1,
      severity: "LOW",
      title: "Node engine version mismatch",
      description: `package.json specifies engines.node = "${engineNode}", but Vercel's supported major versions are ${VERCEL_SUPPORTED_MAJORS.join(", ")}. This can cause subtle build differences between local dev and deployment.`,
    });
  }
  return findings;
}

export function runTest(projectRoot: string) {
  const out = detectNodeEngineMismatch(projectRoot);
  console.log(JSON.stringify(out, null, 2));
  return out;
}