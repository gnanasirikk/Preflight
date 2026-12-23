import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// The branches of a repository, default branch first, so the page can offer a branch picker.
// GET /api/github/branches?owner=...&repo=...
export async function GET(request: NextRequest) {
  const token = request.cookies.get("github_access_token")?.value;
  if (!token) return NextResponse.json({ error: "Not authenticated with GitHub" }, { status: 401 });

  const owner = request.nextUrl.searchParams.get("owner");
  const repo = request.nextUrl.searchParams.get("repo");
  if (!owner || !repo) return NextResponse.json({ error: "owner and repo are required" }, { status: 400 });

  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" };
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const [infoRes, branchRes] = await Promise.all([
    fetch(base, { headers, signal: AbortSignal.timeout(15000) }).catch(() => null),
    fetch(`${base}/branches?per_page=100`, { headers, signal: AbortSignal.timeout(15000) }).catch(() => null),
  ]);
  if (!infoRes || !branchRes) return NextResponse.json({ error: "Could not reach GitHub." }, { status: 502 });
  if (infoRes.status === 404) return NextResponse.json({ error: "Repository not found." }, { status: 404 });
  if (!infoRes.ok || !branchRes.ok) {
    const status = [infoRes.status, branchRes.status].find((s) => s === 403 || s === 429) ? 429 : 502;
    return NextResponse.json({ error: status === 429 ? "GitHub API rate limit reached." : "Could not load branches." }, { status });
  }

  const defaultBranch: string = (await infoRes.json()).default_branch || "main";
  const names: string[] = ((await branchRes.json()) as { name: string }[]).map((b) => b.name);
  const branches = [defaultBranch, ...names.filter((n) => n !== defaultBranch).sort((a, b) => a.localeCompare(b))];
  return NextResponse.json({ defaultBranch, branches });
}
