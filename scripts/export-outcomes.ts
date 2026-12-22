// Turns deploy outcomes recorded in the app (the "Deploy succeeded" / "Deploy failed" buttons, or
// the Vercel lookup) into training rows, in the same columns as dataset/dataset.csv. ml/train.py
// adds dataset/outcomes.csv to the dataset when it exists, so each recorded deploy improves the model.
//
//   npx tsx scripts/export-outcomes.ts [--since <ISO time>] [--out dataset/outcomes.csv]
//
// Only reads the database. Which outcomes become rows:
//  - the scan was made after --since (default: when the v2 detectors were committed). Older scans
//    used other detectors, so their findings don't match the model's columns;
//  - every finding has a pattern id the current detectors use (a second guard against old scans);
//  - one row per repo: the most recently recorded outcome.
// Repos already in dataset/dataset.csv are written too; ml/train.py keeps the dataset's row for them.
import "dotenv/config";
import * as fs from "fs";
import { PrismaClient } from "../app/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { PATTERN_IDS } from "../lib/analyzer";

const V2_DETECTORS_SINCE = "2026-12-21T09:30:07Z"; // commit 731e7af, "Rebuild the detectors for taxonomy v2"

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

async function main() {
  const since = new Date(arg("--since", V2_DETECTORS_SINCE));
  if (isNaN(since.getTime())) throw new Error("--since must be an ISO date/time");
  const out = arg("--out", "dataset/outcomes.csv");
  const known = new Set<string>(PATTERN_IDS);

  const outcomes = await prisma.deploymentOutcome.findMany({
    orderBy: { recordedAt: "desc" },
    include: {
      scan: {
        select: {
          createdAt: true,
          riskScore: true,
          repo: { select: { fullName: true } },
          issues: { select: { patternId: true, severity: true } },
        },
      },
    },
  });

  const header = ["repo", ...PATTERN_IDS, "high", "medium", "low", "total_issues", "files_scanned", "risk_score", "outcome"];
  const lines = [header.join(",")];
  const seen = new Set<string>();
  const skipped = { old: 0, unknownPattern: 0, duplicate: 0 };

  for (const o of outcomes) {
    const { scan } = o;
    const repo = scan.repo.fullName;
    if (scan.createdAt < since) { skipped.old++; continue; }
    if (scan.issues.some((i) => !known.has(i.patternId))) { skipped.unknownPattern++; continue; }
    if (seen.has(repo)) { skipped.duplicate++; continue; } // newest first, so the first one wins
    seen.add(repo);
    const counts = PATTERN_IDS.map((p) => scan.issues.filter((i) => i.patternId === p).length);
    const sev = (s: string) => scan.issues.filter((i) => i.severity === s).length;
    // files_scanned is not stored with a scan; training does not use it.
    lines.push([repo, ...counts, sev("HIGH"), sev("MEDIUM"), sev("LOW"), scan.issues.length, "", scan.riskScore ?? 0,
      o.result === "FAILED" ? "failed" : "success"].join(","));
    console.log(`  ${repo.padEnd(45)} ${o.result.padEnd(7)} ${scan.issues.length} findings  (recorded ${o.recordedAt.toISOString().slice(0, 10)}, ${o.source})`);
  }

  fs.writeFileSync(out, lines.join("\n") + "\n");
  const rows = lines.length - 1;
  console.log(`\n${outcomes.length} recorded outcomes: ${rows} written to ${out}`);
  console.log(`Skipped: ${skipped.old} scanned before ${since.toISOString()}, ${skipped.unknownPattern} with old pattern ids, ${skipped.duplicate} older outcomes for the same repo`);
  if (rows) console.log("Then retrain: python3 ml/train.py");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
