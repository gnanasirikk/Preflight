// Finds public Next.js repos on GitHub to use as dataset samples.
// Usage: npx tsx scripts/find-repos.ts [count]   (optional env: GITHUB_TOKEN for a higher rate limit)
import "dotenv/config";
import * as fs from "fs";

const want = Number(process.argv[2] || 80);
const headers: Record<string, string> = { Accept: "application/vnd.github+json" };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

async function main() {
  const found = new Set<string>();
  // Several queries and sort orders give a mix of clean and messy projects.
  const queries = [
    "topic:nextjs language:TypeScript size:<15000 fork:false archived:false stars:0..30",
    "topic:nextjs language:TypeScript size:<15000 fork:false archived:false stars:30..300",
    "topic:nextjs-app-router language:TypeScript size:<15000 fork:false archived:false",
    "topic:vercel language:TypeScript size:<15000 fork:false archived:false",
  ];
  for (const q of queries) {
    for (let page = 1; page <= 3 && found.size < want * 2; page++) {
      const res = await fetch(
        `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&per_page=50&page=${page}&sort=updated`,
        { headers }
      );
      if (!res.ok) { console.error("GitHub search failed:", res.status); break; }
      const data = await res.json();
      for (const r of data.items ?? []) found.add(r.full_name);
      await new Promise((r) => setTimeout(r, 2500));
    }
  }
  const list = [...found].sort(() => Math.random() - 0.5).slice(0, want * 2);
  fs.writeFileSync("dataset/repos.txt", list.join("\n") + "\n");
  console.log(`Wrote ${list.length} candidate repos to dataset/repos.txt (extra ones are skipped if they are not real Next.js apps).`);
}
main();
