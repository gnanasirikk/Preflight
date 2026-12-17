// Builds the labelled dataset: scan each repo with the 16 detectors, deploy it to Vercel,
// and record whether the deployment really succeeded or failed.
//
// Usage:  VERCEL_TOKEN=xxx npx tsx scripts/collect-dataset.ts [maxRepos] [--recheck-failed]
//         --recheck-failed re-deploys "failed" rows that have no reason in dataset/failure_reasons.csv
//         --repos <file> takes the repo list from <file> instead of dataset/repos.txt, and by default
//         stops when every repo in it is done (e.g. to rebuild the same repos after the detectors change)
// Input:  dataset/repos.txt  (one "owner/repo" per line; make it with scripts/find-repos.ts)
// Output: dataset/dataset.csv (one row per repo; safe to re-run, finished repos are skipped)
import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import { execFileSync, spawnSync } from "child_process";
import { Project } from "ts-morph";

import { detectMissingDynamicExport } from "../lib/analyzer/detectMissingDynamicExport";
import { detectTopLevelClientInit } from "../lib/analyzer/detectTopLevelClientInit";
import { detectMissingEnvVarDeclaration } from "../lib/analyzer/detectMissingEnvVarDeclaration";
import { detectPrismaGenerateMissingInBuild } from "../lib/analyzer/detectPrismaGenerateMissingInBuild";
import { detectImageDomainNotWhitelisted } from "../lib/analyzer/detectImageDomainNotWhitelisted";
import { detectEdgeRuntimeNodeApiViolation } from "../lib/analyzer/detectEdgeRuntimeNodeApiViolation";
import { detectNodeEngineMismatch } from "../lib/analyzer/detectNodeEngineMismatch";
import { detectEsmCjsConflict } from "../lib/analyzer/detectEsmCjsConflict";
import { detectOversizedServerlessFunction } from "../lib/analyzer/detectOversizedServerlessFunction";
import { detectClerkInstanceKeyMismatch } from "../lib/analyzer/detectClerkInstanceKeyMismatch";
import { detectHardcodedLocalhostUrl } from "../lib/analyzer/detectHardcodedLocalhostUrl";
import { detectLlmJsonMarkdownWrapping } from "../lib/analyzer/detectLlmJsonMarkdownWrapping";
import { detectNextConfigEnvNoFallback } from "../lib/analyzer/detectNextConfigEnvNoFallback";
import { detectOpenEndedNodeEngine } from "../lib/analyzer/detectOpenEndedNodeEngine";
import { detectBrowserApiInServerComponent } from "../lib/analyzer/detectBrowserApiInServerComponent";
import { detectImportPathCaseMismatch, listRepoFiles } from "../lib/analyzer/detectImportPathCaseMismatch";

const PATTERNS = [
  "missing-dynamic-export", "top-level-client-init", "missing-env-var-declaration",
  "prisma-generate-missing-in-build", "image-domain-not-whitelisted", "edge-runtime-node-api-violation",
  "node-engine-mismatch", "esm-cjs-conflict", "oversized-serverless-function",
  "clerk-instance-key-mismatch", "hardcoded-localhost-url", "llm-json-markdown-wrapping",
  "next-config-env-no-fallback", "open-ended-node-engine", "browser-api-in-server-component",
  "import-path-case-mismatch",
];
const OUT = "dataset/dataset.csv";
const REASONS = "dataset/failure_reasons.csv";
const PENDING = "dataset/recheck-pending.txt";
const WORK = "dataset/work";
const token = process.env.VERCEL_TOKEN;
// No token needed if you ran `npx vercel@latest login` once: the CLI then uses that saved login.

interface F { patternId: string; severity: "LOW" | "MEDIUM" | "HIGH" }

function scan(root: string): { findings: F[]; files: number } {
  const findings: F[] = [
    ...detectPrismaGenerateMissingInBuild(root), ...detectNodeEngineMismatch(root), ...detectClerkInstanceKeyMismatch(root),
    ...detectNextConfigEnvNoFallback(root), ...detectOpenEndedNodeEngine(root),
  ] as F[];
  const repoFiles = listRepoFiles(root);
  const project = new Project({ compilerOptions: { jsx: 4 }, skipAddingFilesFromTsConfig: true });
  project.addSourceFilesAtPaths([`${root}/**/*.ts`, `${root}/**/*.tsx`, `!${root}/**/node_modules/**`, `!${root}/**/.next/**`]);
  const files = project.getSourceFiles();
  for (const sf of files) {
    const rel = path.relative(root, sf.getFilePath()).split(path.sep).join("/");
    findings.push(
      ...(detectMissingDynamicExport(sf) as F[]), ...(detectTopLevelClientInit(sf) as F[]),
      ...(detectMissingEnvVarDeclaration(sf, root) as F[]), ...(detectImageDomainNotWhitelisted(sf, root) as F[]),
      ...(detectEdgeRuntimeNodeApiViolation(sf) as F[]), ...(detectEsmCjsConflict(sf, root) as F[]),
      ...(detectOversizedServerlessFunction(sf) as F[]), ...(detectHardcodedLocalhostUrl(sf) as F[]),
      ...(detectLlmJsonMarkdownWrapping(sf) as F[]),
      ...(detectBrowserApiInServerComponent(sf, rel) as F[]), ...(detectImportPathCaseMismatch(sf, rel, repoFiles) as F[]),
    );
  }
  return { findings, files: files.length };
}

// Same scoring rule as the app: High 15, Medium 7, Low 3; each pattern counted at most 3 times; cap 100.
function score(findings: F[]) {
  const w = { HIGH: 15, MEDIUM: 7, LOW: 3 }; const seen = new Map<string, number>(); let raw = 0;
  for (const f of findings) { const n = seen.get(f.patternId) ?? 0; if (n >= 3) continue; seen.set(f.patternId, n + 1); raw += w[f.severity]; }
  return Math.min(100, raw);
}

// Remove things that make Vercel refuse the upload for reasons unrelated to the code.
// Runs after scan(), so the recorded features describe the repo exactly as cloned.
function prepareForDeploy(dir: string) {
  // With a .git folder the CLI tries to connect the project to the GitHub repo, which needs
  // write access we don't have ("You need admin or write access to the repository ... to link it").
  fs.rmSync(path.join(dir, ".git"), { recursive: true, force: true });

  // Hobby plans reject crons that run more than once a day. Crons don't affect the build.
  const vercelJson = path.join(dir, "vercel.json");
  if (fs.existsSync(vercelJson)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(vercelJson, "utf-8"));
      if (cfg && typeof cfg === "object" && "crons" in cfg) {
        delete cfg.crons;
        fs.writeFileSync(vercelJson, JSON.stringify(cfg, null, 2));
      }
    } catch { /* invalid vercel.json: leave it, Vercel's reaction is a real outcome */ }
  }

  // Vercel rejects symlinks that are broken or point outside the project ("... is not a valid symlink").
  const root = fs.realpathSync(dir);
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) {
        let target: string | null = null;
        try { target = fs.realpathSync(p); } catch { /* broken */ }
        if (!target || !(target === root || target.startsWith(root + path.sep))) fs.unlinkSync(p); // removes the link, never its target
      } else if (e.isDirectory() && e.name !== "node_modules") {
        walk(p);
      }
    }
  };
  walk(root);
}

function vercel(args: string[], timeoutMs: number) {
  // Run npx from our own folder and point the CLI at the clone with --cwd: running npx inside the
  // clone makes npm read the repo's package.json/.npmrc and fail on its quirks
  // (e.g. "npm error Override without name").
  const r = spawnSync("npx", ["--yes", "vercel@latest", ...args, ...(token ? ["--token", token] : [])], {
    encoding: "utf-8", timeout: timeoutMs,
  });
  return { status: r.status, text: `${r.stdout}\n${r.stderr}` };
}

function recordFailureReason(repo: string, text: string) {
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => /error|failed|cannot|not found|missing|exited with/i.test(l));
  const reason = (lines.slice(-3).join(" | ") || "unknown").replace(/[",\n]/g, " ").slice(0, 300);
  if (!fs.existsSync(REASONS)) fs.writeFileSync(REASONS, "repo,reason\n");
  fs.appendFileSync(REASONS, `${repo},"${reason}"\n`);
}

function deploy(dir: string, repo: string): { outcome: "success" | "failed"; note: string } {
  const r = vercel(["deploy", "--yes", "--cwd", dir, "--archive=tgz"], 20 * 60 * 1000);
  const text = r.text;
  if (r.status === 0) return { outcome: "success", note: "" };

  // The build finished, then Vercel blocked the release because of a known Next.js CVE.
  // The code built fine, so for this dataset it is a success.
  if (/Build Completed/i.test(text) && /Vulnerable version of Next\.js/i.test(text)) {
    console.log("build completed; release blocked only by Vercel's Next.js CVE check -> success");
    return { outcome: "success", note: "vulnerable-next" };
  }

  // A real build failure means Vercel accepted the upload, started a build, and the build errored.
  // Newer CLIs print "Inspect   https://vercel.com/..." (no colon) and a JSON block like
  // {"reason": "deploy_failed", "error": {"name": "BUILD_ERROR", "message": "Command \"npm run build\" exited with 1"}}
  // where the quotes are escaped, so the command pattern allows an optional backslash before each quote.
  const reachedBuild = /\bInspect\b|inspect\.vercel|Building|Queued|"reason":\s*"deploy_failed"/i.test(text);
  const BUILD_ERROR = /Command \\?".*?\\?" exited with|"name":\s*"BUILD_ERROR"|Build Failed|Failed to compile|Error: Command failed|Build failed/i;
  const buildError = BUILD_ERROR.test(text);

  // The CLI lost track of the deployment ("Could not confirm the status of deployment dpl_..."), or our
  // 20-minute limit killed it (exit null) after the upload: ask Vercel for the final state instead of guessing.
  const lost = text.match(/Could not confirm the status of deployment (dpl_\w+)/)?.[1]
    ?? (r.status === null && !buildError ? text.match(/Preview\s+(https:\/\/\S+\.vercel\.app)/)?.[1] : undefined);
  if (lost) {
    console.log(`CLI lost track of ${lost}, waiting for it with vercel inspect...`);
    const i = vercel(["inspect", lost, "--wait", "--timeout", "15m"], 17 * 60 * 1000);
    if (i.status === 0) return { outcome: "success", note: "" };
    if (/●\s*Error|status\s+.*Error/i.test(i.text) || BUILD_ERROR.test(i.text)) {
      recordFailureReason(repo, `${text}\n${i.text}`);
      return { outcome: "failed", note: "" };
    }
  }
  if (reachedBuild && buildError) {
    // Keep the real reason so we can later check whether our patterns explain the failures.
    recordFailureReason(repo, text);
    return { outcome: "failed", note: "" };
  }
  // Anything else (bad token, wrong scope, limits, network, CLI crash) is NOT a code failure: do not label it.
  fs.appendFileSync("dataset/deploy-errors.log", `\n=== ${repo} (exit ${r.status})\n${text.slice(-1200)}\n`);
  return { outcome: "failed", note: "INFRA" };
}

// --recheck-failed: drop "failed" rows that have no entry in failure_reasons.csv (written by an
// older version of this script that couldn't tell infra problems from build errors) so they are
// deployed again. The CSV is backed up first. Returns the dropped repos and the row count before.
function dropUnexplainedFailures(): { dropped: string[]; before: number } {
  const lines = fs.readFileSync(OUT, "utf-8").split("\n").filter(Boolean);
  const explained = new Set(
    fs.existsSync(REASONS) ? fs.readFileSync(REASONS, "utf-8").split("\n").slice(1).map((l) => l.split(",")[0]).filter(Boolean) : [],
  );
  const dropped: string[] = [];
  const kept = [lines[0]];
  for (const l of lines.slice(1)) {
    const cols = l.split(",");
    if (cols[cols.length - 1] === "failed" && !explained.has(cols[0])) dropped.push(cols[0]);
    else kept.push(l);
  }
  if (dropped.length) {
    const backup = `${OUT}.bak-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    fs.copyFileSync(OUT, backup);
    // Queue them before removing the rows: some aren't in repos.txt, so this file is the only record left.
    fs.writeFileSync(PENDING, [...new Set([...readPending(), ...dropped])].join("\n") + "\n");
    fs.writeFileSync(OUT, kept.join("\n") + "\n");
    console.log(`recheck: removed ${dropped.length} failed rows with no recorded reason (backup: ${backup})`);
  } else {
    console.log("recheck: every failed row already has a recorded reason");
  }
  return { dropped, before: lines.length - 1 };
}

// Repos waiting to be re-deployed by --recheck-failed. A repo leaves the queue once it has a row again.
function readPending(): string[] {
  return fs.existsSync(PENDING) ? fs.readFileSync(PENDING, "utf-8").split("\n").map((l) => l.trim()).filter(Boolean) : [];
}

async function main() {
  const args = process.argv.slice(2);
  const recheck = args.includes("--recheck-failed");
  const reposIdx = args.indexOf("--repos");
  const reposFile = reposIdx >= 0 ? args[reposIdx + 1] : "dataset/repos.txt";
  if (!reposFile) throw new Error("--repos needs a file path");
  const maxArg = args.find((a, i) => !a.startsWith("--") && i !== reposIdx + 1);
  let repos = fs.readFileSync(reposFile, "utf-8").split("\n").map((l) => l.trim()).filter(Boolean);
  const header = ["repo", ...PATTERNS, "high", "medium", "low", "total_issues", "files_scanned", "risk_score", "outcome"].join(",");
  if (!fs.existsSync(OUT)) fs.writeFileSync(OUT, header + "\n");
  // A dataset made with a different detector set has different columns: appending to it would
  // misalign every new row. Move the old file aside (keep it, e.g. for the paper) and re-run.
  const existingHeader = fs.readFileSync(OUT, "utf-8").split("\n")[0];
  if (existingHeader !== header) {
    console.error(`${OUT} has different columns from the current detectors.\n` +
      `Move it aside first, e.g.  mv ${OUT} dataset/dataset.12-patterns.csv  then re-run to rebuild it.`);
    process.exit(1);
  }
  let max = Number(maxArg || (reposIdx >= 0 ? repos.length : 60));
  if (recheck) dropUnexplainedFailures();
  const done = new Set(fs.readFileSync(OUT, "utf-8").split("\n").slice(1).map((l) => l.split(",")[0]).filter(Boolean));
  // Queued re-checks go first (even when not in repos.txt). With --recheck-failed and no maxRepos,
  // the default is to stop once every queued repo has been tried.
  const pending = readPending().filter((r) => !done.has(r));
  fs.writeFileSync(PENDING, pending.length ? pending.join("\n") + "\n" : "");
  if (recheck) {
    repos = [...new Set([...pending, ...repos])];
    if (!maxArg) max = done.size + pending.length;
    console.log(`recheck: ${pending.length} repos queued for re-deploy`);
  }
  fs.mkdirSync(WORK, { recursive: true });
  let rows = done.size;
  let infraStreak = 0;

  for (const repo of repos) {
    if (rows >= max) break;
    if (done.has(repo)) continue;
    // Vercel names the project after the folder: it must be lowercase, with no "---" and under 100 chars.
    const dir = path.join(WORK, "pf-" + repo.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60));
    try {
      console.log(`\n== ${repo}`);
      fs.rmSync(dir, { recursive: true, force: true });
      execFileSync("git", ["clone", "--depth", "1", `https://github.com/${repo}.git`, dir], { stdio: "ignore", timeout: 120000 });
      const pkgPath = path.join(dir, "package.json");
      if (!fs.existsSync(pkgPath)) { console.log("skip: no package.json at root"); continue; }
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
      if (!{ ...pkg.dependencies, ...pkg.devDependencies }["next"]) { console.log("skip: not a Next.js app"); continue; }

      const { findings, files } = scan(dir);
      const counts = PATTERNS.map((p) => findings.filter((f) => f.patternId === p).length);
      const sev = (s: string) => findings.filter((f) => f.severity === s).length;
      console.log(`scanned ${files} files, ${findings.length} issues, deploying...`);
      prepareForDeploy(dir);
      const { outcome, note } = deploy(dir, repo);
      if (note === "INFRA") { console.log("deploy did not reach a real build (token, limit or network?). See dataset/deploy-errors.log. Nothing was recorded for this repo.");
        if (++infraStreak >= 3) { console.log("3 in a row: stopping. Fix the problem in deploy-errors.log, then re-run."); break; }
        continue; }
      infraStreak = 0;
      fs.appendFileSync(OUT, [repo, ...counts, sev("HIGH"), sev("MEDIUM"), sev("LOW"), findings.length, files, score(findings), outcome].join(",") + "\n");
      rows++;
      console.log(`outcome: ${outcome} (${rows}/${max})`);
    } catch (e) {
      console.log("skip:", (e as Error).message.split("\n")[0]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  console.log(`\nDone. ${rows} rows in ${OUT}`);
}
main();
