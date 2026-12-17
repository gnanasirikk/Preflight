#!/bin/bash
# Prints the end of the build log for each failed dataset repo.
mkdir -p dataset
OUT=dataset/failure_logs.txt
: > "$OUT"
for p in pf-mehatab-fettle pf-cdklabs-cdk-nextjs pf-spree-storefront pf-geeks-accelerator-in-bed-ai pf-gilmore3088-v3-jamesgilmore.xyz pf-huybuidac-shadcn-datetime-picker pf-rajput-hemant-lipi; do
  echo "===== $p =====" | tee -a "$OUT"
  URL=$(npx --yes vercel@latest ls "$p" --yes 2>/dev/null | grep -Eo 'https://[^ ]+\.vercel\.app' | head -1)
  if [ -z "$URL" ]; then echo "no deployment found" | tee -a "$OUT"; continue; fi
  npx --yes vercel@latest inspect "$URL" --logs 2>&1 | grep -iE "error|failed|missing|cannot|not found|exit" | tail -8 | tee -a "$OUT"
done
echo "Saved to $OUT"
