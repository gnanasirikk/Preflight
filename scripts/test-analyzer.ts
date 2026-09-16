import path from "path";
import { runTest } from "../lib/analyzer/detectMissingDynamicExport";
import { runTest as runTest2 } from "../lib/analyzer/detectTopLevelClientInit";

console.log("Testing top-level-client-init (broken):");
runTest2(path.join(process.cwd(), "test-fixtures/broken-top-level.ts"));

console.log("Testing top-level-client-init (fixed):");
runTest2(path.join(process.cwd(), "test-fixtures/fixed-top-level.ts"));
console.log("Testing broken route:");
runTest(path.join(process.cwd(), "test-fixtures/broken-route.ts"));

console.log("Testing fixed route:");
runTest(path.join(process.cwd(), "test-fixtures/fixed-route.ts"));