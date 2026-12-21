// Shared types for the detectors. The pattern ids and their order follow TAXONOMY.md (v2).

export type Severity = "LOW" | "MEDIUM" | "HIGH";

export const PATTERN_IDS = [
  "build-time-env-crash",
  "import-not-in-package-json",
  "import-path-case-mismatch",
  "browser-api-during-render",
  "lockfile-mismatch",
  "build-time-fetch",
  "peer-dependency-conflict",
  "node-engine-mismatch",
  "prisma-generate-missing-in-build",
  "sync-dynamic-apis",
  "use-search-params-without-suspense",
  "vercel-cron-hobby-limit",
  "vulnerable-nextjs-version",
  "image-domain-not-whitelisted",
  "edge-runtime-node-api-violation",
  "dynamic-api-in-static-route",
] as const;

export type PatternId = (typeof PATTERN_IDS)[number];

export interface Finding {
  patternId: PatternId;
  filePath: string; // repo-relative, forward slashes
  lineNumber: number;
  severity: Severity;
  title: string;
  description: string;
}

// The parts of a package's registry entry the peer-dependency check needs.
export interface PackageMeta {
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

export interface AnalyzeOptions {
  // Run only these detectors (all when omitted).
  only?: PatternId[];
  // Looks up a package version's registry entry. Defaults to the public npm registry;
  // tests pass a stub so they never touch the network. Return null when unknown.
  fetchPackageMeta?: (name: string, version: string) => Promise<PackageMeta | null>;
}
