// Runs every detector in TAXONOMY.md (v2) against one project folder. The app's scan route, the
// dataset script and the tests all call this, so they always run the same checks.
import { ProjectContext } from "./context";
import { AnalyzeOptions, Finding, PatternId } from "./types";
import { detectBuildTimeEnvCrash } from "./detectors/buildTimeEnvCrash";
import { detectImportNotInPackageJson } from "./detectors/importNotInPackageJson";
import { detectImportPathCaseMismatch } from "./detectors/importPathCaseMismatch";
import { detectBrowserApiDuringRender } from "./detectors/browserApiDuringRender";
import { detectLockfileMismatch } from "./detectors/lockfileMismatch";
import { detectBuildTimeFetch } from "./detectors/buildTimeFetch";
import { detectPeerDependencyConflict } from "./detectors/peerDependencyConflict";
import { detectNodeEngineMismatch } from "./detectors/nodeEngineMismatch";
import { detectPrismaGenerateMissing } from "./detectors/prismaGenerateMissing";
import { detectSyncDynamicApis } from "./detectors/syncDynamicApis";
import { detectUseSearchParamsWithoutSuspense } from "./detectors/useSearchParamsWithoutSuspense";
import { detectVercelCronHobbyLimit } from "./detectors/vercelCronHobbyLimit";
import { detectVulnerableNextjsVersion } from "./detectors/vulnerableNextjsVersion";
import { detectImageDomainNotWhitelisted } from "./detectors/imageDomainNotWhitelisted";
import { detectEdgeRuntimeNodeApi } from "./detectors/edgeRuntimeNodeApi";
import { detectDynamicApiInStaticRoute } from "./detectors/dynamicApiInStaticRoute";

export * from "./types";
export { ProjectContext } from "./context";

type Detector = (ctx: ProjectContext, opts: AnalyzeOptions) => Finding[] | Promise<Finding[]>;

export const DETECTORS: Record<PatternId, Detector> = {
  "build-time-env-crash": detectBuildTimeEnvCrash,
  "import-not-in-package-json": detectImportNotInPackageJson,
  "import-path-case-mismatch": detectImportPathCaseMismatch,
  "browser-api-during-render": detectBrowserApiDuringRender,
  "lockfile-mismatch": detectLockfileMismatch,
  "build-time-fetch": detectBuildTimeFetch,
  "peer-dependency-conflict": detectPeerDependencyConflict,
  "node-engine-mismatch": detectNodeEngineMismatch,
  "prisma-generate-missing-in-build": detectPrismaGenerateMissing,
  "sync-dynamic-apis": detectSyncDynamicApis,
  "use-search-params-without-suspense": detectUseSearchParamsWithoutSuspense,
  "vercel-cron-hobby-limit": detectVercelCronHobbyLimit,
  "vulnerable-nextjs-version": detectVulnerableNextjsVersion,
  "image-domain-not-whitelisted": detectImageDomainNotWhitelisted,
  "edge-runtime-node-api-violation": detectEdgeRuntimeNodeApi,
  "dynamic-api-in-static-route": detectDynamicApiInStaticRoute,
};

export interface AnalyzeResult {
  findings: Finding[];
  filesScanned: number;
  // Detectors that crashed; the others still ran.
  errors: { patternId: PatternId; message: string }[];
}

// root:     folder holding the project's files
// allPaths: every path in the repo, when only some files were downloaded into root (the app's
//           GitHub scan); omit it when root is a full clone
export async function analyzeProject(root: string, opts: AnalyzeOptions & { allPaths?: string[] } = {}): Promise<AnalyzeResult> {
  const ctx = new ProjectContext(root, opts.allPaths);
  const ids = (opts.only ?? (Object.keys(DETECTORS) as PatternId[]));
  const findings: Finding[] = [];
  const errors: AnalyzeResult["errors"] = [];
  for (const id of ids) {
    try {
      findings.push(...(await DETECTORS[id](ctx, opts)));
    } catch (err) {
      errors.push({ patternId: id, message: err instanceof Error ? err.message : String(err) });
    }
  }
  return { findings, filesScanned: ctx.codeFiles.length, errors };
}
