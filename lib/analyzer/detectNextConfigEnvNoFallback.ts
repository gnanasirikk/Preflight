import * as fs from "fs";
import * as path from "path";
import { Node, Project, SyntaxKind } from "ts-morph";

interface Finding {
  patternId: string;
  filePath: string;
  lineNumber: number;
  severity: "LOW" | "MEDIUM" | "HIGH";
  title: string;
  description: string;
}

const CONFIG_FILES = ["next.config.js", "next.config.mjs", "next.config.ts", "next.config.cjs"];

// Variables the platform always sets, so reading them bare is safe.
const BUILT_IN_ENV_VARS = new Set(["NODE_ENV", "VERCEL", "VERCEL_ENV", "VERCEL_URL", "CI", "NEXT_RUNTIME"]);

// true when the value of `node` is only tested or defaulted, never used bare:
// X ?? d, X || d, X === "a", !X, typeof X, X ? a : b, if (X), X && ...
function isGuarded(node: Node): boolean {
  let cur: Node = node;
  let parent = cur.getParent();
  while (parent && Node.isParenthesizedExpression(parent)) {
    cur = parent;
    parent = cur.getParent();
  }
  if (!parent) return false;

  if (Node.isBinaryExpression(parent)) {
    const op = parent.getOperatorToken().getKind();
    if (parent.getLeft() === cur && (op === SyntaxKind.QuestionQuestionToken || op === SyntaxKind.BarBarToken)) return true;
    if (op === SyntaxKind.AmpersandAmpersandToken) return true;
    if (
      op === SyntaxKind.EqualsEqualsEqualsToken || op === SyntaxKind.ExclamationEqualsEqualsToken ||
      op === SyntaxKind.EqualsEqualsToken || op === SyntaxKind.ExclamationEqualsToken
    ) return true;
    if (op === SyntaxKind.EqualsToken && parent.getLeft() === cur) return true; // assignment target
  }
  if (Node.isPrefixUnaryExpression(parent) && parent.getOperatorToken() === SyntaxKind.ExclamationToken) return true;
  if (Node.isTypeOfExpression(parent)) return true;
  if (Node.isConditionalExpression(parent) && parent.getCondition() === cur) return true;
  if (Node.isIfStatement(parent) && parent.getExpression() === cur) return true;
  return false;
}

// next.config is evaluated during `next build`. A process.env value read there with no
// default is undefined whenever the variable is missing in Vercel, which breaks the build
// (new URL(undefined) throws) or bakes "undefined" into the bundle.
export function detectNextConfigEnvNoFallback(projectRoot: string): Finding[] {
  const findings: Finding[] = [];
  const configName = CONFIG_FILES.find((f) => fs.existsSync(path.join(projectRoot, f)));
  if (!configName) return findings;
  const configPath = path.join(projectRoot, configName);

  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { allowJs: true } });
  const sf = project.createSourceFile(configName, fs.readFileSync(configPath, "utf-8"));

  const seen = new Set<string>();
  const reads: { name: string; node: Node }[] = [];
  for (const pa of sf.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
    if (pa.getExpression().getText() === "process.env") reads.push({ name: pa.getName(), node: pa });
  }
  for (const ea of sf.getDescendantsOfKind(SyntaxKind.ElementAccessExpression)) {
    const arg = ea.getArgumentExpression();
    if (ea.getExpression().getText() === "process.env" && arg && Node.isStringLiteral(arg)) {
      reads.push({ name: arg.getLiteralValue(), node: ea });
    }
  }
  reads.sort((a, b) => a.node.getStart() - b.node.getStart());

  for (const { name, node } of reads) {
    if (BUILT_IN_ENV_VARS.has(name) || seen.has(name) || isGuarded(node)) continue;
    seen.add(name);
    findings.push({
      patternId: "next-config-env-no-fallback",
      filePath: configPath,
      lineNumber: node.getStartLineNumber(),
      severity: "HIGH",
      title: `${configName} reads ${name} with no fallback`,
      description: `${configName} uses process.env.${name} without a default. next.config runs during the build, so if ${name} is not set in Vercel the value is undefined there: the build can crash (for example new URL(undefined)) or ship "undefined" into the app. Give it a default (process.env.${name} ?? "...") or fail early with a clear error.`,
    });
  }
  return findings;
}

export function runTest(projectRoot: string) {
  const out = detectNextConfigEnvNoFallback(projectRoot);
  console.log(JSON.stringify(out, null, 2));
  return out;
}
