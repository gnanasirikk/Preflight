// node-engine-mismatch: engines.node excludes every Node.js version Vercel supports (the build
// cannot start), or has no upper bound (a new Node major can change the build without a code change).
import * as semver from "semver";
import { ProjectContext } from "../context";
import { Finding } from "../types";

// Node.js majors Vercel offers for builds. Source: vercel.com/docs/functions/runtimes/node-js/node-js-versions
// (checked Dec 2026: 26.x default, 24.x, 22.x; 20.x deprecated on 1 Oct 2026). Update this list when Vercel changes it.
export const VERCEL_NODE_MAJORS = [22, 24, 26];

export function detectNodeEngineMismatch(ctx: ProjectContext): Finding[] {
  const range = ctx.pkg?.engines?.node;
  if (typeof range !== "string" || range.trim() === "") return [];
  const supported = VERCEL_NODE_MAJORS.map((m) => `${m}.x`).join(", ");

  if (!semver.validRange(range)) {
    return [{
      patternId: "node-engine-mismatch",
      filePath: "package.json",
      lineNumber: 1,
      severity: "HIGH", // Vercel refuses to build: confirmed on a real deploy (Pageturn, Dec 2026)
      title: `engines.node "${range}" is not a valid version range`,
      description: `package.json sets engines.node to "${range}", which is not a valid semver range, so Vercel cannot pick a Node.js version from it. Use a major version Vercel supports, for example "${VERCEL_NODE_MAJORS[VERCEL_NODE_MAJORS.length - 1]}.x".`,
    }];
  }

  if (!VERCEL_NODE_MAJORS.some((m) => semver.intersects(range, `${m}.x`))) {
    return [{
      patternId: "node-engine-mismatch",
      filePath: "package.json",
      lineNumber: 1,
      severity: "HIGH", // Vercel refuses to build: confirmed on a real deploy (Pageturn, Dec 2026)
      title: `engines.node "${range}" matches no Node.js version Vercel supports`,
      description: `package.json sets engines.node to "${range}", but Vercel only builds with Node.js ${supported}. The deployment fails before the build starts. Set engines.node to a supported major, for example "${VERCEL_NODE_MAJORS[VERCEL_NODE_MAJORS.length - 1]}.x", and use the same version locally.`,
    }];
  }

  if (semver.satisfies("999.0.0", range)) {
    return [{
      patternId: "node-engine-mismatch",
      filePath: "package.json",
      lineNumber: 1,
      severity: "LOW",
      title: `engines.node "${range}" has no upper bound`,
      description: `package.json sets engines.node to "${range}". Vercel builds with the newest supported Node.js major that matches, so when Vercel adds a new major your build changes without any change to your code (native dependencies are the usual casualty). Pin a major, for example "${VERCEL_NODE_MAJORS[VERCEL_NODE_MAJORS.length - 1]}.x".`,
    }];
  }
  return [];
}
