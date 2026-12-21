// edge-runtime-node-api-violation: a route or middleware running on the Edge runtime imports a
// Node.js-only module or a package that needs one. The build fails, or the function crashes when it runs.
import { ProjectContext, isNodeBuiltin, packageNameOf } from "../context";
import { exportedConst, importSpecifiers } from "../ast";
import { Finding } from "../types";

// Node built-ins the Edge runtime provides (with or without the node: prefix).
const EDGE_SUPPORTED_BUILTINS = new Set(["buffer", "events", "util", "assert", "async_hooks", "string_decoder"]);
// Packages that need Node.js APIs and are commonly imported into middleware by mistake.
const NODE_ONLY_PACKAGES = new Set(["bcrypt", "jsonwebtoken", "mongoose", "mongodb", "pg", "mysql2", "nodemailer", "sharp", "firebase-admin", "@prisma/client", "ioredis", "redis"]);

function isEdgeFile(ctx: ProjectContext, rel: string, text: string): boolean {
  const sf = ctx.sourceFile(rel);
  const runtime = sf ? exportedConst(sf, "runtime") : null;
  if (runtime === "edge" || runtime === "experimental-edge") return true;
  // middleware runs on the Edge runtime unless its config says nodejs (proxy.ts in Next 16 runs on Node.js)
  if (/^(src\/)?middleware\.[jt]s$/.test(rel)) return !/runtime\s*:\s*['"]nodejs['"]/.test(text);
  return false;
}

export function detectEdgeRuntimeNodeApi(ctx: ProjectContext): Finding[] {
  const findings: Finding[] = [];
  for (const rel of ctx.codeFiles) {
    const text = ctx.read(rel) ?? "";
    if (!/edge|middleware/.test(text + rel) || !isEdgeFile(ctx, rel, text)) continue;
    const sf = ctx.sourceFile(rel);
    if (!sf) continue;
    const bad: { mod: string; line: number }[] = [];
    for (const { spec, line } of importSpecifiers(sf)) {
      const bare = spec.replace(/^node:/, "");
      if (isNodeBuiltin(spec) && !EDGE_SUPPORTED_BUILTINS.has(bare.split("/")[0])) bad.push({ mod: spec, line });
      else if (!isNodeBuiltin(spec) && NODE_ONLY_PACKAGES.has(packageNameOf(spec)) && !spec.endsWith("/edge")) bad.push({ mod: spec, line });
    }
    if (bad.length === 0) continue;
    const mods = [...new Set(bad.map((b) => `"${b.mod}"`))].join(", ");
    const isMiddleware = /middleware\.[jt]s$/.test(rel);
    findings.push({
      patternId: "edge-runtime-node-api-violation",
      filePath: rel,
      lineNumber: bad[0].line,
      severity: "LOW",
      title: `${isMiddleware ? "Middleware" : "Edge route"} imports Node.js-only ${mods}`,
      description: `${rel} runs on the Edge runtime${isMiddleware ? " (the default for middleware)" : ' (export const runtime = "edge")'}, which supports only part of Node.js, but it imports ${mods}. The build fails, or the function crashes with "The edge runtime does not support Node.js '...' module". ${isMiddleware ? 'Move the Node.js work out of middleware (into a route handler), or run middleware on Node.js (export const config = { runtime: "nodejs" } on Next.js 15.5+).' : "Remove the edge runtime setting so the route uses Node.js, or switch to an Edge-compatible API (for example Web Crypto instead of crypto)."}`,
    });
  }
  return findings;
}
