import { NextRequest, NextResponse } from "next/server";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

import { analyzeProject, type Finding } from "@/lib/analyzer";
import { findAppRoot, selectFilesToDownload } from "@/lib/analyzer/selectFiles";
import { prisma } from "@/lib/prisma";
import type { MlLevel, MlPrediction } from "@/lib/risk";

interface GitHubTreeItem {
  path: string;
  type: string;
  url: string;
  size?: number;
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
  return typeof err === "object" && err !== null && (err as { isGitHubApiError?: unknown }).isGitHubApiError === true;
}
function computeRiskScore(findings: Finding[]) {
  const weight = { HIGH: 15, MEDIUM: 7, LOW: 3 };
  const MAX_PER_PATTERN = 3; // repeats of the same finding type add diminishing weight
  const counted = new Map<string, number>();
  let raw = 0;
  for (const f of findings) {
    const n = counted.get(f.patternId) ?? 0;
    if (n >= MAX_PER_PATTERN) continue;
    counted.set(f.patternId, n + 1);
    raw += weight[f.severity];
  }
  return Math.min(100, raw);
}

// Resolves the branch (default branch when none is given) to its latest commit and returns that
// commit's file tree. Files are then read at the same commit, so the scan sees one consistent version.
async function fetchRepoFileTree(owner: string, repo: string, token: string, branch?: string) {
  const repoInfoRes = await fetchWithRetry(`https://api.github.com/repos/${owner}/${repo}`, {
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
  const ref: string = branch || repoInfo.default_branch || "main";

  // Branch names can contain "/" (e.g. feature/login): encode each part, keep the slashes.
  const refRes = await fetchWithRetry(
    `https://api.github.com/repos/${owner}/${repo}/git/ref/heads/${ref.split("/").map(encodeURIComponent).join("/")}`,
    { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } }
  );
  if (refRes.status === 404) throw new GitHubApiError(404, `Branch "${ref}" was not found in ${owner}/${repo}.`);
  if (!refRes.ok) throw new GitHubApiError(refRes.status, `GitHub API error while reading branch "${ref}" (${refRes.status}).`);
  const refData = await refRes.json();
  const commitSha: string | undefined = Array.isArray(refData) ? undefined : refData.object?.sha;
  if (!commitSha) throw new GitHubApiError(404, `Branch "${ref}" was not found in ${owner}/${repo}.`);

  const treeRes = await fetchWithRetry(
    `https://api.github.com/repos/${owner}/${repo}/git/trees/${commitSha}?recursive=1`,
    { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } }
  );
  if (!treeRes.ok) {
    throw new GitHubApiError(treeRes.status, `GitHub API error while fetching file tree (${treeRes.status}).`);
  }
  const treeData = await treeRes.json();
  if (treeData.truncated) {
    console.warn(`Preflight: file tree for ${owner}/${repo} was truncated by GitHub's API.`);
  }
  return { tree: (treeData.tree || []) as GitHubTreeItem[], branch: ref, commitSha };
}

async function fetchFileContent(owner: string, repo: string, path: string, token: string, commitSha: string): Promise<string> {
  try {
    const encodedPath = path.split("/").map(encodeURIComponent).join("/");
    const res = await fetchWithRetry(
      `https://api.github.com/repos/${owner}/${repo}/contents/${encodedPath}?ref=${commitSha}`,
      { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } }
    );
    if (!res.ok) return "";
    const data = await res.json();
    if (!data.content || data.encoding !== "base64") return "";
    return Buffer.from(data.content, "base64").toString("utf-8");
  } catch {
    return "";
  }
}

// The scan only has GitHub API access, not a checkout, so it downloads the files the detectors
// need into a throwaway temp folder (same paths as in the repo) and analyzes that folder.
// Returns the folder and the code files that were downloaded.
// Downloads the Next.js app's folder (the repo root, or e.g. "frontend/") into a temp folder.
// Paths inside the temp folder and in allPaths are relative to that app folder.
async function downloadProject(owner: string, repo: string, tree: GitHubTreeItem[], token: string, commitSha: string) {
  const repoPaths = tree.filter((t) => t.type === "blob").map((t) => t.path);
  const appRoot = await findAppRoot(repoPaths, (p) => fetchFileContent(owner, repo, p, token, commitSha));
  const prefix = appRoot ? `${appRoot}/` : "";
  const allPaths = repoPaths.filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length));
  const { config, code, totalCode } = selectFilesToDownload(allPaths);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "preflight-"));
  const wanted = [...config, ...code];
  const contents = await mapWithConcurrency(wanted, 8, (p) => fetchFileContent(owner, repo, prefix + p, token, commitSha));
  wanted.forEach((rel, i) => {
    if (!contents[i]) return;
    const dest = path.join(tempDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, contents[i], "utf-8");
  });
  return { tempDir, appRoot, allPaths, downloadedCode: code.length, totalCode };
}

// Optional: ask the Python ML service for a risk level. Never blocks the scan.
async function getMlPrediction(findings: Finding[]): Promise<MlPrediction | null> {
  const url = process.env.ML_SERVICE_URL;
  if (!url) return null;
  const pattern_counts: Record<string, number> = {};
  for (const f of findings) pattern_counts[f.patternId] = (pattern_counts[f.patternId] ?? 0) + 1;
  try {
    const res = await fetch(`${url}/predict`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pattern_counts,
        high: findings.filter((f) => f.severity === "HIGH").length,
        medium: findings.filter((f) => f.severity === "MEDIUM").length,
        low: findings.filter((f) => f.severity === "LOW").length,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    // Older services answered { failure_probability, level }
    const d = (await res.json()) as { level?: string; score?: number; failure_probability?: number; observed?: MlPrediction["observed"] };
    const level = d.level?.toUpperCase();
    if (level !== "LOW" && level !== "MEDIUM" && level !== "HIGH") return null;
    return { level: level as MlLevel, score: d.score ?? d.failure_probability ?? 0, observed: d.observed ?? null };
  } catch {
    return null;
  }
}

function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  const attempt = () => fetch(url, { ...init, signal: AbortSignal.timeout(15000) });
  return attempt().catch(() => attempt());
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export async function POST(request: NextRequest) {
  const token = request.cookies.get("github_access_token")?.value;
  if (!token) {
    return NextResponse.json({ error: "Not authenticated with GitHub" }, { status: 401 });
  }

  let owner: string, repo: string, githubId: number, branch: string | undefined;
  try {
    ({ owner, repo, githubId, branch } = await request.json());
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON with owner, repo and githubId." }, { status: 400 });
  }
  if (!owner || !repo || !githubId) {
    return NextResponse.json({ error: "owner, repo and githubId are required" }, { status: 400 });
  }

  if (branch !== undefined && (typeof branch !== "string" || !branch.trim())) {
    return NextResponse.json({ error: "branch must be a branch name" }, { status: 400 });
  }

  let tree: GitHubTreeItem[], scannedBranch: string, commitSha: string;
  try {
    ({ tree, branch: scannedBranch, commitSha } = await fetchRepoFileTree(owner, repo, token, branch));
  } catch (err) {
    if (isGitHubApiError(err)) {
      return NextResponse.json({ error: err.message }, { status: err.status === 429 ? 429 : err.status === 404 ? 404 : 502 });
    }
    console.error("Preflight scan: unexpected error fetching repo tree", err);
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "Unexpected error fetching repository from GitHub.", detail }, { status: 502 });
  }

  let allFindings: Finding[] = [];
  let scannedFiles = 0;
  const { tempDir, appRoot, allPaths, downloadedCode, totalCode } = await downloadProject(owner, repo, tree, token, commitSha);
  try {
    const result = await analyzeProject(tempDir, { allPaths });
    // Report paths from the repo root, e.g. frontend/app/page.tsx
    allFindings = result.findings.map((f) => (appRoot ? { ...f, filePath: `${appRoot}/${f.filePath}` } : f));
    scannedFiles = result.filesScanned;
    for (const e of result.errors) console.warn(`Preflight scan: detector ${e.patternId} failed on ${owner}/${repo}: ${e.message}`);
  } catch (err) {
    console.error("Preflight scan: analysis failed", err);
    return NextResponse.json({ error: "Preflight could not analyze this repository. Try again, or pick another branch." }, { status: 500 });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  const riskScore = computeRiskScore(allFindings);
  const ml = await getMlPrediction(allFindings);
  let scanId: string | null = null;

  try {
    const repoRecord = await prisma.repo.upsert({
      where: { githubId },
      update: { name: repo, fullName: `${owner}/${repo}`, ownerLogin: owner },
      create: { githubId, name: repo, fullName: `${owner}/${repo}`, ownerLogin: owner },
    });

    const scanRecord = await prisma.scan.create({
      data: {
        repoId: repoRecord.id,
        commitSha, // the exact commit scanned, so the result can be matched to a deploy
        status: "COMPLETED",
        riskScore,
        mlProbability: ml?.score ?? null, // raw model score, kept for ranking
        mlLevel: ml?.level ?? null,
        completedAt: new Date(),
        issues: {
          create: allFindings.map((f) => ({
            patternId: f.patternId,
            filePath: f.filePath,
            lineNumber: f.lineNumber,
            severity: f.severity,
            title: f.title,
            description: f.description,
          })),
        },
      },
    });

        scanId = scanRecord.id;

    // Keep only the most recent 10 scans per repo so the table doesn't grow unbounded.
    const oldScans = await prisma.scan.findMany({
      where: { repoId: repoRecord.id },
      orderBy: { createdAt: "desc" },
      skip: 10,
      select: { id: true },
    });
    if (oldScans.length > 0) {
      const oldIds = oldScans.map((s) => s.id);
      await prisma.deploymentOutcome.deleteMany({ where: { scanId: { in: oldIds } } });
      await prisma.issue.deleteMany({ where: { scanId: { in: oldIds } } });
      await prisma.scan.deleteMany({ where: { id: { in: oldIds } } });
    }
  } catch (err) {
    console.error("Preflight scan: failed to persist scan to database", err);
  }
  return NextResponse.json({
    scanId,
    riskScore,
    ml,
    scannedFiles,
    branch: scannedBranch,
    commitSha,
    // The folder holding the Next.js app, "" for the repo root
    appRoot,
    // More code files than a scan downloads: the UI can say the scan was partial.
    totalCodeFiles: totalCode,
    partial: downloadedCode < totalCode,
    issuesFound: allFindings.length,
    findings: allFindings,
  });
}