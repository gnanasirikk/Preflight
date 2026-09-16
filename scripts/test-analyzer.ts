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

const cwd = process.cwd();
const fx = (name: string) => path.join(cwd, "test-fixtures", name);

console.log("\n=== 1. missing-dynamic-export ===");
console.log("-- broken --"); t1(fx("broken-route.ts"));
console.log("-- fixed --");  t1(fx("fixed-route.ts"));

console.log("\n=== 2. top-level-client-init ===");
console.log("-- broken --"); t2(fx("broken-top-level.ts"));
console.log("-- fixed --");  t2(fx("fixed-top-level.ts"));

console.log("\n=== 3. missing-env-var-declaration ===");
console.log("-- broken --"); t3(fx("broken-env-var.ts"), cwd);
console.log("-- fixed --");  t3(fx("fixed-env-var.ts"), cwd);

console.log("\n=== 4. prisma-generate-missing-in-build ===");
console.log("-- broken --"); t4(fx("prisma-broken-project"));
console.log("-- fixed --");  t4(fx("prisma-fixed-project"));

console.log("\n=== 5. image-domain-not-whitelisted ===");
console.log("-- broken --"); t5(fx("broken-image.tsx"), fx("image-domain-project"));
console.log("-- fixed --");  t5(fx("fixed-image.tsx"), fx("image-domain-project"));

console.log("\n=== 6. edge-runtime-node-api-violation ===");
console.log("-- broken --"); t6(fx("broken-edge.ts"));
console.log("-- fixed --");  t6(fx("fixed-edge.ts"));

console.log("\n=== 7. node-engine-mismatch ===");
console.log("-- broken --"); t7(fx("node-engine-broken-project"));
console.log("-- fixed --");  t7(fx("node-engine-fixed-project"));

console.log("\n=== 8. esm-cjs-conflict ===");
console.log("-- broken --"); t8(fx("broken-esm.ts"), fx("esm-project"));
console.log("-- fixed --");  t8(fx("fixed-esm.ts"), fx("esm-project"));

console.log("\n=== 9. oversized-serverless-function ===");
console.log("-- broken --"); t9(fx("broken-heavy-import.ts"));
console.log("-- fixed --");  t9(fx("fixed-heavy-import.ts"));

console.log("\n=== 10. clerk-instance-key-mismatch ===");
console.log("-- broken --"); t10(fx("clerk-broken-project"));
console.log("-- fixed --");  t10(fx("clerk-fixed-project"));

console.log("\n=== 11. hardcoded-localhost-url ===");
console.log("-- broken --"); t11(fx("broken-localhost.ts"));
console.log("-- fixed --");  t11(fx("fixed-localhost.ts"));

console.log("\n=== 12. llm-json-markdown-wrapping ===");
console.log("-- broken --"); t12(fx("broken-llm-json.ts"));
console.log("-- fixed --");  t12(fx("fixed-llm-json.ts"));