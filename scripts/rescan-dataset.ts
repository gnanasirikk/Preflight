// Rebuilds the dataset's feature columns after the detectors change, without deploying again.
// Each repo is scanned as it was when it was deployed (its last commit before --before), and keeps
// the outcome already recorded for it. Deploying again would label today's code instead, which may
// have been fixed since (spree/storefront was).
//
// Usage:  npx tsx scripts/rescan-dataset.ts --from <old dataset.csv> --before <ISO time of the deploy run> [--out dataset/dataset.csv]
//         --pins <csv> (optional, default dataset/rescan-pins.csv): repo,before,reason rows that give
//         a repo its own cutoff, e.g. when its recorded failure is documented by an earlier build log
// Output: the new dataset, plus <out>.commits.csv with the commit scanned for each repo. Repos with
//         commits close to --before are marked "check": the deployed commit is not certain for them.
import * as fs from "fs";
import * as path from "path";
import { execFileSync } from "child_process";
import { analyzeProject, PATTERN_IDS, type Finding } from "../lib/analyzer";

const WORK = "dataset/work/rescan";
const UNCERTAIN_HOURS = 24; // a commit this close before the cutoff may not be the one that was deployed

function arg(name: string, fallback?: string): string {
  const i = process.argv.indexOf(name);
  const v = i >= 0 ? process.argv[i + 1] : fallback;
  if (!v) throw new Error(`${name} is required`);
  return v;
}

// Same scoring rule as the app: High 15, Medium 7, Low 3; each pattern counted at most 3 times; cap 100.
function score(findings: Finding[]) {
  const w = { HIGH: 15, MEDIUM: 7, LOW: 3 };
  const seen = new Map<string, number>();
  let raw = 0;
  for (const f of findings) {
    const n = seen.get(f.patternId) ?? 0;
    if (n >= 3) continue;
    seen.set(f.patternId, n + 1);
    raw += w[f.severity];
  }
  return Math.min(100, raw);
}

const git = (dir: string, ...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"], timeout: 180000 }).trim();

// Clone with enough history to go back to the deploy time, and check out the last commit before it.
function checkoutAt(repo: string, before: Date, dir: string): { commit: string; date: string } {
  if (!fs.existsSync(path.join(dir, ".git"))) {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    const since = new Date(before.getTime() - 60 * 24 * 3600 * 1000).toISOString();
    try {
      execFileSync("git", ["clone", "--quiet", `--shallow-since=${since}`, `https://github.com/${repo}.git`, dir], { stdio: "ignore", timeout: 300000 });
    } catch {
      // --shallow-since fails when the repo has no commits in that window: clone everything instead
      fs.rmSync(dir, { recursive: true, force: true });
      execFileSync("git", ["clone", "--quiet", `https://github.com/${repo}.git`, dir], { stdio: "ignore", timeout: 300000 });
    }
  }
  let commit = git(dir, "rev-list", "-1", `--before=${before.toISOString()}`, "HEAD");
  if (!commit) {
    // every commit in the shallow history is newer: fetch the rest
    git(dir, "fetch", "--quiet", "--unshallow");
    commit = git(dir, "rev-list", "-1", `--before=${before.toISOString()}`, "HEAD");
  }
  if (!commit) throw new Error("no commit before the cutoff");
  git(dir, "checkout", "--quiet", "--force", commit);
  git(dir, "clean", "-fdxq");
  return { commit, date: git(dir, "log", "-1", "--format=%cI", commit) };
}

async function main() {
  const from = arg("--from");
  const out = arg("--out", "dataset/dataset.csv");
  const before = new Date(arg("--before"));
  if (isNaN(before.getTime())) throw new Error("--before must be a date, e.g. 2026-12-15T17:07:00+05:30");

  const pinsFile = arg("--pins", "dataset/rescan-pins.csv");
  const pins = new Map<string, Date>();
  if (fs.existsSync(pinsFile)) {
    for (const l of fs.readFileSync(pinsFile, "utf-8").split("\n").slice(1).filter(Boolean)) {
      const [repo, when] = l.split(",");
      pins.set(repo, new Date(when));
    }
  }

  const old = fs.readFileSync(from, "utf-8").split("\n").filter(Boolean);
  const rows = old.slice(1).map((l) => {
    const c = l.split(",");
    return { repo: c[0], outcome: c[c.length - 1] };
  });

  const header = ["repo", ...PATTERN_IDS, "high", "medium", "low", "total_issues", "files_scanned", "risk_score", "outcome"];
  const lines = [header.join(",")];
  const commits = ["repo,commit,commit_date,certainty"];

  for (const [i, { repo, outcome }] of rows.entries()) {
    const dir = path.join(WORK, repo.replace("/", "__"));
    try {
      const cutoff = pins.get(repo) ?? before;
      const { commit, date } = checkoutAt(repo, cutoff, dir);
      const hoursBefore = (cutoff.getTime() - new Date(date).getTime()) / 3600000;
      const certainty = pins.has(repo) ? "pinned" : hoursBefore < UNCERTAIN_HOURS ? "check" : "ok";
      const { findings, filesScanned, errors } = await analyzeProject(dir);
      for (const e of errors) console.log(`  detector ${e.patternId} failed: ${e.message}`);
      const counts = PATTERN_IDS.map((p) => findings.filter((f) => f.patternId === p).length);
      const sev = (s: string) => findings.filter((f) => f.severity === s).length;
      lines.push([repo, ...counts, sev("HIGH"), sev("MEDIUM"), sev("LOW"), findings.length, filesScanned, score(findings), outcome].join(","));
      commits.push([repo, commit, date, certainty].join(","));
      console.log(`${String(i + 1).padStart(2)}/${rows.length} ${repo.padEnd(45)} ${outcome.padEnd(7)} ${findings.length} findings  ${commit.slice(0, 7)} ${date.slice(0, 10)}${certainty === "check" ? "  (commit close to cutoff)" : certainty === "pinned" ? "  (pinned)" : ""}`);
    } catch (e) {
      console.log(`${String(i + 1).padStart(2)}/${rows.length} ${repo}: SKIPPED (${(e as Error).message.split("\n")[0]})`);
    }
  }
  fs.writeFileSync(out, lines.join("\n") + "\n");
  fs.writeFileSync(out.replace(/\.csv$/, "") + ".commits.csv", commits.join("\n") + "\n");
  console.log(`\n${lines.length - 1} of ${rows.length} rows written to ${out}`);
}

main();
