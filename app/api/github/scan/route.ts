import { NextRequest, NextResponse } from "next/server";
import { Project } from "ts-morph";

import { detectMissingDynamicExport } from "@/lib/analyzer/detectMissingDynamicExport";
import { detectTopLevelClientInit } from "@/lib/analyzer/detectTopLevelClientInit";
import { detectHardcodedLocalhostUrl } from "@/lib/analyzer/detectHardcodedLocalhostUrl";
import { detectLlmJsonMarkdownWrapping } from "@/lib/analyzer/detectLlmJsonMarkdownWrapping";

interface GitHubTreeItem {
  path: string;
  type: string;
  url: string;
}

interface Finding {
  patternId: string;
  filePath: string;
  lineNumber: number;
  severity: "LOW" | "MEDIUM" | "HIGH";
  title: string;
  description: string;
}

class GitHubApiError extends Error {
  status: number;
  isGitHubApiError = true; // plain-property marker; `instanceof` can break across Next.js dev-mode hot reloads
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function isGitHubApiError(err: unknown): err is GitHubApiError {
  return typeof err === "object" && err !== null && (err as any).isGitHubApiError === true;
}

async function fetchRepoFileTree(owner: string, repo: string, token: string) {
  const repoInfoRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
  });
  if (repoInfoRes.status === 404) {
    throw new GitHubApiError(404, `Repository ${owner}/${repo} was not found or is not accessible.`);
  }
  if (repoInfoRes.status === 403 || repoInfoRes.status === 429) {
    throw new GitHubApiError(429, "GitHub API rate limit reached. Please try again shortly.");
  }
  if (!repoInfoRes.ok) {
    throw new GitHubApiError(repoInfoRes.status, `GitHub API error while fetching repo info (${repoInfoRes.status}).`);
  }
  const repoInfo = await repoInfoRes.json();
  const defaultBranch = repoInfo.default_branch || "main";

  const treeRes = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/git/trees/${defaultBranch}?recursive=1`,
    { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } }
  );
  if (!treeRes.ok) {
    throw new GitHubApiError(treeRes.status, `GitHub API error while fetching file tree (${treeRes.status}).`);
  }
  const treeData = await treeRes.json();
  if (treeData.truncated) {
    console.warn(`Preflight: file tree for ${owner}/${repo} was truncated by GitHub's API.`);
  }
  return (treeData.tree || []) as GitHubTreeItem[];
}

async function fetchFileContent(owner: string, repo: string, path: string, token: string): Promise<string> {
  try {
    const encodedPath = path.split("/").map(encodeURIComponent).join("/");
    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/contents/${encodedPath}`,
      { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } }
    );
    if (!res.ok) return ""; // skip unreadable/oversized files rather than failing the whole scan
    const data = await res.json();
    if (!data.content || data.encoding !== "base64") return "";
    return Buffer.from(data.content, "base64").toString("utf-8");
  } catch {
    // network hiccup on a single file shouldn't abort the whole scan
    return "";
  }
}

export async function POST(request: NextRequest) {
  const token = request.cookies.get("github_access_token")?.value;
  if (!token) {
    return NextResponse.json({ error: "Not authenticated with GitHub" }, { status: 401 });
  }

  let owner: string, repo: string;
  try {
    ({ owner, repo } = await request.json());
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON with owner and repo." }, { status: 400 });
  }
  if (!owner || !repo) {
    return NextResponse.json({ error: "owner and repo are required" }, { status: 400 });
  }

  let tree: GitHubTreeItem[];
  try {
    tree = await fetchRepoFileTree(owner, repo, token);
  } catch (err) {
    if (isGitHubApiError(err)) {
      return NextResponse.json({ error: err.message }, { status: err.status === 429 ? 429 : err.status === 404 ? 404 : 502 });
    }
    // Log the real error server-side so failures are diagnosable instead of a flat 502.
    console.error("Preflight scan: unexpected error fetching repo tree", err);
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "Unexpected error fetching repository from GitHub.", detail }, { status: 502 });
  }

  // Only scan real source files, skip node_modules/build output, cap for speed
  const candidateFiles = tree
    .filter((item) => item.type === "blob")
    .filter((item) => /\.(ts|tsx)$/.test(item.path))
    .filter((item) => !item.path.includes("node_modules") && !item.path.includes(".next"))
    .slice(0, 40); // keep this fast for a first version

  const allFindings: Finding[] = [];
  const project = new Project();

  for (const file of candidateFiles) {
    const content = await fetchFileContent(owner, repo, file.path, token);
    if (!content) continue;

    let sourceFile;
    try {
      sourceFile = project.createSourceFile(file.path, content, { overwrite: true });
    } catch (err) {
      // a single malformed/unparseable file shouldn't abort the whole scan
      console.warn(`Preflight scan: failed to parse ${file.path}`, err);
      continue;
    }

    const findings = [
      ...detectMissingDynamicExport(sourceFile),
      ...detectTopLevelClientInit(sourceFile),
      ...detectHardcodedLocalhostUrl(sourceFile),
      ...detectLlmJsonMarkdownWrapping(sourceFile),
    ];

    allFindings.push(...(findings as Finding[]));
  }

  return NextResponse.json({
    scannedFiles: candidateFiles.length,
    issuesFound: allFindings.length,
    findings: allFindings,
  });
}