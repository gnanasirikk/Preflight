// peer-dependency-conflict: with npm, a dependency whose peerDependencies range does not accept
// the project's own version of that peer (usually react, react-dom or next) stops the install with
// "ERESOLVE could not resolve". pnpm and Yarn only warn, so only npm projects are checked.
import * as semver from "semver";
import { ProjectContext } from "../context";
import { AnalyzeOptions, Finding, PackageMeta } from "../types";

const MAX_DEPS = 120;
const CONCURRENCY = 8;
const NON_REGISTRY = /^(workspace|link|file|portal|patch|git|git\+|github|http|https|npm):|\//;

export async function defaultFetchPackageMeta(name: string, version: string): Promise<PackageMeta | null> {
  const encoded = name.startsWith("@") ? `@${encodeURIComponent(name.slice(1))}` : encodeURIComponent(name);
  try {
    const res = await fetch(`https://registry.npmjs.org/${encoded}/${encodeURIComponent(version)}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const j = await res.json();
    return { peerDependencies: j.peerDependencies, peerDependenciesMeta: j.peerDependenciesMeta };
  } catch {
    return null;
  }
}

// npm is the only package manager that fails the install on a peer conflict.
function usesNpm(ctx: ProjectContext): boolean {
  return ctx.installManager === "npm" && !/--(legacy-peer-deps|force)\b/.test(ctx.installCommand ?? "");
}

function npmrcAllowsConflicts(ctx: ProjectContext): boolean {
  const rc = ctx.has(".npmrc") ? ctx.read(".npmrc") ?? "" : "";
  return /^\s*(legacy-peer-deps|force)\s*=\s*true\s*$/m.test(rc);
}

export async function detectPeerDependencyConflict(ctx: ProjectContext, opts: AnalyzeOptions = {}): Promise<Finding[]> {
  if (!ctx.pkg || ctx.isMonorepo || !usesNpm(ctx) || npmrcAllowsConflicts(ctx)) return [];
  const fetchMeta = opts.fetchPackageMeta ?? defaultFetchPackageMeta;
  const direct = ctx.installedDeps;
  const overridden = new Set(Object.keys(ctx.pkg.overrides ?? {}));
  const names = Object.keys(direct)
    .filter((n) => !NON_REGISTRY.test(direct[n]) && !overridden.has(n))
    .slice(0, MAX_DEPS);

  const conflicts: { dep: string; depVersion: string; peer: string; wants: string; has: string }[] = [];
  let next = 0;
  async function worker() {
    while (next < names.length) {
      const name = names[next++];
      const version = ctx.installedVersion(name);
      if (!version) continue;
      const meta = await fetchMeta(name, version);
      for (const [peer, wants] of Object.entries(meta?.peerDependencies ?? {})) {
        if (!(peer in direct) || overridden.has(peer)) continue; // npm installs missing peers itself
        if (!semver.validRange(wants)) continue;
        const locked = ctx.lockedVersion(peer);
        if (locked) {
          if (!semver.satisfies(locked, wants, { includePrerelease: true })) conflicts.push({ dep: name, depVersion: version, peer, wants, has: locked });
        } else {
          // Not locked: npm installs the newest version in the declared range, so it only fails
          // when no version in that range satisfies the peer.
          const declared = direct[peer];
          if (semver.validRange(declared) && !semver.intersects(declared, wants, { includePrerelease: true })) conflicts.push({ dep: name, depVersion: version, peer, wants, has: declared });
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, names.length) }, worker));

  conflicts.sort((a, b) => a.dep.localeCompare(b.dep));
  return conflicts.map((c) => ({
    patternId: "peer-dependency-conflict",
    filePath: "package.json",
    lineNumber: 1,
    severity: "MEDIUM",
    title: `${c.dep} does not support ${c.peer} ${c.has}`,
    description: `${c.dep}@${c.depVersion} declares a peer dependency on ${c.peer} "${c.wants}", but this project uses ${c.peer} ${c.has}. npm stops the install on Vercel with "ERESOLVE could not resolve" (it may work locally if you installed with --legacy-peer-deps). Upgrade ${c.dep} to a version that supports ${c.peer} ${c.has}, or add an "overrides" entry, or commit an .npmrc with legacy-peer-deps=true if you accept the risk.`,
  }));
}
