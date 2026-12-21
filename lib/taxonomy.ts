// Why each pattern fails and how to fix it, copied from TAXONOMY.md (v2). The explanation
// model is grounded on this text so it does not invent fixes. Keep it in step with TAXONOMY.md.
import type { PatternId } from "@/lib/analyzer/types";

export const TAXONOMY: Record<PatternId, { why: string; fix: string }> = {
  "build-time-env-crash": {
    why: "`next build` loads `next.config` and every module it needs to prerender pages. If the variable is not set in the Vercel project for that environment, its value is `undefined`, and the constructor or validator throws. The build stops with errors such as \"supabaseUrl is required\", \"Invalid URL\" or \"Invalid environment variables\".",
    fix: "Set the variable in Vercel (Project Settings \u2192 Environment Variables) for every environment that builds. Create SDK clients inside the function that uses them, or lazily on first use. Give config values a safe default, or fail with a clear message that names the missing variable.",
  },
  "import-not-in-package-json": {
    why: "Locally the package is often installed anyway: left over in `node_modules`, pulled in by another package, or installed globally. Vercel installs only what `package.json` and the lockfile list, so the build fails with \"Module not found: Can't resolve '...'\".",
    fix: "Install the package so it is saved in `package.json` (`npm install <name>`), and commit the updated `package.json` and lockfile.",
  },
  "import-path-case-mismatch": {
    why: "macOS and Windows file systems ignore case, so it works locally. Vercel builds on Linux, which is case-sensitive, so the build fails with \"Module not found\".",
    fix: "Change the import to match the file name exactly. On macOS, rename with `git mv` so Git records the case change.",
  },
  "browser-api-during-render": {
    why: "During the build, Next.js prerenders pages on the server, where these browser globals do not exist. The build fails with \"ReferenceError: window is not defined\" (or `document`), usually during \"Generating static pages\".",
    fix: "Move browser-only code into `useEffect` or an event handler. For a library that touches `window` on import, load it with `next/dynamic(..., { ssr: false })` from a client component.",
  },
  "lockfile-mismatch": {
    why: "Vercel picks the package manager from the lockfile and installs in CI mode, which refuses to change the lockfile. A lockfile that is out of date fails the install (for example pnpm's \"ERR_PNPM_OUTDATED_LOCKFILE\" or \"ERR_PNPM_LOCKFILE_CONFIG_MISMATCH\", or `npm ci` reporting that `package.json` and the lockfile are not in sync). Two lockfiles make the choice of package manager unpredictable.",
    fix: "Keep one package manager. Delete the other lockfiles, run a normal install locally to update the lockfile, and commit it.",
  },
  "build-time-fetch": {
    why: "Next.js prerenders static pages during `next build`. At that moment the app's own server is not running and `localhost` is the build machine, so the request fails with \"fetch failed\" / \"ECONNREFUSED\" and the build stops with \"Error occurred prerendering page\".",
    fix: "In Server Components, call the data source directly (the database or the function behind the API route) instead of fetching your own API. If the page must fetch at request time, make it dynamic. Read external base URLs from an environment variable that is set in Vercel.",
  },
  "peer-dependency-conflict": {
    why: "npm stops the install with \"ERESOLVE could not resolve\" when peer dependencies conflict. The project often works locally because it was installed earlier with `--legacy-peer-deps` or `--force`, or before a version changed. pnpm and Yarn only warn by default, so this mainly affects npm.",
    fix: "Upgrade the dependency to a version that supports the project's React or Next.js version. If there is none yet, add an `overrides` entry, or add `legacy-peer-deps=true` to a committed `.npmrc` (accepting the risk).",
  },
  "node-engine-mismatch": {
    why: "If no supported version matches, Vercel cannot build the project. With no upper bound, Vercel builds with the newest supported major, so a new Node release can change install and build behaviour (especially for native dependencies) without any change to the code.",
    fix: "Set `engines.node` to a supported major, for example `\"22.x\"`, and use the same version locally.",
  },
  "prisma-generate-missing-in-build": {
    why: "Prisma 7, and the newer `prisma-client` generator, never generate the client on install, so the build cannot find it. Older Prisma generates it when `@prisma/client` is installed, but Vercel caches `node_modules` between builds, so after a schema change the client is out of date and the build or first request fails with \"Prisma has detected that this project was built on Vercel ...\".",
    fix: "Add `\"postinstall\": \"prisma generate\"` to `package.json` scripts, or run `prisma generate && next build` as the build script.",
  },
  "sync-dynamic-apis": {
    why: "Since Next.js 15 these APIs are asynchronous. Next.js 15 still allows synchronous access with a warning. Next.js 16 removed it, so the code fails type checking or breaks at build or runtime.",
    fix: "Make the component `async` and `await` the value (`const { slug } = await params`). In client components, use `React.use(params)`.",
  },
  "use-search-params-without-suspense": {
    why: "During the build, Next.js cannot know the search params of a static page. Without a Suspense boundary, the build fails with \"useSearchParams() should be wrapped in a suspense boundary at page ...\".",
    fix: "Wrap the component that uses `useSearchParams()` in `<Suspense>` with a fallback, or make the page dynamic.",
  },
  "vercel-cron-hobby-limit": {
    why: "On Vercel's Hobby plan, cron jobs may run at most once a day. The deploy is rejected with \"Hobby accounts are limited to daily cron jobs\". Pro plans allow it, so this only fails on Hobby.",
    fix: "Change the schedule to once a day, or move the project to a plan that allows more frequent cron jobs, or use an external scheduler.",
  },
  "vulnerable-nextjs-version": {
    why: "Vercel refuses to deploy affected versions: the build can finish, but the release is blocked with \"Vulnerable version of Next.js detected, please update immediately\".",
    fix: "Upgrade Next.js to the patched version named in the advisory, then commit the updated lockfile.",
  },
  "image-domain-not-whitelisted": {
    why: "Next.js image optimization refuses hosts that are not allowed. The deploy succeeds, but the image fails to load: in development an error names the unconfigured host, in production the image request returns an error.",
    fix: "Add the host to `images.remotePatterns` in `next.config`.",
  },
  "edge-runtime-node-api-violation": {
    why: "The Edge runtime supports only a subset of Node.js APIs. The build fails, or the function crashes when it runs, with errors that the module or API is not supported in the Edge runtime.",
    fix: "Remove the Edge runtime setting so the route uses Node.js, or replace the API with an Edge-compatible one (for example Web Crypto instead of Node `crypto`).",
  },
  "dynamic-api-in-static-route": {
    why: "Next.js normally switches a route to dynamic rendering by itself when it sees these calls. In the cases above it cannot. The build fails with \"Dynamic server usage\" or \"Route ... couldn't be rendered statically\", or the page is built static with the wrong (empty) values.",
    fix: "Remove the static setting from the route, or move the dynamic call out of the static route. Do not wrap these calls in `try`/`catch`; or re-throw the error from `unstable_rethrow`.",
  },
};
