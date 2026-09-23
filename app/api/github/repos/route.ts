import { NextRequest, NextResponse } from "next/server";

export async function GET(request: NextRequest) {
  const token = request.cookies.get("github_access_token")?.value;

  if (!token) {
    return NextResponse.json({ error: "Not authenticated with GitHub" }, { status: 401 });
  }

  const response = await fetch("https://api.github.com/user/repos?sort=updated&per_page=20", {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
    },
  });

  if (!response.ok) {
    const errorBody = await response.text();
    console.error("GitHub API error:", response.status, errorBody);
    return NextResponse.json({ error: "Failed to fetch repositories" }, { status: response.status });
  }

  const repos = await response.json();

  // Return only what we actually need — not GitHub's full payload
  const simplified = repos.map((r: any) => ({
    githubId: r.id,
    name: r.name,
    fullName: r.full_name,
    ownerLogin: r.owner.login,
    private: r.private,
    updatedAt: r.updated_at,
  }));

  return NextResponse.json({ repos: simplified });
}