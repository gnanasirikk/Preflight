import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { FAIL_THRESHOLD, ML_FAIL_THRESHOLD } from "@/lib/risk";

export const dynamic = "force-dynamic";

type Row = { failed: boolean; predicted: boolean };

function metrics(rows: Row[]) {
  const tp = rows.filter((r) => r.predicted && r.failed).length;
  const fp = rows.filter((r) => r.predicted && !r.failed).length;
  const fn = rows.filter((r) => !r.predicted && r.failed).length;
  const tn = rows.filter((r) => !r.predicted && !r.failed).length;
  const total = rows.length;
  return {
    total,
    correct: tp + tn,
    accuracy: total ? (tp + tn) / total : null,
    // Of the deploys predicted to fail, how many really failed. null until something is predicted to fail.
    precision: tp + fp ? tp / (tp + fp) : null,
    // Of the deploys that really failed, how many were predicted. null until a deploy has failed.
    recall: tp + fn ? tp / (tp + fn) : null,
    confusion: { truePositive: tp, falsePositive: fp, falseNegative: fn, trueNegative: tn },
  };
}

// How often the ML model, and the rule-based risk score, matched what really happened on deployment.
export async function GET(request: NextRequest) {
  if (!request.cookies.get("github_access_token")?.value) {
    return NextResponse.json({ error: "Not authenticated with GitHub" }, { status: 401 });
  }
  const rows = await prisma.deploymentOutcome.findMany({
    select: { result: true, predictedFailure: true, mlPredictedFailure: true },
  });
  const ml = metrics(
    rows
      .filter((r) => r.mlPredictedFailure != null)
      .map((r) => ({ failed: r.result === "FAILED", predicted: r.mlPredictedFailure as boolean }))
  );
  const rules = metrics(rows.map((r) => ({ failed: r.result === "FAILED", predicted: r.predictedFailure })));
  return NextResponse.json({
    recorded: rows.length,
    ml: { threshold: ML_FAIL_THRESHOLD, ...ml },
    rules: { threshold: FAIL_THRESHOLD, ...rules },
  });
}
