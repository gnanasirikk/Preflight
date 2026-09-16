import path from "path";
import { runTest } from "../lib/analyzer/detectMissingDynamicExport";
import { runTest as runTest2 } from "../lib/analyzer/detectTopLevelClientInit";
import { runTest as runTest3 } from "../lib/analyzer/detectMissingEnvVarDeclaration";

console.log("Testing missing-env-var-declaration:");
// Point projectRoot at a temp folder trick: we'll pass process.cwd() 
// but read from .env.example.test by adjusting the function call directly
runTest3(path.join(process.cwd(), "test-fixtures/broken-env-var.ts"), process.cwd());
console.log("Testing missing-env-var-declaration (fixed):");
runTest3(path.join(process.cwd(), "test-fixtures/fixed-env-var.ts"), process.cwd());

console.log("Testing top-level-client-init (broken):");
runTest2(path.join(process.cwd(), "test-fixtures/broken-top-level.ts"));

console.log("Testing top-level-client-init (fixed):");
runTest2(path.join(process.cwd(), "test-fixtures/fixed-top-level.ts"));
console.log("Testing broken route:");
runTest(path.join(process.cwd(), "test-fixtures/broken-route.ts"));

console.log("Testing fixed route:");
runTest(path.join(process.cwd(), "test-fixtures/fixed-route.ts"));