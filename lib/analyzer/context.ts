// What every detector needs to know about the project being scanned: its files, package.json,
// lockfile, next.config and parsed source. Detectors read the project only through this class,
// so the app (files fetched from GitHub) and the dataset script (a full clone) run identical code.
import * as fs from "fs";
import * as path from "path";
import { builtinModules } from "module";
import { Project, SourceFile, ts } from "ts-morph";
import * as semver from "semver";
import yaml from "js-yaml";

export interface PackageJson {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  engines?: { node?: unknown };
  packageManager?: string;
  workspaces?: unknown;
  overrides?: Record<string, unknown>;
  resolutions?: Record<string, unknown>;
  pnpm?: { overrides?: Record<string, unknown> };
  prisma?: { schema?: string };
}

// Parsed lockfile contents. Their shape differs by package manager and version, so the detectors
// read them defensively instead of through exact types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type LockData = Record<string, any>;

export const LOCKFILES = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb"] as const;
export type LockfileName = (typeof LOCKFILES)[number];
export const LOCKFILE_MANAGER: Record<LockfileName, string> = {
  "package-lock.json": "npm",
  "pnpm-lock.yaml": "pnpm",
  "yarn.lock": "yarn",
  "bun.lock": "bun",
  "bun.lockb": "bun",
};

export const NEXT_CONFIG_FILES = ["next.config.js", "next.config.mjs", "next.config.ts", "next.config.cjs", "next.config.mts"];

const SKIP_DIRS = new Set(["node_modules", ".git", ".next", ".vercel", "out", "dist", "build", "coverage", ".turbo", ".cache"]);
const CODE_FILE = /\.(tsx?|jsx?|mjs|cjs|mts|cts)$/;
// Files that are part of the repo but not of the deployed app: tests, scripts, tooling config.
const NOT_APP_CODE = [
  /(^|\/)(test-fixtures|__tests__|__mocks__|scripts|e2e|cypress|playwright|tests?|\.storybook|public)\//,
  /\.(test|spec|stories)\.[cm]?[jt]sx?$/,
  /\.d\.[cm]?ts$/,
  /(^|\/)(eslint|prettier|jest|vitest|playwright|cypress|commitlint|lint-staged|stylelint|vite|webpack|rollup|babel)\.config\.[cm]?[jt]s$/,
  /(^|\/)\.eslintrc/,
  /(^|\/)supabase\/functions\//, // Supabase Edge Functions run on Deno, not in the Next.js build
  /(^|\/)(sw|service-worker)\.[cm]?[jt]s$/,
  /\.worker\.[cm]?[jt]s$/,
];
const MAX_FILE_BYTES = 400_000; // larger files are generated or vendored
const RESOLVE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".json"];
const BUILTINS = new Set(builtinModules.flatMap((m) => [m, m.split("/")[0]]));

export function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}

export function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name));
      } else if (e.isFile()) {
        out.push(toPosix(path.relative(root, path.join(dir, e.name))));
      }
    }
  };
  walk(root);
  return out.sort();
}

export function isNodeBuiltin(spec: string): boolean {
  return spec.startsWith("node:") || BUILTINS.has(spec) || BUILTINS.has(spec.split("/")[0]);
}

// "@scope/pkg/sub" -> "@scope/pkg", "pkg/sub" -> "pkg"
export function packageNameOf(spec: string): string {
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

// Strips pnpm's peer suffix: "15.3.2(react@19.0.0)" -> "15.3.2"
function cleanVersion(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/\(.*$/, "").replace(/^npm:.*@/, "").trim();
  return semver.valid(s) ? s : null;
}

export interface Alias {
  key: string; // "@/*" or "@lib"
  prefix: string; // "@/" (for "*" keys) or the exact key
  wildcard: boolean;
  targets: string[]; // repo-relative, without the trailing "*"
}

export class ProjectContext {
  readonly root: string;
  // Every path in the repo (from the GitHub tree, or a walk of a clone).
  readonly files: string[];
  readonly fileSet: Set<string>;
  private readonly lowerToPath = new Map<string, string>();
  private readonly text = new Map<string, string | null>();
  private readonly parsed = new Map<string, SourceFile | null>();
  private readonly tsProject = new Project({
    useInMemoryFileSystem: true,
    skipAddingFilesFromTsConfig: true,
    compilerOptions: { allowJs: true, jsx: ts.JsxEmit.Preserve },
  });
  readonly pkg: PackageJson | null;

  // allPaths: every path in the repo when only some files are on disk (the app's GitHub scan).
  constructor(root: string, allPaths?: string[]) {
    this.root = root;
    this.files = allPaths ? [...allPaths].sort() : listFiles(root);
    this.fileSet = new Set(this.files);
    for (const f of this.files) if (!this.lowerToPath.has(f.toLowerCase())) this.lowerToPath.set(f.toLowerCase(), f);
    this.pkg = this.readJson<PackageJson>("package.json");
  }

  has(rel: string): boolean {
    return this.fileSet.has(rel);
  }

  // The real path for a case-insensitive match, e.g. "components/button.tsx" -> "components/Button.tsx".
  findIgnoringCase(rel: string): string | undefined {
    return this.lowerToPath.get(rel.toLowerCase());
  }

  read(rel: string): string | null {
    if (this.text.has(rel)) return this.text.get(rel)!;
    let content: string | null = null;
    try {
      const abs = path.join(this.root, rel);
      if (fs.statSync(abs).size <= MAX_FILE_BYTES * 25) content = fs.readFileSync(abs, "utf-8"); // lockfiles can be large
    } catch {
      content = null;
    }
    this.text.set(rel, content);
    return content;
  }

  readJson<T>(rel: string): T | null {
    const t = this.read(rel);
    if (t == null) return null;
    try {
      return JSON.parse(t) as T;
    } catch {
      // tsconfig / jsconfig / bun.lock allow comments and trailing commas
      const r = ts.parseConfigFileTextToJson(rel, t);
      return r.error ? null : (r.config as T);
    }
  }

  // Folders below the root with their own package.json: separate projects (examples, a CLI, an
  // MCP server...) that Vercel does not build with the app.
  get nestedPackageDirs(): string[] {
    return this.files.filter((f) => f.endsWith("/package.json")).map((f) => f.slice(0, -"/package.json".length));
  }

  private _codeFiles?: string[];
  // App source files that are on disk: code that is part of the deployed app.
  get codeFiles(): string[] {
    if (this._codeFiles) return this._codeFiles;
    const nested = this.nestedPackageDirs.map((d) => d + "/");
    return (this._codeFiles = this.files.filter(
      (f) => CODE_FILE.test(f) && !NOT_APP_CODE.some((re) => re.test(f)) && !nested.some((d) => f.startsWith(d)) &&
        this.read(f) != null && this.read(f)!.length <= MAX_FILE_BYTES
    ));
  }

  sourceFile(rel: string): SourceFile | null {
    if (this.parsed.has(rel)) return this.parsed.get(rel)!;
    const content = this.read(rel);
    let sf: SourceFile | null = null;
    if (content != null && content.length <= MAX_FILE_BYTES) {
      try {
        // .js files may contain JSX; parse them as .jsx so JSX is always understood
        const name = rel.replace(/\.(m|c)?js$/, ".jsx");
        sf = this.tsProject.createSourceFile(name, content, { overwrite: true });
      } catch {
        sf = null;
      }
    }
    this.parsed.set(rel, sf);
    return sf;
  }

  // ----- package.json -----

  get declaredDeps(): Record<string, string> {
    const p = this.pkg ?? {};
    return { ...p.peerDependencies, ...p.optionalDependencies, ...p.devDependencies, ...p.dependencies };
  }

  // dependencies + devDependencies + optionalDependencies: what an install puts in the lockfile
  get installedDeps(): Record<string, string> {
    const p = this.pkg ?? {};
    return { ...p.optionalDependencies, ...p.devDependencies, ...p.dependencies };
  }

  // Workspaces with at least one package. A pnpm-workspace.yaml with `packages: []` (or none) only
  // holds pnpm settings, so that project is still a single package.
  get isMonorepo(): boolean {
    const ws = this.pkg?.workspaces as unknown;
    const list = Array.isArray(ws) ? ws : (ws as { packages?: unknown[] } | undefined)?.packages;
    if (Array.isArray(list) && list.length > 0) return true;
    if (this.has("pnpm-workspace.yaml")) {
      try {
        const y = yaml.load(this.read("pnpm-workspace.yaml") ?? "") as { packages?: unknown[] } | null;
        if (Array.isArray(y?.packages) && y!.packages.length > 0) return true;
      } catch {
        return true;
      }
    }
    return this.has("lerna.json");
  }

  // The install command from vercel.json, if the project sets one.
  get installCommand(): string | null {
    const v = this.readJson<{ installCommand?: string }>("vercel.json");
    return typeof v?.installCommand === "string" ? v.installCommand : null;
  }

  // The package manager Vercel installs with: vercel.json's installCommand, else the lockfile, else packageManager.
  get installManager(): "npm" | "pnpm" | "yarn" | "bun" | null {
    const cmd = this.installCommand?.match(/^\s*(?:npx\s+)?(npm|pnpm|yarn|bun)\b/);
    if (cmd) return cmd[1] as "npm" | "pnpm" | "yarn" | "bun";
    if (this.installCommand) return null;
    const locks = this.lockfiles;
    if (locks.length === 1) return LOCKFILE_MANAGER[locks[0]] as "npm" | "pnpm" | "yarn" | "bun";
    const pm = this.pkg?.packageManager?.split("@")[0];
    if (pm === "npm" || pm === "pnpm" || pm === "yarn" || pm === "bun") return pm;
    return locks.length === 0 ? "npm" : null;
  }

  get lockfiles(): LockfileName[] {
    return LOCKFILES.filter((l) => this.has(l));
  }

  private _packageLock?: LockData | null;
  get packageLock(): LockData | null {
    if (this._packageLock === undefined) this._packageLock = this.has("package-lock.json") ? this.readJson("package-lock.json") : null;
    return this._packageLock;
  }

  private _pnpmLock?: LockData | null;
  get pnpmLock(): LockData | null {
    if (this._pnpmLock === undefined) {
      this._pnpmLock = null;
      const t = this.has("pnpm-lock.yaml") ? this.read("pnpm-lock.yaml") : null;
      if (t) {
        try {
          this._pnpmLock = (yaml.load(t) as LockData) ?? null;
        } catch {
          this._pnpmLock = null;
        }
      }
    }
    return this._pnpmLock;
  }

  get yarnLock(): string | null {
    return this.has("yarn.lock") ? this.read("yarn.lock") : null;
  }

  // Yarn 2+ ("berry") lockfiles start with a __metadata block.
  get isYarnBerry(): boolean {
    return /^__metadata:/m.test(this.yarnLock ?? "");
  }

  // The version an install would use: from the lockfile when there is one, otherwise the
  // lowest version package.json allows. null when it can't be told.
  installedVersion(name: string): string | null {
    return this.lockedVersion(name) ?? this.versionFromRange(name);
  }

  // Exact version: from a lockfile, or an exact pin in package.json ("15.3.4").
  exactVersion(name: string): string | null {
    const range = this.declaredDeps[name];
    return this.lockedVersion(name) ?? (range && semver.valid(range) ? range : null);
  }

  private versionFromRange(name: string): string | null {
    const range = this.declaredDeps[name];
    if (!range) return null;
    if (semver.valid(range)) return range;
    try {
      return semver.validRange(range) ? semver.minVersion(range)?.version ?? null : null;
    } catch {
      return null;
    }
  }

  lockedVersion(name: string): string | null {
    const pl = this.packageLock;
    if (pl) {
      const v = cleanVersion(pl.packages?.[`node_modules/${name}`]?.version ?? pl.dependencies?.[name]?.version);
      if (v) return v;
    }
    const pn = this.pnpmLock;
    if (pn) {
      const imp = pn.importers?.["."] ?? pn;
      for (const sec of ["dependencies", "devDependencies", "optionalDependencies"]) {
        const e = imp?.[sec]?.[name];
        const v = cleanVersion(typeof e === "object" && e ? e.version : e);
        if (v) return v;
      }
    }
    const yl = this.yarnLock;
    if (yl) {
      const esc = name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
      const re = new RegExp(`^"?${esc}@[^\\n]*:\\n(?:[ \\t]+[^\\n]*\\n)*?[ \\t]+version:? "?([^"\\n]+)"?`, "m");
      const v = cleanVersion(yl.match(re)?.[1]);
      if (v) return v;
    }
    return null;
  }

  // Whether a package is present in node_modules after a normal install, even if it is not
  // listed in package.json (npm and Yarn 1 hoist dependencies of dependencies to the top).
  isHoisted(name: string): boolean {
    if (this.packageLock?.packages?.[`node_modules/${name}`] || this.packageLock?.dependencies?.[name]) return true;
    const yl = this.yarnLock;
    // Yarn 1 always hoists; Yarn 2+ only with `nodeLinker: node-modules` (Plug'n'Play is strict).
    const hoistingYarn = !this.isYarnBerry || /^\s*nodeLinker:\s*["']?node-modules/m.test(this.read(".yarnrc.yml") ?? "");
    if (yl && hoistingYarn) {
      const esc = name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
      if (new RegExp(`^"?${esc}@`, "m").test(yl)) return true;
    }
    return false;
  }

  get nextVersion(): string | null {
    return this.installedVersion("next");
  }

  get nextMajor(): number | null {
    const v = this.nextVersion;
    return v ? semver.major(v) : null;
  }

  // ----- config files -----

  get nextConfigPath(): string | null {
    return NEXT_CONFIG_FILES.find((f) => this.has(f)) ?? null;
  }

  get nextConfigText(): string {
    const p = this.nextConfigPath;
    return p ? this.read(p) ?? "" : "";
  }

  private _aliases?: Alias[];
  // Import path aliases from tsconfig.json / jsconfig.json "paths" (e.g. "@/*" -> "src/*").
  get aliases(): Alias[] {
    if (this._aliases) return this._aliases;
    const out: Alias[] = [];
    for (const cfgName of ["tsconfig.json", "jsconfig.json"]) {
      if (!this.has(cfgName)) continue;
      const cfg = this.readJson<{ compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> } }>(cfgName);
      const base = cfg?.compilerOptions?.baseUrl ?? ".";
      for (const [key, targets] of Object.entries(cfg?.compilerOptions?.paths ?? {})) {
        const wildcard = key.endsWith("*");
        out.push({
          key,
          wildcard,
          prefix: wildcard ? key.slice(0, -1) : key,
          targets: (targets ?? []).map((t) => path.posix.normalize(path.posix.join(base, wildcard ? t.replace(/\*$/, "") : t))).map((t) => (t === "." ? "" : t.replace(/^\.\//, ""))),
        });
      }
    }
    this._aliases = out;
    return out;
  }

  matchAlias(spec: string): Alias | undefined {
    return this.aliases.find((a) => (a.wildcard ? spec.startsWith(a.prefix) : spec === a.key));
  }

  // Classifies an import specifier written in `fromRel`.
  //   local:   the repo paths it could refer to, most likely first
  //   package: an npm package (name without subpath)
  //   other:   built-ins, URLs, subpath imports (#...) and similar
  resolveSpecifier(fromRel: string, spec: string): { kind: "local"; candidates: string[] } | { kind: "package"; name: string } | { kind: "other" } {
    if (isNodeBuiltin(spec) || /^(bun|virtual|data|https?|cloudflare):/.test(spec) || spec.startsWith("#")) return { kind: "other" };
    let bases: string[] | null = null;
    if (spec.startsWith("./") || spec.startsWith("../") || spec === "." || spec === "..") {
      bases = [path.posix.join(path.posix.dirname(fromRel), spec)];
    } else if (spec.startsWith("/")) {
      return { kind: "other" };
    } else {
      const alias = this.matchAlias(spec);
      if (alias) {
        const rest = alias.wildcard ? spec.slice(alias.prefix.length) : "";
        bases = alias.targets.map((t) => (alias.wildcard ? path.posix.join(t, rest) : t));
      } else if (this.aliases.length === 0 && (spec.startsWith("@/") || spec.startsWith("~/"))) {
        // no paths config found: assume the common defaults
        bases = [spec.slice(2), `src/${spec.slice(2)}`];
      }
    }
    if (!bases) return { kind: "package", name: packageNameOf(spec) };
    const candidates: string[] = [];
    for (const b of bases.map((x) => path.posix.normalize(x)).filter((x) => !x.startsWith(".."))) {
      candidates.push(b, ...RESOLVE_EXTENSIONS.map((e) => b + e), ...RESOLVE_EXTENSIONS.map((e) => `${b}/index${e}`));
    }
    return { kind: "local", candidates };
  }

  // The repo file a local import refers to (exact casing), if any.
  resolveLocal(fromRel: string, spec: string): string | null {
    const r = this.resolveSpecifier(fromRel, spec);
    if (r.kind !== "local") return null;
    return r.candidates.find((c) => this.has(c)) ?? null;
  }
}

// ----- route helpers -----

// App Router file kinds, e.g. "src/app/blog/[slug]/page.tsx" -> "page"
export function appFileKind(rel: string): string | null {
  const m = rel.match(/(?:^|\/)(?:src\/)?app\/(?:.*\/)?([^/]+)\.(tsx?|jsx?|mjs)$/);
  if (!m || !/(^|\/)(src\/)?app\//.test(rel)) return null;
  return m[1];
}

export function isAppRouterFile(rel: string): boolean {
  return /(^|\/)(src\/)?app\//.test(rel);
}

export function isPagesRouterFile(rel: string): boolean {
  return /(^|\/)(src\/)?pages\//.test(rel) && !/(^|\/)(src\/)?pages\/api\//.test(rel);
}
