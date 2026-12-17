import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { FAIL_THRESHOLD, ML_FAIL_THRESHOLD } from "@/lib/risk";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Records what really happened when the scanned project was deployed, and whether
// each prediction was right: the ML model (probability >= ML_FAIL_THRESHOLD means
// "will fail") and the rule-based risk score (score >= FAIL_THRESHOLD).
//
// Body: { scanId, result?: "SUCCESS" | "FAILED", vercelProject?: string }
//  - give `result` to record it by hand, or
//  - give `vercelProject` (and set VERCEL_TOKEN) to read the latest deployment from Vercel.
export async function POST(request: NextRequest) {
  if (!request.cookies.get("github_access_token")?.value) {
    return NextResponse.json({ error: "Not authenticated with GitHub" }, { status: 401 });
  }
  let body: { scanId?: string; result?: string; vercelProject?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Body must be valid JSON." }, { status: 400 });
  }
  if (!body.scanId) return NextResponse.json({ error: "scanId is required." }, { status: 400 });

  const scan = await prisma.scan.findUnique({ where: { id: body.scanId } });
  if (!scan || scan.riskScore == null) {
    return NextResponse.json({ error: "Scan not found." }, { status: 404 });
  }

  let result: "SUCCESS" | "FAILED";
  let source = "manual";
  let vercelDeployment: string | undefined;

  if (body.result === "SUCCESS" || body.result === "FAILED") {
    result = body.result;
  } else if (body.vercelProject) {
    const token = process.env.VERCEL_TOKEN;
    if (!token) return NextResponse.json({ error: "VERCEL_TOKEN is not set on the server." }, { status: 503 });
    const res = await fetch(
      `https://api.vercel.com/v6/deployments?app=${encodeURIComponent(body.vercelProject)}&limit=1&target=production`,
      { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) }
    ).catch(() => null);
    if (!res || !res.ok) {
      return NextResponse.json({ error: "Could not read deployments from Vercel." }, { status: 502 });
    }
    const dep = (await res.json()).deployments?.[0];
    if (!dep) return NextResponse.json({ error: "No deployments found for that Vercel project." }, { status: 404 });
    if (dep.state === "READY") result = "SUCCESS";
    else if (dep.state === "ERROR") result = "FAILED";
    else return NextResponse.json({ error: `Latest deployment is still ${dep.state}. Try again when it finishes.` }, { status: 409 });
    source = "vercel";
    vercelDeployment = dep.uid;
  } else {
    return NextResponse.json({ error: "Give either result or vercelProject." }, { status: 400 });
  }

  const failed = result === "FAILED";
  const predictedFailure = scan.riskScore >= FAIL_THRESHOLD;
  const predictionCorrect = predictedFailure === failed;
  const mlPredictedFailure = scan.mlProbability == null ? null : scan.mlProbability >= ML_FAIL_THRESHOLD;
  const mlPredictionCorrect = mlPredictedFailure == null ? null : mlPredictedFailure === failed;

  const outcome = await prisma.deploymentOutcome.upsert({
    where: { scanId: scan.id },
    update: { result, predictedFailure, predictionCorrect, mlPredictedFailure, mlPredictionCorrect, source, vercelDeployment },
    create: { scanId: scan.id, result, predictedFailure, predictionCorrect, mlPredictedFailure, mlPredictionCorrect, source, vercelDeployment },
  });
  return NextResponse.json({ outcome });
}
