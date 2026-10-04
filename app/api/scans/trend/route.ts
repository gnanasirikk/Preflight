import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(request: NextRequest) {
  const token = request.cookies.get("github_access_token")?.value;
  if (!token) {
    return NextResponse.json({ error: "Not authenticated with GitHub" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const githubId = searchParams.get("githubId");
  if (!githubId) {
    return NextResponse.json({ error: "githubId query param is required" }, { status: 400 });
  }

  try {
    const repo = await prisma.repo.findUnique({ where: { githubId: Number(githubId) } });
    if (!repo) {
      return NextResponse.json({ error: "No scans found for this repo yet." }, { status: 404 });
    }

    const lastTwo = await prisma.scan.findMany({
      where: { repoId: repo.id, status: "COMPLETED", riskScore: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 2,
      select: { id: true, riskScore: true, createdAt: true },
    });

    if (lastTwo.length === 0) {
      return NextResponse.json({ error: "No completed scans found for this repo yet." }, { status: 404 });
    }

    const [latest, previous] = lastTwo;

    if (!previous) {
      return NextResponse.json({
        repo: repo.fullName,
        latest: { riskScore: latest.riskScore, createdAt: latest.createdAt },
        previous: null,
        delta: null,
        direction: "first-scan",
      });
    }

    const delta = (latest.riskScore ?? 0) - (previous.riskScore ?? 0);
    const direction = delta > 0 ? "up" : delta < 0 ? "down" : "same";

    return NextResponse.json({
      repo: repo.fullName,
      latest: { riskScore: latest.riskScore, createdAt: latest.createdAt },
      previous: { riskScore: previous.riskScore, createdAt: previous.createdAt },
      delta,
      direction,
    });
  } catch (err) {
    console.error("Preflight: failed to compute risk trend", err);
    return NextResponse.json({ error: "Failed to compute risk trend." }, { status: 500 });
  }
}