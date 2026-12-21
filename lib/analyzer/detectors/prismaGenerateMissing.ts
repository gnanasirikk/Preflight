// prisma-generate-missing-in-build: the project uses Prisma, but nothing runs `prisma generate`
// during install or build. Vercel caches node_modules, so the generated client is missing or stale.
import { ProjectContext } from "../context";
import { Finding } from "../types";

const SCRIPTS = ["postinstall", "prebuild", "build", "vercel-build"];

export function detectPrismaGenerateMissing(ctx: ProjectContext): Finding[] {
  const pkg = ctx.pkg;
  if (!pkg) return [];
  const deps = ctx.declaredDeps;
  if (!("@prisma/client" in deps) && !("prisma" in deps)) return [];

  const scripts = pkg.scripts ?? {};
  const runs = (s: string | undefined) => !!s && /prisma\s+generate|prisma\s+migrate\s+dev/.test(s);
  if (SCRIPTS.some((k) => runs(scripts[k]))) return [];
  // A build script can call another script that generates ("build": "npm run db:generate && next build").
  const called = [...(scripts.build ?? "").matchAll(/(?:npm run|pnpm(?: run)?|yarn(?: run)?|bun run)\s+([\w:.-]+)/g)].map((m) => m[1]);
  if (called.some((k) => runs(scripts[k]))) return [];
  const vercelJson = ctx.readJson<{ buildCommand?: string; installCommand?: string }>("vercel.json");
  if (runs(vercelJson?.buildCommand) || runs(vercelJson?.installCommand)) return [];

  // Prisma 6 and older (prisma-client-js) generate the client when @prisma/client is installed, so the
  // first build works and the risk is a stale client once Vercel reuses its cached node_modules.
  // Prisma 7, and the newer "prisma-client" generator, never generate on install: the build fails.
  const version = ctx.installedVersion("prisma") ?? ctx.installedVersion("@prisma/client");
  const major = version ? Number(version.split(".")[0]) : null;
  const schema = ctx.read(typeof pkg.prisma?.schema === "string" ? pkg.prisma.schema : "prisma/schema.prisma") ?? "";
  const newGenerator = /provider\s*=\s*"prisma-client"/.test(schema);
  const failsBuild = newGenerator || (major != null && major >= 7);

  return [{
    patternId: "prisma-generate-missing-in-build",
    filePath: "package.json",
    lineNumber: 1,
    severity: failsBuild ? "HIGH" : "MEDIUM",
    title: "Prisma client is not generated during the build",
    description: failsBuild
      ? `This project uses ${newGenerator ? 'the "prisma-client" generator' : `Prisma ${major}`}, which does not generate the client when packages are installed, and no install or build script runs "prisma generate". The build fails because the generated client does not exist (for example "Cannot find module '.prisma/client'" or an import of the generated folder that cannot be resolved). Add "postinstall": "prisma generate" to package.json scripts, or use "prisma generate && next build" as the build script.`
      : `This project uses Prisma, but no install or build script runs "prisma generate". The first deploy works because @prisma/client generates the client when it is installed, but Vercel caches node_modules between builds, so after a schema change the client is out of date and the build or first request fails ("Prisma has detected that this project was built on Vercel, which caches dependencies..."). Add "postinstall": "prisma generate" to package.json scripts, or use "prisma generate && next build" as the build script.`,
  }];
}
