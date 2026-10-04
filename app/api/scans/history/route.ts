import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(request: NextRequest) {
  const token = request.cookies.get("github_access_token")?.value;
  if (!token) {
    return NextResponse.json({ error: "Not authenticated with GitHub" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const githubId = searchParams.get("githubId");

  try {
    const scans = await prisma.scan.findMany({
      where: githubId ? { repo: { githubId: Number(githubId) } } : undefined,
      orderBy: { createdAt: "desc" },
      take: 20,
      include: {
        repo: { select: { name: true, fullName: true, ownerLogin: true } },
        _count: { select: { issues: true } },
      },
    });

    return NextResponse.json({
      scans: scans.map((s) => ({
        id: s.id,
        repoName: s.repo.fullName,
        status: s.status,
        riskScore: s.riskScore,
        issuesFound: s._count.issues,
        createdAt: s.createdAt,
        completedAt: s.completedAt,
      })),
    });
  } catch (err) {
    console.error("Preflight: failed to load scan history", err);
    return NextResponse.json({ error: "Failed to load scan history." }, { status: 500 });
  }
}