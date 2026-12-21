// Which files the app's GitHub scan downloads. It has API access only (one request per file), so it
// fetches every config file the detectors read plus up to MAX_CODE_FILES code files, route files and
// middleware first, and gives analyzeProject the full list of repo paths.
import { LOCKFILES, NEXT_CONFIG_FILES } from "./context";

// bun.lockb is binary, so it is not downloaded.
export const CONFIG_FILES = [
  "package.json", ...LOCKFILES.filter((l) => l !== "bun.lockb"), "tsconfig.json", "jsconfig.json",
  ...NEXT_CONFIG_FILES, "vercel.json", ".npmrc", ".pnpmfile.cjs", ".pnpmfile.mjs", "pnpm-workspace.yaml", "prisma/schema.prisma",
];
export const MAX_CODE_FILES = 80;
const CODE_FILE = /\.(tsx?|jsx?|mjs|cjs)$/;
const NOT_APP_CODE = /(^|\/)(node_modules|\.next|test-fixtures|__tests__|__mocks__|scripts|e2e|cypress|tests?|public|dist|build|out)\/|\.(test|spec|stories)\.[cm]?[jt]sx?$|\.d\.ts$/;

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
