# Deployment Failure Taxonomy

This document catalogs known failure patterns that cause Next.js applications 
to fail (or behave incorrectly) when deployed on Vercel. Each pattern includes 
its trigger condition, why it causes a failure, the fix, and a severity rating.

---

## 1. missing-dynamic-export
**Trigger:** A route handler or server component calls `headers()`, `cookies()`, 
or reads `searchParams` without declaring `export const dynamic = 'force-dynamic'`.
**Why it fails:** Vercel attempts to statically render the route at build time, 
but these APIs require per-request data that only exists at runtime, causing a 
build error or incorrect cached output.
**Fix:** Add `export const dynamic = 'force-dynamic'` to the file.
**Severity:** High

---

## 2. top-level-client-init
**Trigger:** An SDK client (e.g. `new Anthropic()`, `new OpenAI()`, database 
client) is instantiated at the top level of a module, outside any function.
**Why it fails:** Top-level code runs at build time, before environment 
variables are injected by Vercel — so the client initializes with `undefined` 
credentials, causing runtime auth failures that don't show up until a real 
request is made.
**Fix:** Move client instantiation inside the request handler function, or lazily 
initialize it on first use.
**Severity:** High

---

## 3. missing-env-var-declaration
**Trigger:** Code references `process.env.SOME_VAR`, but `SOME_VAR` has no 
corresponding entry in `.env.example` and no matching value set in the Vercel 
project's environment variables dashboard.
**Why it fails:** The variable resolves to `undefined` in production even 
though it worked locally (where a real `.env` file was present), causing silent 
failures or crashes.
**Fix:** Add the variable to `.env.example` for documentation, and ensure it's 
set in the Vercel dashboard under Project Settings → Environment Variables.
**Severity:** Medium

---

## 4. prisma-generate-missing-in-build
**Trigger:** `prisma generate` is not wired into the project's build step 
(`package.json` build script or `postinstall` hook).
**Why it fails:** Vercel's build environment doesn't automatically run Prisma's 
codegen step, so the Prisma Client used at runtime is stale or missing, causing 
"PrismaClient is unable to run" errors.
**Fix:** Add `"postinstall": "prisma generate"` to `package.json` scripts, or 
include it explicitly in the build command.
**Severity:** High

---

## 5. image-domain-not-whitelisted
**Trigger:** A `<Image>` component references an external image URL whose 
domain is not listed in `next.config.js` under `images.domains` or 
`images.remotePatterns`.
**Why it fails:** Next.js's image optimization blocks any external domain not 
explicitly allowed, causing a 400 error or broken image at runtime.
**Fix:** Add the domain to `images.remotePatterns` in `next.config.js`.
**Severity:** Medium

---

## 6. edge-runtime-node-api-violation
**Trigger:** A route or middleware is configured with `export const runtime = 
'edge'`, but the code uses Node-only APIs (e.g. `fs`, `crypto` in Node mode, 
or certain npm packages with native bindings).
**Why it fails:** The Edge runtime is a restricted JavaScript environment 
without full Node.js API support — using an unsupported API causes a build or 
runtime failure specific to Edge deployments.
**Fix:** Either remove the edge runtime declaration to use the default Node.js 
runtime, or replace the Node-only API with an Edge-compatible alternative.
**Severity:** Medium

---

## 7. node-engine-mismatch
**Trigger:** `package.json`'s `engines.node` field specifies a Node version 
that doesn't match what Vercel's build environment defaults to or supports.
**Why it fails:** A mismatch can cause dependency installs to behave 
differently than local development, occasionally causing subtle build 
failures tied to language/runtime features unavailable in the deployed 
version.
**Fix:** Explicitly set `engines.node` to a version confirmed supported by 
Vercel, and align local development to match.
**Severity:** Low

---

## 8. esm-cjs-conflict
**Trigger:** `package.json` declares `"type": "module"`, but some file in the 
project uses CommonJS syntax (`require()`, `module.exports`).
**Why it fails:** Node.js treats `.js` files as ES Modules when `"type": 
"module"` is set, so `require()` calls throw a `ReferenceError` at build or 
runtime.
**Fix:** Convert the offending file to ES Module syntax (`import`/`export`), 
or rename it with a `.cjs` extension if it must stay CommonJS.
**Severity:** Medium

---

## 9. oversized-serverless-function
**Trigger:** A single API route or server action bundles a very large 
dependency (e.g. a full ML library, large SDK, or bundled binary), pushing the 
resulting serverless function past Vercel's size limit.
**Why it fails:** Vercel enforces a maximum deployment size per serverless 
function; exceeding it causes the deployment to fail outright.
**Fix:** Split the heavy dependency into a separate service (as done with this 
project's own ML microservice), or use dynamic imports to reduce bundle size.
**Severity:** Medium

---

## 10. clerk-instance-key-mismatch
**Trigger:** Clerk's publishable key and secret key belong to different Clerk 
application instances (e.g. a dev key paired with a production secret).
**Why it fails:** Authentication requests fail silently or return 
"invalid publishable key" errors, since Clerk validates that both keys 
belong to the same instance.
**Fix:** Confirm both `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and 
`CLERK_SECRET_KEY` are copied from the same Clerk instance/environment.
**Severity:** High

---

## 11. hardcoded-localhost-url
**Trigger:** Code contains a hardcoded `http://localhost:3000` (or similar) 
API base URL instead of an environment-based value.
**Why it fails:** The hardcoded URL is unreachable in production, causing all 
requests depending on it to fail once deployed.
**Fix:** Replace with an environment variable (e.g. `process.env.NEXT_PUBLIC_API_URL`) 
that's set differently per environment.
**Severity:** High

---

## 12. llm-json-markdown-wrapping
**Trigger:** Code expects a raw JSON response from an LLM API call, but 
the model wraps its output in markdown code fences (` ```json ... ``` `) 
without stripping them before parsing.
**Why it fails:** `JSON.parse()` throws on the wrapping backticks, causing 
a runtime crash whenever the LLM includes formatting — often intermittent, 
since not every model response includes fences.
**Fix:** Strip markdown code fences from the LLM response string before 
calling `JSON.parse()`.
**Severity:** Medium
---

## 13. next-config-env-no-fallback
**Trigger:** `next.config.js` / `.mjs` / `.ts` reads `process.env.SOME_VAR` 
with no default (`??` or `||`) and does not only compare or test it.
**Why it fails:** `next.config` is evaluated during `next build`. If the 
variable is not set in Vercel, its value there is `undefined`: the build crashes 
(for example `new URL(undefined)`) or the string "undefined" is baked into the bundle.
**Fix:** Give the value a default (`process.env.SOME_VAR ?? "..."`), or throw a 
clear error when it is missing, and set it in the Vercel dashboard.
**Severity:** High

---

## 14. open-ended-node-engine
**Trigger:** `package.json` sets `engines.node` to a range with no upper 
bound, such as `>=18`, `>16` or `*`.
**Why it fails:** Vercel builds with the newest Node major that satisfies the 
range, so a new Node release can change install and build behaviour (or break 
native dependencies) without any change to the code.
**Fix:** Pin a major version, for example `"20.x"`, and use the same version locally.
**Severity:** Low

---

## 15. browser-api-in-server-component
**Trigger:** A file in the App Router (`app/`) uses `window`, `document` or 
`localStorage` but has no `"use client"` directive, so it is a Server Component.
**Why it fails:** Server Components render on the server, where these browser 
globals do not exist, so rendering throws "window is not defined" during the 
build or on the first request.
**Fix:** Add `"use client"` at the top of the file and move the browser code into 
`useEffect`, or move it into a separate client component.
**Severity:** High

---

## 16. import-path-case-mismatch
**Trigger:** A relative or `@/` import uses different letter casing from the file 
on disk, for example `import Button from "./button"` when the file is `Button.tsx`.
**Why it fails:** macOS and Windows file systems ignore case, so it works locally. 
Vercel builds on Linux, which is case-sensitive, so the build fails with 
"Module not found".
**Fix:** Change the import to match the file name exactly (and on macOS rename with 
`git mv` so Git records the case change).
**Severity:** Medium
