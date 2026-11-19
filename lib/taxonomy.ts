// Known fix for each failure pattern (from TAXONOMY.md). The LLM is grounded on
// this text so its explanations stay accurate and do not invent fixes.
export const TAXONOMY: Record<string, { why: string; fix: string }> = {
  "missing-dynamic-export": {
    why: "Vercel tries to render the route at build time, but headers(), cookies() or searchParams only exist per request.",
    fix: "Add `export const dynamic = 'force-dynamic'` to the file.",
  },
  "top-level-client-init": {
    why: "Top-level code runs at build time, before Vercel injects environment variables, so the client gets undefined credentials.",
    fix: "Create the client inside the request handler, or initialize it lazily on first use.",
  },
  "missing-env-var-declaration": {
    why: "The variable works locally from .env but is undefined in production if it is not set in Vercel.",
    fix: "Add it to .env.example and set it in Vercel under Project Settings > Environment Variables.",
  },
  "prisma-generate-missing-in-build": {
    why: "Vercel does not run prisma generate by itself, so the Prisma Client is missing or stale.",
    fix: "Add `\"postinstall\": \"prisma generate\"` to package.json scripts.",
  },
  "image-domain-not-whitelisted": {
    why: "Next.js blocks external images from domains that are not allowed in next.config.",
    fix: "Add the domain to images.remotePatterns in next.config.",
  },
  "edge-runtime-node-api-violation": {
    why: "The Edge runtime does not support Node-only APIs such as fs.",
    fix: "Remove the edge runtime declaration or use an Edge-compatible alternative.",
  },
  "node-engine-mismatch": {
    why: "The Node version in package.json engines differs from what Vercel supports, which can change install and build behaviour.",
    fix: "Set engines.node to a version Vercel supports and match it locally.",
  },
  "esm-cjs-conflict": {
    why: "With \"type\": \"module\", require() and module.exports throw errors.",
    fix: "Convert the file to import/export, or rename it to .cjs.",
  },
  "oversized-serverless-function": {
    why: "A very large dependency pushes the serverless function over Vercel's size limit.",
    fix: "Move the heavy dependency to a separate service or load it with a dynamic import.",
  },
  "clerk-instance-key-mismatch": {
    why: "The Clerk publishable key and secret key belong to different Clerk instances.",
    fix: "Copy both keys from the same Clerk instance.",
  },
  "hardcoded-localhost-url": {
    why: "localhost is unreachable in production, so every request using it fails.",
    fix: "Use an environment variable such as NEXT_PUBLIC_API_URL.",
  },
  "llm-json-markdown-wrapping": {
    why: "LLMs sometimes wrap JSON in ```json fences, which makes JSON.parse throw.",
    fix: "Strip the markdown fences before calling JSON.parse.",
  },
};
