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

// A range clause has no upper bound when it only says "at least" (">=18", ">18") or
// accepts anything ("*", "x", "latest", ""). "18.x", "^18", "~18.2", "18 - 20" and
// ">=18 <21" are bounded.
function isOpenEnded(clause: string): boolean {
  const c = clause.trim();
  if (c === "" || c === "*" || c.toLowerCase() === "x" || c === "latest") return true;
  return />/.test(c) && !/</.test(c);
}

export function detectOpenEndedNodeEngine(projectRoot: string): Finding[] {
  const findings: Finding[] = [];
  const pkgPath = path.join(projectRoot, "package.json");
  if (!fs.existsSync(pkgPath)) return findings;

  let pkg: { engines?: { node?: unknown } };
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
  } catch {
    return findings;
  }
  const range = pkg.engines?.node;
  if (typeof range !== "string") return findings;

  if (range.split("||").some(isOpenEnded)) {
    findings.push({
      patternId: "open-ended-node-engine",
      filePath: pkgPath,
      lineNumber: 1,
      severity: "LOW",
      title: "Open-ended Node engine range",
      description: `package.json sets engines.node to "${range}", which has no upper bound. Vercel picks the newest Node major that satisfies it, so a new Node release can change the build without any change to your code. Pin a major version, for example "20.x".`,
    });
  }
  return findings;
}

export function runTest(projectRoot: string) {
  const out = detectOpenEndedNodeEngine(projectRoot);
  console.log(JSON.stringify(out, null, 2));
  return out;
}
