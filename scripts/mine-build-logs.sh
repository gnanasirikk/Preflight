#!/bin/bash
# Saves the Vercel build log of every dataset repo, then counts the most common error/warning lines.
mkdir -p dataset/build_logs
tail -n +2 dataset/dataset.csv | cut -d, -f1 | while read repo; do
  slug="pf-$(echo "$repo" | tr 'A-Z' 'a-z' | sed -E 's/[^a-z0-9]+/-/g; s/^-|-$//g' | cut -c1-60)"
  f="dataset/build_logs/$slug.txt"
  [ -s "$f" ] && continue
  URL=$(npx --yes vercel@latest ls "$slug" --yes 2>/dev/null | grep -Eo 'https://[^ ]+\.vercel\.app' | head -1)
  if [ -z "$URL" ]; then echo "no deployment: $slug"; continue; fi
  npx --yes vercel@latest inspect "$URL" --logs > "$f" 2>&1
  echo "saved $slug"
done
python3 scripts/summarize-logs.py
