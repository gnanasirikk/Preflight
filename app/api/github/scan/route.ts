import { NextRequest, NextResponse } from "next/server";
import { Project } from "ts-morph";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

import { detectMissingDynamicExport } from "@/lib/analyzer/detectMissingDynamicExport";
import { detectTopLevelClientInit } from "@/lib/analyzer/detectTopLevelClientInit";
import { detectHardcodedLocalhostUrl } from "@/lib/analyzer/detectHardcodedLocalhostUrl";
import { detectLlmJsonMarkdownWrapping } from "@/lib/analyzer/detectLlmJsonMarkdownWrapping";
import { detectEdgeRuntimeNodeApiViolation } from "@/lib/analyzer/detectEdgeRuntimeNodeApiViolation";
import { detectOversizedServerlessFunction } from "@/lib/analyzer/detectOversizedServerlessFunction";
import { detectEsmCjsConflict } from "@/lib/analyzer/detectEsmCjsConflict";
import { detectImageDomainNotWhitelisted } from "@/lib/analyzer/detectImageDomainNotWhitelisted";
import { detectMissingEnvVarDeclaration } from "@/lib/analyzer/detectMissingEnvVarDeclaration";
import { detectNodeEngineMismatch } from "@/lib/analyzer/detectNodeEngineMismatch";
import { detectPrismaGenerateMissingInBuild } from "@/lib/analyzer/detectPrismaGenerateMissingInBuild";
import { detectClerkInstanceKeyMismatch } from "@/lib/analyzer/detectClerkInstanceKeyMismatch";
import { detectNextConfigEnvNoFallback } from "@/lib/analyzer/detectNextConfigEnvNoFallback";
import { detectOpenEndedNodeEngine } from "@/lib/analyzer/detectOpenEndedNodeEngine";
import { detectBrowserApiInServerComponent } from "@/lib/analyzer/detectBrowserApiInServerComponent";
import { detectImportPathCaseMismatch } from "@/lib/analyzer/detectImportPathCaseMismatch";
import { prisma } from "@/lib/prisma";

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

// Many "undeclared env var" findings read as noise, so collapse them into one.
function groupEnvVarFindings(findings: Finding[]): Finding[] {
  const envFindings = findings.filter((f) => f.patternId === "missing-env-var-declaration");
  if (envFindings.length <= 1) return findings;

  const vars = new Set<string>();
  for (const f of envFindings) {
    const m = f.description.match(/process\.env\.([A-Z0-9_]+)/);
    if (m) vars.add(m[1]);
  }

  const grouped: Finding = {
    ...envFindings[0],
    title: `${vars.size} undeclared environment variable${vars.size === 1 ? "" : "s"}`,
    description: `These variables are used in code but not documented in .env.example: ${[...vars].join(", ")}. Undocumented variables are easy to forget in Vercel's dashboard, leaving them undefined in production.`,
  };
  return [...findings.filter((f) => f.patternId !== "missing-env-var-declaration"), grouped];
}

async function fetchRepoFileTree(owner: string, repo: string, token: string) {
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
  const defaultBranch = repoInfo.default_branch || "main";

  const treeRes = await fetchWithRetry(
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
    const res = await fetchWithRetry(
      `https://api.github.com/repos/${owner}/${repo}/contents/${encodedPath}`,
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

// Some detectors read local config files (package.json, .env.example, next.config.*,
// prisma/schema.prisma) instead of parsing source. Since a scan only has GitHub API
// access, not a real checkout, mirror just those few files into a throwaway temp
// folder so those detectors can run unmodified against it.
async function buildProjectRootSnapshot(
  owner: string,
  repo: string,
  tree: GitHubTreeItem[],
  token: string
): Promise<string> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "preflight-"));
  const filesToMirror = [
    "package.json",
    ".env.example",
    "prisma/schema.prisma",
    "next.config.js",
    "next.config.ts",
    "next.config.mjs",
    "next.config.cjs",
    // Only for the Clerk key check, and only if the repo commits it. The detector reports
    // key prefixes, never values, and the temp folder is deleted when the scan ends.
    ".env",
  ];
  const existingPaths = new Set(tree.map((t) => t.path));

  for (const relPath of filesToMirror) {
    if (!existingPaths.has(relPath)) continue;
    const content = await fetchFileContent(owner, repo, relPath, token);
    if (!content) continue;
    const dest = path.join(tempDir, relPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, "utf-8");
  }
  return tempDir;
}

// Findings from the temp-folder detectors report absolute tempDir paths; trim those
// back to repo-relative paths so they read sensibly in the UI.
function relativizeFindings(findings: Finding[], tempDir: string): Finding[] {
  return findings.map((f) => ({
    ...f,
    filePath: f.filePath.startsWith(tempDir) ? f.filePath.slice(tempDir.length + 1) : f.filePath,
  }));
}

// Optional: ask the Python ML service for a failure probability. Never blocks the scan.
async function getMlPrediction(findings: Finding[]): Promise<{ failure_probability: number; level: string } | null> {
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
    return res.ok ? await res.json() : null;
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

  let owner: string, repo: string, githubId: number;
  try {
    ({ owner, repo, githubId } = await request.json());
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON with owner, repo and githubId." }, { status: 400 });
  }
  if (!owner || !repo || !githubId) {
    return NextResponse.json({ error: "owner, repo and githubId are required" }, { status: 400 });
  }

  let tree: GitHubTreeItem[];
  try {
    tree = await fetchRepoFileTree(owner, repo, token);
  } catch (err) {
    if (isGitHubApiError(err)) {
      return NextResponse.json({ error: err.message }, { status: err.status === 429 ? 429 : err.status === 404 ? 404 : 502 });
    }
    console.error("Preflight scan: unexpected error fetching repo tree", err);
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "Unexpected error fetching repository from GitHub.", detail }, { status: 502 });
  }

  const candidateFiles = tree
    .filter((item) => item.type === "blob")
    .filter((item) => /\.(ts|tsx)$/.test(item.path))
    .filter((item) => !item.path.includes("node_modules") && !item.path.includes(".next"))
    .filter((item) => !/(^|\/)(test-fixtures|__tests__|__mocks__|scripts)\//.test(item.path))
    .filter((item) => !/\.(test|spec)\.(ts|tsx)$/.test(item.path))    .slice(0, 40);

  let allFindings: Finding[] = [];
  const project = new Project({ compilerOptions: { jsx: 4 } }); // jsx: 4 = ReactJSX, needed to parse .tsx for the Image-domain detector

  const projectRoot = await buildProjectRootSnapshot(owner, repo, tree, token);

  try {
    // Project-root-level checks run once per scan, not per file.
    allFindings.push(...relativizeFindings(detectNodeEngineMismatch(projectRoot) as Finding[], projectRoot));
    allFindings.push(...relativizeFindings(detectPrismaGenerateMissingInBuild(projectRoot) as Finding[], projectRoot));
    allFindings.push(...relativizeFindings(detectClerkInstanceKeyMismatch(projectRoot) as Finding[], projectRoot));
    allFindings.push(...relativizeFindings(detectNextConfigEnvNoFallback(projectRoot) as Finding[], projectRoot));
    allFindings.push(...relativizeFindings(detectOpenEndedNodeEngine(projectRoot) as Finding[], projectRoot));
    const repoFiles = tree.filter((t) => t.type === "blob").map((t) => t.path);

        const contents = await mapWithConcurrency(candidateFiles, 8, (f) =>
      fetchFileContent(owner, repo, f.path, token)
    );

    for (let i = 0; i < candidateFiles.length; i++) {
      const file = candidateFiles[i];
      const content = contents[i];
      if (!content) continue;

      let sourceFile;
      try {
        sourceFile = project.createSourceFile(file.path, content, { overwrite: true });
      } catch (err) {
        console.warn(`Preflight scan: failed to parse ${file.path}`, err);
        continue;
      }

      const findings = [
        ...detectMissingDynamicExport(sourceFile),
        ...detectTopLevelClientInit(sourceFile),
        ...detectHardcodedLocalhostUrl(sourceFile),
        ...detectLlmJsonMarkdownWrapping(sourceFile),
        ...detectEdgeRuntimeNodeApiViolation(sourceFile),
        ...detectOversizedServerlessFunction(sourceFile),
        ...detectEsmCjsConflict(sourceFile, projectRoot),
        ...detectImageDomainNotWhitelisted(sourceFile, projectRoot),
        ...detectMissingEnvVarDeclaration(sourceFile, projectRoot),
        ...detectBrowserApiInServerComponent(sourceFile, file.path),
        ...detectImportPathCaseMismatch(sourceFile, file.path, repoFiles),
      ];

      allFindings.push(
        ...(findings as Finding[]).map((f) => ({ ...f, filePath: file.path }))
      );
        }
  } finally {
    fs.rmSync(projectRoot, { recursive: true, force: true });
  }

  allFindings = groupEnvVarFindings(allFindings);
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
        status: "COMPLETED",
        riskScore,
        mlProbability: ml?.failure_probability ?? null,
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
    scannedFiles: candidateFiles.length,
    issuesFound: allFindings.length,
    findings: allFindings,
  });
}