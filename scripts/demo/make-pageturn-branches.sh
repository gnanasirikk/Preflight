#!/usr/bin/env bash
# Creates Pageturn's break/<detector> branches: each is main plus one realistic deploy mistake that a
# Preflight detector should catch. Vercel builds every pushed branch, so each gets a real deploy result.
#
#   bash scripts/demo/make-pageturn-branches.sh /Users/gnanasiri/Documents/pageturn
#
# Needs a clean working tree on main. Creates local branches and commits only; push them yourself:
#   git push origin 'refs/heads/break/*:refs/heads/break/*'
# Re-running skips branches that already exist.
set -euo pipefail

REPO="${1:?usage: make-pageturn-branches.sh <path to pageturn repo>}"
cd "$REPO"
[ -z "$(git status --porcelain)" ] || { echo "Working tree is not clean; commit or stash first." >&2; exit 1; }
git switch -q main

# Replace exactly one occurrence of $2 with $3 in file $1 (fails loudly if the text isn't there).
replace() {
  python3 - "$1" "$2" "$3" <<'PY'
import sys
path, old, new = sys.argv[1:]
s = open(path).read()
if s.count(old) != 1:
    sys.exit(f"{path}: expected the text once, found {s.count(old)}: {old[:60]!r}")
open(path, "w").write(s.replace(old, new))
PY
}

branch() { # branch <name>: start it from main, or return 1 if it already exists
  if git show-ref -q "refs/heads/$1"; then echo "skip  $1 (exists)"; return 1; fi
  git switch -q -c "$1" main
}
done_branch() { git switch -q main; echo "made  $1"; }

# 1. A top-level email client: the constructor throws while the build loads the route, because
#    RESEND_API_KEY isn't set in Vercel.
if branch break/build-time-env-crash; then
  npm install --silent resend@^6 >/dev/null
  cat > app/api/cron/reminders/route.ts <<'EOF'
import { NextRequest, NextResponse } from "next/server";
import { Resend } from "resend";
import { getDb } from "@/lib/db";

const resend = new Resend(process.env.RESEND_API_KEY);

// Runs once a day (see vercel.json): emails a reminder for every book a reader is in the middle of.
// Vercel sends CRON_SECRET as a bearer token when it is set.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const db = getDb();
  const reading = db ? await db.readingListItem.findMany({ where: { status: "READING" } }) : [];
  if (reading.length > 0 && process.env.REMINDER_EMAIL) {
    await resend.emails.send({
      from: "Pageturn <reminders@pageturn.app>",
      to: process.env.REMINDER_EMAIL,
      subject: `You're reading ${reading.length} ${reading.length === 1 ? "book" : "books"}`,
      text: "A few pages today keeps your streak going. Open Pageturn to pick up where you left off.",
    });
  }
  return NextResponse.json({ remindersSent: reading.length, ranAt: new Date().toISOString() });
}
EOF
  printf 'RESEND_API_KEY=\n# Address the daily reminder is sent to.\nREMINDER_EMAIL=\n' >> .env.example
  git add -A && git commit -q -m "Send daily reading reminders by email with Resend"
  done_branch break/build-time-env-crash
fi

# 2. Switch to pnpm (fine on its own), then add a dependency to package.json without running
#    pnpm install: Vercel installs with --frozen-lockfile and stops.
if branch break/lockfile-mismatch; then
  rm package-lock.json
  python3 - <<'PY'
import json
p = json.load(open("package.json"))
p["packageManager"] = "pnpm@10.28.0"
p.setdefault("pnpm", {})["onlyBuiltDependencies"] = ["@prisma/engines", "prisma", "sharp", "unrs-resolver"]
json.dump(p, open("package.json", "w"), indent=2); open("package.json", "a").write("\n")
PY
  npx --yes pnpm@10.28.0 install --lockfile-only --silent >/dev/null
  git add -A && git commit -q -m "Switch to pnpm"
  python3 - <<'PY'
import json
p = json.load(open("package.json"))
p["dependencies"]["date-fns"] = "^4.1.0"
p["dependencies"] = dict(sorted(p["dependencies"].items()))
json.dump(p, open("package.json", "w"), indent=2); open("package.json", "a").write("\n")
PY
  replace app/list/page.tsx 'import Link from "next/link";' 'import Link from "next/link";
import { formatDistanceToNow } from "date-fns";'
  replace app/list/page.tsx '<span className="text-sm text-muted">{STATUS_LABEL[item.status]}</span>' '<span className="text-sm text-muted">
                  {STATUS_LABEL[item.status]} · added {formatDistanceToNow(item.addedAt, { addSuffix: true })}
                </span>'
  git add -A && git commit -q -m "Show when each book was added to the list"
  done_branch break/lockfile-mismatch
fi

# 3. Works on macOS (case-insensitive), fails on Vercel's Linux build: the file is BookCard.tsx.
if branch break/import-path-case-mismatch; then
  replace app/page.tsx 'import BookCard from "@/components/BookCard";' 'import BookCard from "@/components/bookCard";'
  git add -A && git commit -q -m "Tidy home page imports"
  done_branch break/import-path-case-mismatch
fi

# 4. Reads localStorage during render: fine in the browser, ReferenceError when the build prerenders.
if branch break/browser-api-during-render; then
  cat > components/ThemeToggle.tsx <<'EOF'
"use client";

import { useEffect, useState } from "react";

const KEY = "pageturn-theme";

// Remembers the reader's light/dark choice.
export default function ThemeToggle() {
  const [dark, setDark] = useState(localStorage.getItem(KEY) === "dark");

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  function toggle() {
    localStorage.setItem(KEY, dark ? "light" : "dark");
    setDark(!dark);
  }

  return (
    <button onClick={toggle} className="text-sm text-muted hover:text-ink dark:hover:text-white" aria-label="Toggle dark mode">
      {dark ? "☀︎ Light" : "☾ Dark"}
    </button>
  );
}
EOF
  git add -A && git commit -q -m "Simplify the theme toggle"
  done_branch break/browser-api-during-render
fi

# 5. useSearchParams() with no Suspense boundary on a static page: the build refuses it.
if branch break/use-search-params-without-suspense; then
  cat > app/search/page.tsx <<'EOF'
import SearchResults from "@/components/SearchResults";

export const metadata = { title: "Search" };

export default function SearchPage() {
  return (
    <>
      <h1 className="mb-6 font-serif text-3xl font-bold">Search</h1>
      <SearchResults />
    </>
  );
}
EOF
  git add -A && git commit -q -m "Remove the loading flash on the search page"
  done_branch break/use-search-params-without-suspense
fi

# 6. Next.js 16.0.6 is in the range Vercel blocks (CVE-2025-66478, fixed in 16.0.7).
if branch break/vulnerable-nextjs-version; then
  npm install --silent --save-exact next@16.0.6 eslint-config-next@16.0.6 >/dev/null
  git add -A && git commit -q -m "Pin Next.js to 16.0.6"
  done_branch break/vulnerable-nextjs-version
fi

# 7. Node 18 is no longer offered by Vercel (supported: 22.x, 24.x, 26.x).
if branch break/node-engine-mismatch; then
  replace package.json '"node": "24.x"' '"node": "18.x"'
  git add -A && git commit -q -m "Pin Node.js 18 to match my local setup"
  done_branch break/node-engine-mismatch
fi

# 8. Hourly cron: the Hobby plan allows cron jobs at most once a day, so the deploy is rejected.
if branch break/vercel-cron-hobby-limit; then
  replace vercel.json '"schedule": "0 8 * * *"' '"schedule": "0 * * * *"'
  git add -A && git commit -q -m "Check for reminders every hour"
  done_branch break/vercel-cron-hobby-limit
fi

git switch -q main
echo
git branch --list 'break/*'
