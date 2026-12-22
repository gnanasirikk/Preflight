// Which files the app's GitHub scan downloads. It has API access only (one request per file), so it
// fetches every config file the detectors read plus up to MAX_CODE_FILES code files, route files and
// middleware first, and gives analyzeProject the full list of repo paths.
import { LOCKFILES, NEXT_CONFIG_FILES } from "./context";

// bun.lockb is binary, so it is not downloaded.
export const CONFIG_FILES = [
  "package.json", ...LOCKFILES.filter((l) => l !== "bun.lockb"), "tsconfig.json", "jsconfig.json",
  ...NEXT_CONFIG_FILES, "vercel.json", ".npmrc", ".pnpmfile.cjs", ".pnpmfile.mjs", "pnpm-workspace.yaml", ".yarnrc.yml", "prisma/schema.prisma",
];
export const MAX_CODE_FILES = 80;
const CODE_FILE = /\.(tsx?|jsx?|mjs|cjs)$/;
const NOT_APP_CODE = /(^|\/)(node_modules|\.next|test-fixtures|__tests__|__mocks__|scripts|e2e|cypress|tests?|public|dist|build|out)\/|(^|\/)supabase\/functions\/|\.(test|spec|stories)\.[cm]?[jt]sx?$|\.d\.ts$/;

function codeFilePriority(p: string): number {
  if (/^(src\/)?(middleware|proxy|instrumentation)\.[jt]s$/.test(p)) return 0;
  if (/(^|\/)(src\/)?app\/(.*\/)?(page|layout|route|loading|default|template|not-found)\.[jt]sx?$/.test(p)) return 1;
  if (/(^|\/)(src\/)?pages\//.test(p)) return 1;
  if (/(^|\/)(src\/)?(lib|utils|server|services|config|env)[/.]/.test(p) || /(^|\/)env\.[jt]s$/.test(p)) return 2;
  if (/(^|\/)(src\/)?(app|components)\//.test(p)) return 3;
  return 4;
}

export function isAppCodePath(p: string): boolean {
  return CODE_FILE.test(p) && !NOT_APP_CODE.test(p);
}

// paths: every file path in the repo. Returns the config and code files to download.
export function selectFilesToDownload(paths: string[]): { config: string[]; code: string[]; totalCode: number } {
  const set = new Set(paths);
  const config = CONFIG_FILES.filter((f) => set.has(f));
  const allCode = paths.filter((p) => isAppCodePath(p) && !config.includes(p));
  const code = [...allCode]
    .sort((a, b) => codeFilePriority(a) - codeFilePriority(b) || a.localeCompare(b))
    .slice(0, MAX_CODE_FILES);
  return { config, code, totalCode: allCode.length };
}

// The folder that holds the Next.js app: the repo root, or a sub-folder such as "frontend" when the
// repo keeps several projects side by side (Vercel builds it with Root Directory set to that folder).
// Checks package.json files from the shallowest down and returns the first that depends on next;
// "" (the root) when none does. readText fetches a file's contents by repo path.
export async function findAppRoot(paths: string[], readText: (p: string) => Promise<string>, maxChecks = 10): Promise<string> {
  const candidates = paths
    .filter((p) => (p === "package.json" || p.endsWith("/package.json")) && !/(^|\/)node_modules\//.test(p) && p.split("/").length <= 4)
    .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))
    .slice(0, maxChecks);
  for (const p of candidates) {
    try {
      const pkg = JSON.parse(await readText(p));
      if ({ ...pkg.dependencies, ...pkg.devDependencies }.next) return p === "package.json" ? "" : p.slice(0, -"/package.json".length);
    } catch {
      // unreadable package.json: try the next one
    }
  }
  return "";
}
