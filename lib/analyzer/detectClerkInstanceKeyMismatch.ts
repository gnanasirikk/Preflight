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

export function detectClerkInstanceKeyMismatch(projectRoot: string): Finding[] {
  const findings: Finding[] = [];
  const envPath = path.join(projectRoot, ".env");
  if (!fs.existsSync(envPath)) return findings;

  const content = fs.readFileSync(envPath, "utf-8");
  const pub = content.match(/NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=(\S+)/)?.[1];
  const sec = content.match(/CLERK_SECRET_KEY=(\S+)/)?.[1];
  if (!pub || !sec) return findings;

  const mismatch =
    (pub.startsWith("pk_test_") && sec.startsWith("sk_live_")) ||
    (pub.startsWith("pk_live_") && sec.startsWith("sk_test_"));

  if (mismatch) {
    findings.push({
      patternId: "clerk-instance-key-mismatch",
      filePath: envPath,
      lineNumber: 1,
      severity: "HIGH",
      title: "Clerk key instance mismatch",
      description:
        "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and CLERK_SECRET_KEY belong to different Clerk instances (one test, one live). Clerk validates both keys come from the same instance, so authentication will fail.",
    });
  }
  return findings;
}

export function runTest(projectRoot: string) {
  const out = detectClerkInstanceKeyMismatch(projectRoot);
  console.log(JSON.stringify(out, null, 2));
  return out;
}