// Fixture tests for every detector: each one runs on a broken fixture and a fixed fixture.
//   broken: must report at least one finding, and every finding must carry this detector's patternId
//   fixed:  must report no findings
// Prints a PASS/FAIL line per case and a summary; exits with code 1 if any case fails.
//
//   npx tsx scripts/test-analyzer.ts             (add --verbose to also print the findings)
import path from "path";
import { runTest as t1 } from "../lib/analyzer/detectMissingDynamicExport";
import { runTest as t2 } from "../lib/analyzer/detectTopLevelClientInit";
import { runTest as t3 } from "../lib/analyzer/detectMissingEnvVarDeclaration";
import { runTest as t4 } from "../lib/analyzer/detectPrismaGenerateMissingInBuild";
import { runTest as t5 } from "../lib/analyzer/detectImageDomainNotWhitelisted";
import { runTest as t6 } from "../lib/analyzer/detectEdgeRuntimeNodeApiViolation";
import { runTest as t7 } from "../lib/analyzer/detectNodeEngineMismatch";
import { runTest as t8 } from "../lib/analyzer/detectEsmCjsConflict";
import { runTest as t9 } from "../lib/analyzer/detectOversizedServerlessFunction";
import { runTest as t10 } from "../lib/analyzer/detectClerkInstanceKeyMismatch";
import { runTest as t11 } from "../lib/analyzer/detectHardcodedLocalhostUrl";
import { runTest as t12 } from "../lib/analyzer/detectLlmJsonMarkdownWrapping";
import { runTest as t13 } from "../lib/analyzer/detectNextConfigEnvNoFallback";
import { runTest as t14 } from "../lib/analyzer/detectOpenEndedNodeEngine";
import { runTest as t15 } from "../lib/analyzer/detectBrowserApiInServerComponent";
import { runTest as t16 } from "../lib/analyzer/detectImportPathCaseMismatch";

const cwd = process.cwd();
const fx = (name: string) => path.join(cwd, "test-fixtures", name);
const verbose = process.argv.includes("--verbose");

type Run = () => { patternId: string }[];
const CASES: { patternId: string; broken: Run; fixed: Run }[] = [
  { patternId: "missing-dynamic-export", broken: () => t1(fx("broken-route.ts")), fixed: () => t1(fx("fixed-route.ts")) },
  { patternId: "top-level-client-init", broken: () => t2(fx("broken-top-level.ts")), fixed: () => t2(fx("fixed-top-level.ts")) },
  { patternId: "missing-env-var-declaration", broken: () => t3(fx("broken-env-var.ts"), cwd), fixed: () => t3(fx("fixed-env-var.ts"), cwd) },
  { patternId: "prisma-generate-missing-in-build", broken: () => t4(fx("prisma-broken-project")), fixed: () => t4(fx("prisma-fixed-project")) },
  { patternId: "image-domain-not-whitelisted", broken: () => t5(fx("broken-image.tsx"), fx("image-domain-project")), fixed: () => t5(fx("fixed-image.tsx"), fx("image-domain-project")) },
  { patternId: "edge-runtime-node-api-violation", broken: () => t6(fx("broken-edge.ts")), fixed: () => t6(fx("fixed-edge.ts")) },
  { patternId: "node-engine-mismatch", broken: () => t7(fx("node-engine-broken-project")), fixed: () => t7(fx("node-engine-fixed-project")) },
  { patternId: "esm-cjs-conflict", broken: () => t8(fx("broken-esm.ts"), fx("esm-project")), fixed: () => t8(fx("fixed-esm.ts"), fx("esm-project")) },
  { patternId: "oversized-serverless-function", broken: () => t9(fx("broken-heavy-import.ts")), fixed: () => t9(fx("fixed-heavy-import.ts")) },
  { patternId: "clerk-instance-key-mismatch", broken: () => t10(fx("clerk-broken-project")), fixed: () => t10(fx("clerk-fixed-project")) },
  { patternId: "hardcoded-localhost-url", broken: () => t11(fx("broken-localhost.ts")), fixed: () => t11(fx("fixed-localhost.ts")) },
  { patternId: "llm-json-markdown-wrapping", broken: () => t12(fx("broken-llm-json.ts")), fixed: () => t12(fx("fixed-llm-json.ts")) },
  { patternId: "next-config-env-no-fallback", broken: () => t13(fx("next-config-env-broken-project")), fixed: () => t13(fx("next-config-env-fixed-project")) },
  { patternId: "open-ended-node-engine", broken: () => t14(fx("node-engine-open-broken-project")), fixed: () => t14(fx("node-engine-open-fixed-project")) },
  { patternId: "browser-api-in-server-component", broken: () => t15(fx("browser-api-broken-project")), fixed: () => t15(fx("browser-api-fixed-project")) },
  { patternId: "import-path-case-mismatch", broken: () => t16(fx("import-case-broken-project")), fixed: () => t16(fx("import-case-fixed-project")) },
];

// runTest prints its findings; keep that output only with --verbose.
function quietly<T>(fn: () => T): T {
  if (verbose) return fn();
  const log = console.log;
  console.log = () => {};
  try { return fn(); } finally { console.log = log; }
}

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail: string) {
  if (ok) passed++; else failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `  -> ${detail}`}`);
}

CASES.forEach((c, i) => {
  const name = `${String(i + 1).padStart(2)}. ${c.patternId}`;
  for (const kind of ["broken", "fixed"] as const) {
    let findings: { patternId: string }[];
    try {
      findings = quietly(c[kind]);
    } catch (e) {
      check(`${name} [${kind}]`, false, `threw: ${(e as Error).message}`);
      continue;
    }
    if (kind === "broken") {
      const wrong = findings.filter((f) => f.patternId !== c.patternId);
      check(`${name} [broken]`, findings.length > 0 && wrong.length === 0,
        findings.length === 0 ? "expected at least one finding, got none" : `unexpected patternIds: ${wrong.map((f) => f.patternId).join(", ")}`);
    } else {
      check(`${name} [fixed]`, findings.length === 0, `expected no findings, got ${findings.length}`);
    }
  }
});

console.log(`\n${CASES.length} detectors, ${passed + failed} cases: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
