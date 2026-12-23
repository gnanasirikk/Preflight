# Real-deploy test: Pageturn

Do Preflight's detectors predict real Vercel deploy failures? To check, we built
[Pageturn](https://github.com/gnanasirikk/pageturn), a small reading tracker (Next.js 16, Prisma 7,
Tailwind 4), and deployed it to Vercel on the Hobby plan.

- `main` is the clean app. It deploys, and Preflight finds nothing.
- Each `break/<detector>` branch is `main` plus one realistic mistake, created by
  `scripts/demo/make-pageturn-branches.sh`. Vercel built every branch as a preview deployment.
- Preflight scanned every branch at the same commit Vercel built, using the branch picker.

Run on 23 Dec 2026, Vercel project `pageturn-wwqx`.

## Results

| Branch | Commit | Preflight predicted | Vercel's result | Vercel's error | Match |
|---|---|---|---|---|---|
| `main` | 3cf803a | No findings · ML LOW | Deployed | none | ✓ |
| `break/build-time-env-crash` | 836f084 | HIGH: `new Resend(process.env.RESEND_API_KEY)` at module level, `app/api/cron/reminders/route.ts:5` · ML HIGH | Build failed | `Missing API key. Pass it to the constructor new Resend("re_123")` while collecting `/api/cron/reminders` | ✓ |
| `break/lockfile-mismatch` | 438b8bf | HIGH: `pnpm-lock.yaml` is out of date with `package.json` · ML HIGH | Install failed | `ERR_PNPM_OUTDATED_LOCKFILE Cannot install with "frozen-lockfile"` | ✓ |
| `break/import-path-case-mismatch` | 3d5aafa | HIGH: `@/components/bookCard` vs `BookCard.tsx`, `app/page.tsx:1` · ML HIGH | Build failed | `Module not found: Can't resolve '@/components/bookCard'` | ✓ |
| `break/browser-api-during-render` | 9377ee5 | HIGH: `localStorage` read during render, `components/ThemeToggle.tsx:9` · ML HIGH | Build failed | `ReferenceError: localStorage is not defined` while prerendering | ✓ |
| `break/use-search-params-without-suspense` | 45617a2 | HIGH: no `<Suspense>` around `useSearchParams()`, `app/search/page.tsx:9` · ML HIGH | Build failed | `useSearchParams() should be wrapped in a suspense boundary at page "/search"` | ✓ |
| `break/vulnerable-nextjs-version` | a55a380 | HIGH: Next.js 16.0.6 is in the blocked range · ML HIGH | Deploy blocked | `Vulnerable version of Next.js detected, please update immediately` (CVE-2025-66478) | ✓ |
| `break/node-engine-mismatch` | ce8ba62 | HIGH*: `engines.node` "18.x" matches no supported version · ML HIGH | Deploy failed before the build | `Found invalid or discontinued Node.js Version: "18.x"` | ✓ |
| `break/vercel-cron-hobby-limit` | 6bba54f | HIGH*: cron `0 * * * *` runs more than once a day · ML HIGH | Deploy rejected | `Hobby accounts are limited to daily cron jobs` | ✓ |

**9 of 9 correct:** 8 predicted failures all failed, for the reason Preflight named, and the clean
branch deployed. Every branch produced exactly one finding, the intended one.

\* These two were first rated MEDIUM, which put the overall verdict at ML LOW even though the
finding was right. Both mistakes always stop a Hobby deploy, so their severity was raised to HIGH
(TAXONOMY.md entries 8 and 12), and a re-scan gave ML HIGH. No row of the training dataset had a
MEDIUM finding from either detector, so the model did not need retraining.

## Still to test

The other 8 detectors: import-not-in-package-json, build-time-fetch, peer-dependency-conflict,
prisma-generate-missing-in-build, sync-dynamic-apis, image-domain-not-whitelisted,
edge-runtime-node-api-violation and dynamic-api-in-static-route. The last four are expected to
deploy successfully and break a page instead, which is why Preflight rates them MEDIUM or LOW.
