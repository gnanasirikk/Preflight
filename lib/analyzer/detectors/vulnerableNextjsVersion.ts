// vulnerable-nextjs-version: the installed Next.js version is affected by CVE-2025-66478, and
// Vercel refuses to deploy it ("Vulnerable version of Next.js detected, please update immediately").
import * as semver from "semver";
import { ProjectContext } from "../context";
import { Finding } from "../types";

// Affected ranges and first patched versions from GitHub advisory GHSA-9qr9-h5gf-34mp
// ("Next.js is vulnerable to RCE in React flight protocol"), the issue Vercel's block links to
// (vercel.link/CVE-2025-66478). Fetched from the GitHub Advisory Database, Dec 2026.
export const BLOCKED_NEXT_RANGES: { range: string; patched: string }[] = [
  { range: ">=14.3.0-canary.77 <15.0.5", patched: "15.0.5" },
  { range: ">=15.1.0-canary.0 <15.1.9", patched: "15.1.9" },
  { range: ">=15.2.0-canary.0 <15.2.6", patched: "15.2.6" },
  { range: ">=15.3.0-canary.0 <15.3.6", patched: "15.3.6" },
  { range: ">=15.4.0-canary.0 <15.4.8", patched: "15.4.8" },
  { range: ">=15.5.0-canary.0 <15.5.7", patched: "15.5.7" },
  { range: ">=16.0.0-canary.0 <16.0.7", patched: "16.0.7" },
];

export function detectVulnerableNextjsVersion(ctx: ProjectContext): Finding[] {
  // Only an exact version can be judged: with a range and no lockfile, Vercel installs the
  // newest matching version, which is usually patched.
  const version = ctx.exactVersion("next");
  if (!version) return [];
  const hit = BLOCKED_NEXT_RANGES.find((r) => semver.satisfies(version, r.range, { includePrerelease: true }));
  if (!hit) return [];
  const where = ctx.lockedVersion("next") ? ctx.lockfiles[0] ?? "package.json" : "package.json";
  return [{
    patternId: "vulnerable-nextjs-version",
    filePath: where,
    lineNumber: 1,
    severity: "HIGH",
    title: `Next.js ${version} is blocked by Vercel (CVE-2025-66478)`,
    description: `This project installs Next.js ${version}, which is affected by CVE-2025-66478 (remote code execution in the React flight protocol). Vercel refuses to deploy affected versions: the build can finish, but the release is blocked with "Vulnerable version of Next.js detected, please update immediately". Upgrade to ${hit.patched} or later in the same line (npm install next@${semver.major(hit.patched)}.${semver.minor(hit.patched)}) and commit the updated lockfile.`,
  }];
}
