// Fixture tests for every detector in TAXONOMY.md (v2). Each pattern has two small projects:
//   test-fixtures/<pattern>/broken  must produce findings of that pattern (at least expect.json's brokenMin, default 1)
//   test-fixtures/<pattern>/fixed   must produce none
// All 16 detectors run on every fixture, so a finding from a *different* detector is reported as
// noise (a likely false alarm). The peer-dependency check reads test-fixtures/<pattern>/registry.json
// instead of the npm registry, so the tests never use the network.
//
//   npx tsx scripts/test-analyzer.ts            (add --verbose to print every finding)
import * as fs from "fs";
import * as path from "path";
import { analyzeProject, Finding, PackageMeta, PATTERN_IDS } from "../lib/analyzer";

const FIXTURES = path.join(process.cwd(), "test-fixtures");
const verbose = process.argv.includes("--verbose");

function stubRegistry(dir: string) {
  const file = path.join(dir, "registry.json");
  const data: Record<string, PackageMeta> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf-8")) : {};
  return async (name: string, version: string) => data[`${name}@${version}`] ?? null;
}

const show = (fs_: Finding[]) => fs_.map((f) => `        ${f.patternId} ${f.filePath}:${f.lineNumber}  ${f.title}`).join("\n");

async function main() {
  let failed = 0;
  let noise = 0;
  let n = 0;
  for (const id of PATTERN_IDS) {
    const dir = path.join(FIXTURES, id);
    if (!fs.existsSync(dir)) {
      console.log(`FAIL  ${id}: no fixtures in test-fixtures/${id}`);
      failed++;
      continue;
    }
    const expect = fs.existsSync(path.join(dir, "expect.json")) ? JSON.parse(fs.readFileSync(path.join(dir, "expect.json"), "utf-8")) : {};
    const min = expect.brokenMin ?? 1;
    const fetchPackageMeta = stubRegistry(dir);

    for (const side of ["broken", "fixed"] as const) {
      n++;
      const res = await analyzeProject(path.join(dir, side), { fetchPackageMeta });
      const own = res.findings.filter((f) => f.patternId === id);
      const other = res.findings.filter((f) => f.patternId !== id);
      const ok = res.errors.length === 0 && (side === "broken" ? own.length >= min : own.length === 0);
      if (!ok) failed++;
      noise += other.length;
      const label = `${String(PATTERN_IDS.indexOf(id) + 1).padStart(2)}. ${id} [${side}]`;
      const detail = side === "broken" ? `${own.length} finding${own.length === 1 ? "" : "s"} (need ${min}+)` : `${own.length} finding${own.length === 1 ? "" : "s"} (need 0)`;
      console.log(`${ok ? "PASS" : "FAIL"}  ${label.padEnd(52)} ${detail}${other.length ? `, ${other.length} from other detectors` : ""}`);
      for (const e of res.errors) console.log(`        ERROR in ${e.patternId}: ${e.message}`);
      if (verbose || !ok) if (own.length) console.log(show(own));
      if (other.length) console.log(show(other).replace(/^ {8}/gm, "        noise: "));
    }
  }
  console.log(`\n${PATTERN_IDS.length} detectors, ${n} cases: ${n - failed} passed, ${failed} failed; ${noise} finding${noise === 1 ? "" : "s"} from other detectors`);
  process.exit(failed ? 1 : 0);
}

main();
