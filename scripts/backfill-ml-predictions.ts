// Fills in the ML prediction for scans saved before it was stored, and re-scores
// their recorded outcomes against it. Rebuilds the model input from each scan's saved
// findings (the same counts the scan route sends). Needs the ML service running.
//
//   npx tsx scripts/backfill-ml-predictions.ts
import "dotenv/config";
import { PrismaClient } from "../app/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { ML_FAIL_LEVEL } from "../lib/risk";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

async function main() {
  const url = process.env.ML_SERVICE_URL;
  if (!url) throw new Error("ML_SERVICE_URL is not set in .env");

  const scans = await prisma.scan.findMany({
    where: { mlProbability: null, riskScore: { not: null } },
    include: { issues: { select: { patternId: true, severity: true } }, outcome: true },
  });
  console.log(`${scans.length} scans without an ML prediction`);

  let updated = 0;
  for (const scan of scans) {
    const pattern_counts: Record<string, number> = {};
    for (const i of scan.issues) pattern_counts[i.patternId] = (pattern_counts[i.patternId] ?? 0) + 1;
    const res = await fetch(`${url}/predict`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pattern_counts,
        high: scan.issues.filter((i) => i.severity === "HIGH").length,
        medium: scan.issues.filter((i) => i.severity === "MEDIUM").length,
        low: scan.issues.filter((i) => i.severity === "LOW").length,
      }),
    });
    if (!res.ok) throw new Error(`ML service returned ${res.status}`);
    const ml: { level: string; score?: number; failure_probability?: number } = await res.json();
    const score = ml.score ?? ml.failure_probability ?? null;

    await prisma.scan.update({
      where: { id: scan.id },
      data: { mlProbability: score, mlLevel: ml.level },
    });
    if (scan.outcome) {
      const mlPredictedFailure = ml.level === ML_FAIL_LEVEL;
      await prisma.deploymentOutcome.update({
        where: { id: scan.outcome.id },
        data: { mlPredictedFailure, mlPredictionCorrect: mlPredictedFailure === (scan.outcome.result === "FAILED") },
      });
    }
    updated++;
  }
  console.log(`Backfilled ${updated} scans`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
