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

export function detectPrismaGenerateMissingInBuild(projectRoot: string): Finding[] {
  const findings: Finding[] = [];
  const schemaPath = path.join(projectRoot, "prisma", "schema.prisma");
  if (!fs.existsSync(schemaPath)) return findings;

  const pkgPath = path.join(projectRoot, "package.json");
  if (!fs.existsSync(pkgPath)) return findings;
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
  const scripts = pkg.scripts || {};
  const hasGenerate =
    (scripts.postinstall || "").includes("prisma generate") ||
    (scripts.build || "").includes("prisma generate");

  if (!hasGenerate) {
    findings.push({
      patternId: "prisma-generate-missing-in-build",
      filePath: pkgPath,
      lineNumber: 1,
      severity: "HIGH",
      title: "Missing Prisma generate step",
      description:
        "This project uses Prisma but package.json has no 'postinstall' or 'build' script running 'prisma generate'. Vercel will not automatically regenerate the Prisma Client, causing 'PrismaClient is unable to run' errors at runtime.",
    });
  }
  return findings;
}

export function runTest(projectRoot: string) {
  const out = detectPrismaGenerateMissingInBuild(projectRoot);
  console.log(JSON.stringify(out, null, 2));
  return out;
}