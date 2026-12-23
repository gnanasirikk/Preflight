# Deployment Failure Taxonomy (v2)

This document lists the failure patterns Preflight detects: problems in a Next.js
project's code or config that make a deployment to Vercel fail, or break the app
right after it deploys. Each pattern gives its trigger, why it fails, the fix, a
severity, the evidence that people really hit it, and what changed from v1.

v1 (the previous 16 detectors) is in this file's git history.

---

## How the list was chosen

A pattern is in the list only if it meets all three tests:

1. **It breaks real deploys.** It fails the build or the deploy on Vercel, or
   (marked "runtime risk") breaks the app straight after a successful deploy.
2. **There is evidence people hit it.** It appears in our own deploy logs, in
   Vercel's documentation or support articles, or repeatedly in developer
   questions and guides.
3. **A scan can find it with few false alarms.** It can be found by reading the
   code and config files, and it should fire mostly on repos that really fail.

### Evidence sources

- **Our deploy logs:** `dataset/build_logs/`, `dataset/deploy-errors.log` and
  `dataset/failure_causes.csv` (62 real repos deployed to Vercel; the root cause
  of every failure read from its build log).
- **Vercel:** "Troubleshooting build errors", the error list, the support
  article on "Module not found", and the Vercel community forum.
- **Developer questions:** rough counts of Stack Overflow questions tagged
  `next.js` that match each error message. These are keyword matches across all
  Next.js versions and include errors seen during development, so they show
  relative scale, not exact frequency.
- **Guides:** articles on Next.js deploy failures on Vercel (DEV Community,
  32blog, FixDevs, FlowQL and others), and the articles collected in the project
  notes.

### Evidence strength

- **Strong (own logs):** seen in our own failed deploys.
- **Strong (documented):** documented by Vercel and repeated across many guides
  and questions.
- **Moderate:** real, but less evidence, or it only applies to some Next.js
  versions.

### Severity

- **High:** the build or deploy fails.
- **Medium:** the build or deploy fails only in some setups (a plan, a version or
  a package manager).
- **Low:** runtime risk. The deploy succeeds, but part of the app breaks.

---

## 1. build-time-env-crash

**Trigger:** An environment variable is read while the build runs, with no
fallback (`??` or `||`) and no guard. This covers:
- `next.config.js` / `.mjs` / `.ts` using `process.env.X` in a way that crashes
  when it is missing (for example `new URL(process.env.X)`, `.split()` on it);
- code at the top level of a module that passes `process.env.X` into an SDK
  client or factory: `new OpenAI(...)`, `new Stripe(...)`, `createClient(...)`
  (Supabase), `neon(...)`, `postgres(...)`, and similar;
- a top-level client that reads its key from the environment by itself, such as
  `new OpenAI()` with no arguments;
- an env schema validated at module load (`createEnv` from `@t3-oss/env-nextjs`,
  or a zod `parse` of `process.env`) without a skip option for the build.

**Why it fails:** `next build` loads `next.config` and every module it needs to
prerender pages. If the variable is not set in the Vercel project for that
environment, its value is `undefined`, and the constructor or validator throws.
The build stops with errors such as "supabaseUrl is required", "Invalid URL" or
"Invalid environment variables".

**Fix:** Set the variable in Vercel (Project Settings → Environment Variables)
for every environment that builds. Create SDK clients inside the function that
uses them, or lazily on first use. Give config values a safe default, or fail
with a clear message that names the missing variable.

**Severity:** High
**Evidence:** Strong (own logs). All 3 in-scope failures in our dataset were
this (v3-jamesgilmore.xyz, in-bed-ai, lipi). Guides consistently name missing
env vars as the most common cause of Vercel build failures.
**Change from v1:** Rework. Replaces `missing-env-var-declaration`,
`top-level-client-init` and `next-config-env-no-fallback`. v1 flagged any
variable missing from `.env.example`, which fired on 46 of 62 repos, 40 of
which deployed fine.

---

## 2. import-not-in-package-json

**Trigger:** A file imports a package (a bare name such as `"zod"` or
`"@radix-ui/react-dialog"`) that is not listed in `dependencies` or
`devDependencies` in `package.json`. Not counted: relative imports, path
aliases from `tsconfig` / `jsconfig` (such as `@/`), Node built-ins, and
packages provided by a workspace in a monorepo.

**Why it fails:** Locally the package is often installed anyway: left over in
`node_modules`, pulled in by another package, or installed globally. Vercel
installs only what `package.json` and the lockfile list, so the build fails with
"Module not found: Can't resolve '...'".

**Fix:** Install the package so it is saved in `package.json`
(`npm install <name>`), and commit the updated `package.json` and lockfile.

**Severity:** High
**Evidence:** Strong (documented). "Module not found" is the most-asked Next.js
build error in our question counts (about 343), and Vercel has a support article
on it.
**Change from v1:** New.

---

## 3. import-path-case-mismatch

**Trigger:** A relative or alias (`@/`) import uses different letter casing from
the file on disk. For example, `import Button from "./button"` when the file is
`Button.tsx`.

**Why it fails:** macOS and Windows file systems ignore case, so it works
locally. Vercel builds on Linux, which is case-sensitive, so the build fails
with "Module not found".

**Fix:** Change the import to match the file name exactly. On macOS, rename with
`git mv` so Git records the case change.

**Severity:** High
**Evidence:** Strong (documented). Named in Vercel's "Module not found" support
article and in most deploy-failure guides.
**Change from v1:** Kept.

---

## 4. browser-api-during-render

**Trigger:** `window`, `document`, `localStorage`, `sessionStorage` or
`navigator` is used at the top level of a module or directly in a component's
render, rather than inside `useEffect`, an event handler, or a
`typeof window !== "undefined"` check. This applies to Server Components and also
to `"use client"` components, because client components are still rendered on
the server first.

**Why it fails:** During the build, Next.js prerenders pages on the server,
where these browser globals do not exist. The build fails with
"ReferenceError: window is not defined" (or `document`), usually during
"Generating static pages".

**Fix:** Move browser-only code into `useEffect` or an event handler. For a
library that touches `window` on import, load it with
`next/dynamic(..., { ssr: false })` from a client component.

**Severity:** High
**Evidence:** Strong (documented). About 147 "window is not defined" questions,
a Vercel community thread with this exact build failure, and in the LogRocket
article in the project notes. Many of the questions are about development, not
only deploys.
**Change from v1:** Rework. Was `browser-api-in-server-component`, which only
checked files without `"use client"` and missed client components that read
`window` during render.

---

## 5. lockfile-mismatch

**Trigger:** Any of:
- more than one lockfile in the project root (`package-lock.json`, `yarn.lock`,
  `pnpm-lock.yaml`, `bun.lock` / `bun.lockb`);
- the `packageManager` field in `package.json` names a different package manager
  from the lockfile;
- a dependency in `package.json` that is missing from the lockfile, or listed at
  a version range the locked version does not satisfy.

**Why it fails:** Vercel picks the package manager from the lockfile and
installs in CI mode, which refuses to change the lockfile. A lockfile that is
out of date fails the install (for example pnpm's
"ERR_PNPM_OUTDATED_LOCKFILE" or "ERR_PNPM_LOCKFILE_CONFIG_MISMATCH",
or `npm ci` reporting that `package.json` and the lockfile are not in sync).
Two lockfiles make the choice of package manager unpredictable.

**Fix:** Keep one package manager. Delete the other lockfiles, run a normal
install locally to update the lockfile, and commit it.

**Severity:** High
**Evidence:** Strong (own logs). spree/storefront failed on a pnpm lockfile
mismatch. About 100 frozen-lockfile questions, and guides list lockfile drift as
a common cause.
**Change from v1:** New.

---

## 6. build-time-fetch

**Trigger:** Code that runs during the build makes a request to a server that
does not exist at build time:
- a URL containing `localhost` or `127.0.0.1`;
- the app's own API routes (`/api/...`, or a base URL from an env var followed by
  `/api/...`);
- a relative URL in server code.

"Runs during the build" means a Server Component page or layout,
`generateStaticParams`, `generateMetadata`, or `getStaticProps` /
`getStaticPaths`, in a route that is not marked dynamic.

**Why it fails:** Next.js prerenders static pages during `next build`. At that
moment the app's own server is not running and `localhost` is the build
machine, so the request fails with "fetch failed" / "ECONNREFUSED" and the build
stops with "Error occurred prerendering page".

**Fix:** In Server Components, call the data source directly (the database or
the function behind the API route) instead of fetching your own API. If the page
must fetch at request time, make it dynamic. Read external base URLs from an
environment variable that is set in Vercel.

**Severity:** High
**Evidence:** Strong (documented). About 72 "Error occurred prerendering page"
and about 56 build-time "ECONNREFUSED" questions. Calling your own API during
the build is a well-known App Router mistake.
**Change from v1:** Rework. Replaces `hardcoded-localhost-url`, which flagged any
localhost string (dev fallbacks, Vite configs) and fired on 36 of 62 repos,
mostly ones that deployed fine.

---

## 7. peer-dependency-conflict

**Trigger:** The project installs with npm (a `package-lock.json`, no
lockfile, or `"installCommand": "npm install"` in `vercel.json`), and a direct
dependency declares a `peerDependencies` range for `react`, `react-dom`, `next`
or another installed package that the project's version does not satisfy (the
locked version, or, with no usable lockfile, any version in the declared range).
Checking this needs each dependency's metadata from the npm registry.

**Limit:** Only direct dependencies are checked. A conflict between packages
deeper in the tree (shadcn-datetime-picker's: vite, pulled in by vitest, needed
a newer `@types/node`) needs the full dependency tree and is not detected.

**Why it fails:** npm stops the install with "ERESOLVE could not resolve" when
peer dependencies conflict. The project often works locally because it was
installed earlier with `--legacy-peer-deps` or `--force`, or before a version
changed. pnpm and Yarn only warn by default, so this mainly affects npm.

**Fix:** Upgrade the dependency to a version that supports the project's React
or Next.js version. If there is none yet, add an `overrides` entry, or add
`legacy-peer-deps=true` to a committed `.npmrc` (accepting the risk).

**Severity:** Medium
**Evidence:** Strong (own logs). shadcn-datetime-picker failed with ERESOLVE.
About 58 ERESOLVE questions, and guides list it among common install failures.
**Change from v1:** New.

---

## 8. node-engine-mismatch

**Trigger:** `engines.node` in `package.json` either excludes every Node.js
version Vercel currently supports, or has no upper bound (`>=18`, `>16`, `*`).
The list of supported versions is kept in one place in the code and checked
against Vercel's documentation.

**Why it fails:** If no supported version matches, Vercel cannot build the
project. With no upper bound, Vercel builds with the newest supported major,
so a new Node release can change install and build behaviour (especially for
native dependencies) without any change to the code.

**Fix:** Set `engines.node` to a supported major, for example `"22.x"`, and use
the same version locally.

**Severity:** High (no supported version: Vercel refuses to build) / Low (no upper bound)
**Evidence:** Strong (documented). About 55 questions about Node versions on
Vercel. Guides cite Node version differences as a common cause.
**Change from v1:** Merged. Combines `node-engine-mismatch` and
`open-ended-node-engine`. The open-range case is downgraded to Low because it
fired on 21 of 62 repos and rarely causes a failure.

---

## 9. prisma-generate-missing-in-build

**Trigger:** The project uses Prisma (`prisma` or `@prisma/client` in
`package.json`), but `prisma generate` is not run during install or build (no
`postinstall` script running it and no `prisma generate` in the `build` script,
a script it calls, or `vercel.json`).

**Why it fails:** Prisma 7, and the newer `prisma-client` generator, never
generate the client on install, so the build cannot find it. Older Prisma
generates it when `@prisma/client` is installed, but Vercel caches
`node_modules` between builds, so after a schema change the client is out of
date and the build or first request fails with "Prisma has detected that this
project was built on Vercel ...".

**Fix:** Add `"postinstall": "prisma generate"` to `package.json` scripts, or run
`prisma generate && next build` as the build script.

**Severity:** High (Prisma 7 or the `prisma-client` generator) / Medium (older
Prisma: the first deploy works)
**Evidence:** Strong (documented). Documented by Prisma for Vercel; about 134
questions about Prisma on Vercel.
**Change from v1:** Kept.

---

## 10. sync-dynamic-apis

**Trigger:** The project uses Next.js 15 or later, and code reads `params` or
`searchParams` (page and layout props), or calls `cookies()`, `headers()` or
`draftMode()`, without `await`. For example `params.slug` instead of
`(await params).slug`.

**Why it fails:** Since Next.js 15 these APIs are asynchronous. On Next.js 15,
typing `params` as a plain object fails `next build`'s type check ("does not
satisfy the constraint"), while synchronous access still works with a warning.
Next.js 16 removed synchronous access: the build succeeds, but the values are
undefined, so the page breaks when it is opened (ContentForge-AI in our dataset
deployed this way).

**Fix:** Make the component `async` and `await` the value
(`const { slug } = await params`). In client components, use `React.use(params)`.

**Severity:** High for the plain-object type on Next.js 15 / Medium for
synchronous access on Next.js 16 (the deploy succeeds, the page breaks) / Low
for synchronous access on Next.js 15
**Evidence:** Moderate. Several current guides cite it as a build failure after
upgrading. It only applies from Next.js 15.
**Change from v1:** New.

---

## 11. use-search-params-without-suspense

**Trigger:** A client component calls `useSearchParams()`, and it is rendered
by a page that is statically rendered with no `<Suspense>` boundary above it
(no `<Suspense>` wrapper in the page or layout, and no `loading.tsx` in that
route).

**Why it fails:** During the build, Next.js cannot know the search params of a
static page. Without a Suspense boundary, the build fails with "useSearchParams()
should be wrapped in a suspense boundary at page ...".

**Fix:** Wrap the component that uses `useSearchParams()` in `<Suspense>` with a
fallback, or make the page dynamic.

**Severity:** High
**Evidence:** Moderate. A known Next.js build error with its own Next.js error
page. About 13 questions in our counts.
**Change from v1:** New.

---

## 12. vercel-cron-hobby-limit

**Trigger:** `vercel.json` has a `crons` entry whose schedule runs more than once
a day (for example `*/5 * * * *` or `0 * * * *`).

**Why it fails:** On Vercel's Hobby plan, cron jobs may run at most once a day.
The deploy is rejected with "Hobby accounts are limited to daily cron jobs".
Pro plans allow it, so this only fails on Hobby.

**Fix:** Change the schedule to once a day, or move the project to a plan that
allows more frequent cron jobs, or use an external scheduler.

**Severity:** High (the deploy is rejected on the Hobby plan; Pro plans allow it)
**Evidence:** Strong (own logs). Vercel rejected deploys for this 6 times in
`dataset/deploy-errors.log`.
**Change from v1:** New.

---

## 13. vulnerable-nextjs-version

**Trigger:** The installed Next.js version (from the lockfile, or from
`package.json`) is in the list of versions Vercel blocks because of a known
security flaw. The list is kept in one place in the code and updated from
Next.js security advisories.

**Why it fails:** Vercel refuses to deploy affected versions: the build can
finish, but the release is blocked with "Vulnerable version of Next.js
detected, please update immediately".

**Fix:** Upgrade Next.js to the patched version named in the advisory, then
commit the updated lockfile.

**Severity:** High
**Evidence:** Strong (own logs). Vercel blocked 2 deploys for this in our
collection logs.
**Change from v1:** New.

---

## 14. image-domain-not-whitelisted

**Trigger:** A `next/image` `<Image>` uses an external URL whose host is not
allowed in `next.config` (`images.remotePatterns`, or the older
`images.domains`).

**Why it fails:** Next.js image optimization refuses hosts that are not allowed.
The deploy succeeds, but the image fails to load: in development an error names
the unconfigured host, in production the image request returns an error.

**Fix:** Add the host to `images.remotePatterns` in `next.config`.

**Severity:** Low (runtime risk)
**Evidence:** Strong (documented). About 30 questions; mentioned in the deploy
guides in the project notes.
**Change from v1:** Kept, downgraded to Low because it does not fail the deploy.

---

## 15. edge-runtime-node-api-violation

**Trigger:** A route, page or middleware runs on the Edge runtime
(`export const runtime = "edge"`, or middleware on the Edge runtime), and uses
Node-only APIs: `fs`, `path`, `child_process`, Node `crypto` functions, or
packages that need them.

**Why it fails:** The Edge runtime supports only a subset of Node.js APIs. The
build fails, or the function crashes when it runs, with errors that the module
or API is not supported in the Edge runtime.

**Fix:** Remove the Edge runtime setting so the route uses Node.js, or replace
the API with an Edge-compatible one (for example Web Crypto instead of Node
`crypto`).

**Severity:** Low
**Evidence:** Strong (documented), but less common now that middleware can run
on Node.js. About 39 questions on middleware and the Edge runtime.
**Change from v1:** Kept, downgraded to Low.

---

## 16. dynamic-api-in-static-route

**Trigger:** `cookies()`, `headers()`, `draftMode()` or `searchParams` is used in
a route that is forced to be static:
- the route has `export const dynamic = "force-static"` or `"error"`;
- `next.config` sets `output: "export"`;
- the call is inside a `try`/`catch` that swallows the error Next.js throws to
  switch the route to dynamic rendering, directly in a page or layout that has
  no other dynamic call (not with `cacheComponents`, where these calls do not
  throw while prerendering).

**Why it fails:** Next.js normally switches a route to dynamic rendering by
itself when it sees these calls. In the cases above it cannot. The build fails
with "Dynamic server usage" or "Route ... couldn't be rendered statically", or
the page is built static with the wrong (empty) values.

**Fix:** Remove the static setting from the route, or move the dynamic call out
of the static route. Do not wrap these calls in `try`/`catch`; or re-throw the
error from `unstable_rethrow`.

**Severity:** Medium
**Evidence:** Moderate. About 13 "Dynamic server usage" and about 18 related
questions; our own NexusAI bug.
**Change from v1:** Rework. Narrows `missing-dynamic-export`, which flagged every
use of `cookies()` or `headers()` without `force-dynamic` (21 of 62 repos), even
though Next.js already handles most of those.

---

## Removed from v1

| v1 detector | Why |
|---|---|
| `missing-env-var-declaration` | A variable missing from `.env.example` is a documentation gap, not a failure. Fired on 46 of 62 repos. Replaced by #1. |
| `top-level-client-init` | Merged into #1, and broadened to factories such as `createClient()`. |
| `next-config-env-no-fallback` | Merged into #1. |
| `hardcoded-localhost-url` | Mostly flagged dev fallbacks and Vite configs (36 of 62 repos). Replaced by #6. |
| `open-ended-node-engine` | Merged into #8 at Low severity. |
| `missing-dynamic-export` | Next.js handles most of these by itself. Narrowed into #16. |
| `browser-api-in-server-component` | Broadened into #4. |
| `llm-json-markdown-wrapping` | A runtime bug in LLM handling, not a deployment failure. |
| `clerk-instance-key-mismatch` | Needs the real `.env` values, which are never in a GitHub repo, so it cannot run on a scan. |
| `esm-cjs-conflict` | Rare in Next.js projects (about 20 questions). |
| `oversized-serverless-function` | Rare (about 3 questions), and the size cannot be judged reliably from source files. |

---

## Out of scope

A scan of the code and config cannot catch these, and the app should say so:

- **TypeScript and ESLint errors** that only `next build` reports. Finding them
  needs a full install and type check.
- **Hydration errors**, which happen in the browser after a successful deploy.
- **Account and service problems**: API quotas, expired keys, regional limits.
- **Wrong env var values**: a scan can see that a variable is used, not whether
  the value set in Vercel is correct.
- **Failures outside the project**: Vercel outages, build timeouts on very large
  projects, and crashes inside Next.js itself.

A clean scan therefore means "none of the known patterns were found", not
"this deploy will succeed".

---

## Next steps

- Rebuild the detectors to match this list, each with a broken and a fixed
  fixture in `test-fixtures/`.
- Check each detector on the 62-repo dataset: it should fire mostly on repos that
  really failed.
- Update `lib/taxonomy.ts` (the fix text the explanations are grounded on) to
  match these 16 patterns.
- Build the demo repo, with a broken and a fixed version for the patterns used in
  the presentation.
