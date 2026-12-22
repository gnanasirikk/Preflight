// lockfile-mismatch: more than one lockfile, a packageManager field that disagrees with the
// lockfile, or a pnpm / Yarn 2+ lockfile that no longer matches package.json. Vercel installs in
// CI mode, where pnpm and Yarn 2+ refuse to update the lockfile, so the install fails.
// (npm and Yarn 1 update an outdated lockfile during `install`, so they are not checked.)
import { createHash } from "crypto";
import { ProjectContext, LOCKFILE_MANAGER } from "../context";
import { Finding } from "../types";

const NON_REGISTRY = /^(workspace|link|file|portal|patch|git|github|http|https|catalog):|^[^@]*\/[^@]*$/;

function stable(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(stable);
  if (x && typeof x === "object") return Object.fromEntries(Object.keys(x).sort().map((k) => [k, stable((x as Record<string, unknown>)[k])]));
  return x == null ? {} : String(x);
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(stable(a)) === JSON.stringify(stable(b));
}

export function detectLockfileMismatch(ctx: ProjectContext): Finding[] {
  const findings: Finding[] = [];
  if (!ctx.pkg) return findings;
  const locks = ctx.lockfiles;

  if (locks.length > 1) {
    findings.push({
      patternId: "lockfile-mismatch",
      filePath: locks[0],
      lineNumber: 1,
      severity: "MEDIUM",
      title: `More than one lockfile (${locks.join(", ")})`,
      description: `The project has ${locks.join(" and ")}. Vercel picks one package manager from the lockfiles, so the install may not use the one you use locally, and the other lockfile can be stale. Keep the lockfile of the package manager you use and delete the others.`,
    });
  }

  const pm = ctx.pkg.packageManager?.split("@")[0];
  if (pm && locks.length > 0 && !locks.some((l) => LOCKFILE_MANAGER[l] === pm)) {
    findings.push({
      patternId: "lockfile-mismatch",
      filePath: "package.json",
      lineNumber: 1,
      severity: "MEDIUM",
      title: `packageManager says ${pm}, but the lockfile is ${locks[0]}`,
      description: `package.json sets "packageManager": "${ctx.pkg.packageManager}", but there is no ${pm} lockfile, only ${locks.join(", ")}. Vercel may install with a different package manager from the one you use. Commit the lockfile for ${pm}, or remove the packageManager field.`,
    });
  }

  const deps = ctx.installedDeps;

  // pnpm: importers["."] (lockfile v6+) or top-level "specifiers" (v5) must match package.json exactly.
  const pn = ctx.pnpmLock;
  if (pn && !ctx.isMonorepo) {
    const imp = pn.importers?.["."];
    const locked: Record<string, string> = {};
    if (imp) {
      for (const sec of ["dependencies", "devDependencies", "optionalDependencies"]) {
        for (const [n, e] of Object.entries<string | { specifier?: string }>(imp[sec] ?? {})) locked[n] = typeof e === "object" && e ? e.specifier ?? "" : e;
      }
    } else if (pn.specifiers) {
      Object.assign(locked, pn.specifiers);
    }
    // An override of a direct dependency is recorded as its specifier ("postcss@<8.5.10": "^8.5.10").
    const overrideValues = (n: string) => Object.entries<string>(pn.overrides ?? {}).filter(([k]) => k === n || k.startsWith(`${n}@`)).map(([, v]) => String(v));
    const missing = Object.keys(deps).filter((n) => !(n in locked));
    const changed = Object.keys(deps).filter((n) => n in locked && locked[n] !== undefined && String(locked[n]) !== deps[n] && !overrideValues(n).includes(String(locked[n])));
    const extra = Object.keys(locked).filter((n) => !(n in deps));
    if (missing.length || changed.length || extra.length) {
      const parts = [
        missing.length ? `missing from the lockfile: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? "…" : ""}` : "",
        changed.length ? `different version range: ${changed.slice(0, 5).join(", ")}${changed.length > 5 ? "…" : ""}` : "",
        extra.length ? `in the lockfile but not package.json: ${extra.slice(0, 5).join(", ")}${extra.length > 5 ? "…" : ""}` : "",
      ].filter(Boolean);
      findings.push({
        patternId: "lockfile-mismatch",
        filePath: "pnpm-lock.yaml",
        lineNumber: 1,
        severity: "HIGH",
        title: "pnpm-lock.yaml is out of date with package.json",
        description: `pnpm-lock.yaml does not match package.json (${parts.join("; ")}). Vercel installs with --frozen-lockfile, so the install fails with ERR_PNPM_OUTDATED_LOCKFILE. Run pnpm install locally and commit the updated pnpm-lock.yaml.`,
      });
    }

    // Settings pnpm records in the lockfile: a change without a fresh install fails with
    // ERR_PNPM_LOCKFILE_CONFIG_MISMATCH.
    const pkgOverrides = ctx.pkg.pnpm?.overrides;
    const lockOverrides = pn.overrides;
    const pnpmfile = [".pnpmfile.cjs", ".pnpmfile.mjs"].find((f) => ctx.has(f));
    const hasPnpmfile = !!pnpmfile;
    const configProblems: string[] = [];
    if ((pkgOverrides || lockOverrides) && !ctx.has("pnpm-workspace.yaml") && !sameJson(pkgOverrides, lockOverrides)) configProblems.push("overrides in package.json differ from the lockfile");
    if (pn.pnpmfileChecksum && !hasPnpmfile) configProblems.push("the lockfile has a pnpmfileChecksum but there is no .pnpmfile.cjs");
    // pnpm stores "sha256-" + base64(sha256(file)); a different value means the file changed after the last install.
    const pnpmfileText = pnpmfile ? ctx.read(pnpmfile) : null;
    if (pn.pnpmfileChecksum && pnpmfileText != null && /^sha256-/.test(String(pn.pnpmfileChecksum))) {
      const actual = "sha256-" + createHash("sha256").update(pnpmfileText.replace(/\r\n/g, "\n")).digest("base64");
      if (actual !== pn.pnpmfileChecksum) configProblems.push(`${pnpmfile} changed after the lockfile was written (its checksum no longer matches pnpmfileChecksum)`);
    }
    // The "sha256-..." checksum format is written by newer pnpm; Vercel installs with the pnpm that
    // packageManager pins, and pnpm 10 or older computes the checksum differently.
    const pinned = ctx.pkg.packageManager?.match(/^pnpm@(\d+)/);
    if (pn.pnpmfileChecksum && /^sha256-/.test(String(pn.pnpmfileChecksum)) && pinned && Number(pinned[1]) <= 10) {
      configProblems.push(`the lockfile's pnpmfileChecksum was written by a newer pnpm than the pnpm@${pinned[1]} that packageManager pins, which computes it differently`);
    }
    if (!pn.pnpmfileChecksum && hasPnpmfile && String(pn.lockfileVersion ?? "").startsWith("9")) configProblems.push(".pnpmfile.cjs exists but the lockfile has no pnpmfileChecksum");
    if (configProblems.length) {
      findings.push({
        patternId: "lockfile-mismatch",
        filePath: "pnpm-lock.yaml",
        lineNumber: 1,
        severity: "HIGH",
        title: "pnpm-lock.yaml settings do not match the project",
        description: `pnpm-lock.yaml was made with different settings (${configProblems.join("; ")}). With a frozen install pnpm stops with ERR_PNPM_LOCKFILE_CONFIG_MISMATCH. Make packageManager match the pnpm version you use locally, run pnpm install, and commit the updated pnpm-lock.yaml.`,
      });
    }
  }

  // Yarn 2+: every "name@npm:range" from package.json needs an entry in yarn.lock.
  const yl = ctx.yarnLock;
  if (yl && ctx.isYarnBerry && !ctx.isMonorepo) {
    const missing = Object.entries(deps)
      .filter(([, range]) => !NON_REGISTRY.test(range))
      .filter(([name]) => !(name in (ctx.pkg?.resolutions ?? {}))) // a resolution replaces the declared range
      .filter(([name, range]) => {
        const spec = range.startsWith("npm:") ? range : `npm:${range}`;
        const key = `${name}@${spec}`;
        return !yl.includes(`"${key}"`) && !yl.includes(`${key}:`) && !yl.includes(`${key},`) && !yl.includes(`, ${key}`);
      })
      .map(([n]) => n);
    if (missing.length) {
      findings.push({
        patternId: "lockfile-mismatch",
        filePath: "yarn.lock",
        lineNumber: 1,
        severity: "HIGH",
        title: "yarn.lock is out of date with package.json",
        description: `yarn.lock has no entry for ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? "…" : ""} at the version range in package.json. Yarn 2+ installs with immutable lockfiles in CI, so the install fails ("The lockfile would have been modified by this install"). Run yarn install locally and commit yarn.lock.`,
      });
    }
  }
  return findings;
}
