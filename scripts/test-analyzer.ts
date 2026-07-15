import path from "path";
import { runTest } from "../lib/analyzer/detectMissingDynamicExport";

console.log("Testing broken route:");
runTest(path.join(process.cwd(), "test-fixtures/broken-route.ts"));

console.log("Testing fixed route:");
runTest(path.join(process.cwd(), "test-fixtures/fixed-route.ts"));