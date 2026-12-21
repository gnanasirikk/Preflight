// Small helpers for reading source code with ts-morph, shared by the detectors.
import { CallExpression, Node, SourceFile, SyntaxKind } from "ts-morph";

// Variables the platform always sets, so reading them bare is safe.
export const BUILT_IN_ENV_VARS = new Set(["NODE_ENV", "VERCEL", "VERCEL_ENV", "VERCEL_URL", "CI", "NEXT_RUNTIME", "NEXT_PHASE", "PORT"]);

// "X" for process.env.X or process.env["X"], otherwise null.
export function envVarName(node: Node): string | null {
  if (Node.isPropertyAccessExpression(node) && node.getExpression().getText().replace(/\s/g, "") === "process.env") return node.getName();
  if (Node.isElementAccessExpression(node) && node.getExpression().getText().replace(/\s/g, "") === "process.env") {
    const arg = node.getArgumentExpression();
    if (arg && (Node.isStringLiteral(arg) || Node.isNoSubstitutionTemplateLiteral(arg))) return arg.getLiteralValue();
  }
  return null;
}

// Climbs past wrappers that keep the same value: (x), x!, x as T, x satisfies T.
export function outermostSameValue(node: Node): Node {
  let cur = node;
  let p = cur.getParent();
  while (p && (Node.isParenthesizedExpression(p) || Node.isNonNullExpression(p) || Node.isAsExpression(p) || Node.isSatisfiesExpression(p) || Node.isTypeAssertion(p))) {
    cur = p;
    p = cur.getParent();
  }
  return cur;
}

// true when the value is only tested or given a default, never used bare:
// X ?? d, X || d, X && ..., X === "a", !X, typeof X, X ? a : b, if (X), X?.foo
export function isGuarded(node: Node): boolean {
  const cur = outermostSameValue(node);
  const parent = cur.getParent();
  if (!parent) return false;
  if (Node.isBinaryExpression(parent)) {
    const op = parent.getOperatorToken().getKind();
    if (parent.getLeft() === cur && (op === SyntaxKind.QuestionQuestionToken || op === SyntaxKind.BarBarToken)) return true;
    if (op === SyntaxKind.AmpersandAmpersandToken) return true;
    if ([SyntaxKind.EqualsEqualsEqualsToken, SyntaxKind.ExclamationEqualsEqualsToken, SyntaxKind.EqualsEqualsToken, SyntaxKind.ExclamationEqualsToken].includes(op)) return true;
    if (op === SyntaxKind.EqualsToken && parent.getLeft() === cur) return true;
  }
  if (Node.isPrefixUnaryExpression(parent) && parent.getOperatorToken() === SyntaxKind.ExclamationToken) return true;
  if (Node.isTypeOfExpression(parent)) return true;
  if (Node.isConditionalExpression(parent) && parent.getCondition() === cur) return true;
  if (Node.isIfStatement(parent) && parent.getExpression() === cur) return true;
  if (Node.isPropertyAccessExpression(parent) && parent.getExpression() === cur && parent.hasQuestionDotToken()) return true;
  return false;
}

// Unguarded process.env reads inside `node` (including `node` itself).
export function unguardedEnvReads(node: Node): { name: string; node: Node }[] {
  const out: { name: string; node: Node }[] = [];
  const consider = (n: Node) => {
    const name = envVarName(n);
    if (name && !BUILT_IN_ENV_VARS.has(name) && !isGuarded(n)) out.push({ name, node: n });
  };
  consider(node);
  node.forEachDescendant((d) => consider(d));
  return out;
}

const FUNCTION_KINDS = new Set([
  SyntaxKind.FunctionDeclaration, SyntaxKind.FunctionExpression, SyntaxKind.ArrowFunction, SyntaxKind.MethodDeclaration,
  SyntaxKind.Constructor, SyntaxKind.GetAccessor, SyntaxKind.SetAccessor,
]);

export function enclosingFunction(node: Node): Node | undefined {
  return node.getFirstAncestor((a) => FUNCTION_KINDS.has(a.getKind()));
}

// Code that runs as soon as the module is imported.
export function isModuleScope(node: Node): boolean {
  return !enclosingFunction(node) && !node.getFirstAncestor((a) => Node.isClassDeclaration(a) || Node.isClassExpression(a));
}

export function hasDirective(sf: SourceFile, directive: "use client" | "use server"): boolean {
  for (const st of sf.getStatements()) {
    if (!Node.isExpressionStatement(st)) break;
    const expr = st.getExpression();
    if (!Node.isStringLiteral(expr)) break; // directives only come before other statements
    if (expr.getLiteralValue() === directive) return true;
  }
  return false;
}

// local name -> { module, imported } for every value import ("default" for default imports).
export function importMap(sf: SourceFile): Map<string, { module: string; imported: string }> {
  const m = new Map<string, { module: string; imported: string }>();
  for (const d of sf.getImportDeclarations()) {
    if (d.isTypeOnly()) continue;
    const mod = d.getModuleSpecifierValue();
    const def = d.getDefaultImport();
    if (def) m.set(def.getText(), { module: mod, imported: "default" });
    const ns = d.getNamespaceImport();
    if (ns) m.set(ns.getText(), { module: mod, imported: "*" });
    for (const s of d.getNamedImports()) {
      if (s.isTypeOnly()) continue;
      m.set((s.getAliasNode() ?? s.getNameNode()).getText(), { module: mod, imported: s.getName() });
    }
  }
  return m;
}

// Value of `export const name = "..."` (string, number or boolean literal text), if present.
export function exportedConst(sf: SourceFile, name: string): string | null {
  for (const vs of sf.getVariableStatements()) {
    if (!vs.isExported()) continue;
    for (const d of vs.getDeclarations()) {
      if (d.getName() !== name) continue;
      const init = d.getInitializer();
      if (!init) return null;
      if (Node.isStringLiteral(init) || Node.isNoSubstitutionTemplateLiteral(init)) return init.getLiteralValue();
      return init.getText();
    }
  }
  return null;
}

// Calls to cookies(), headers() or draftMode() imported from next/headers.
export function nextHeadersCalls(sf: SourceFile): CallExpression[] {
  const imports = importMap(sf);
  const names = new Set([...imports].filter(([, v]) => v.module === "next/headers" && ["cookies", "headers", "draftMode"].includes(v.imported)).map(([k]) => k));
  if (names.size === 0) return [];
  return sf.getDescendantsOfKind(SyntaxKind.CallExpression).filter((c) => names.has(c.getExpression().getText()));
}

// The page/layout's default export function, if it is declared in this file.
export function defaultExportFunction(sf: SourceFile): Node | undefined {
  for (const fn of sf.getFunctions()) if (fn.isDefaultExport()) return fn;
  const assign = sf.getExportAssignments().find((e) => !e.isExportEquals());
  if (assign) {
    const expr = assign.getExpression();
    if (Node.isArrowFunction(expr) || Node.isFunctionExpression(expr)) return expr;
    if (Node.isIdentifier(expr)) {
      const name = expr.getText();
      const fn = sf.getFunction(name);
      if (fn) return fn;
      const init = sf.getVariableDeclaration(name)?.getInitializer();
      if (init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init))) return init;
    }
  }
  return undefined;
}

// Whether the route segment opts into rendering on every request, so nothing in it runs at build time.
export function isForcedDynamic(sf: SourceFile): boolean {
  const dyn = exportedConst(sf, "dynamic");
  if (dyn === "force-dynamic") return true;
  const reval = exportedConst(sf, "revalidate");
  if (reval === "0") return true;
  if (nextHeadersCalls(sf).length > 0) return true;
  return false;
}

// Every module specifier the file loads at runtime: import/export ... from, import(), require().
// Type-only imports are skipped because they disappear when the code is compiled.
export function importSpecifiers(sf: SourceFile): { spec: string; line: number }[] {
  const out: { spec: string; line: number }[] = [];
  for (const d of sf.getImportDeclarations()) {
    if (d.isTypeOnly()) continue;
    const named = d.getNamedImports();
    if (!d.getDefaultImport() && !d.getNamespaceImport() && named.length > 0 && named.every((n) => n.isTypeOnly())) continue;
    out.push({ spec: d.getModuleSpecifierValue(), line: d.getStartLineNumber() });
  }
  for (const d of sf.getExportDeclarations()) {
    const spec = d.getModuleSpecifierValue();
    if (spec && !d.isTypeOnly()) out.push({ spec, line: d.getStartLineNumber() });
  }
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    const isDynamicImport = callee.getKind() === SyntaxKind.ImportKeyword;
    const isRequire = Node.isIdentifier(callee) && callee.getText() === "require";
    const arg = call.getArguments()[0];
    if ((isDynamicImport || isRequire) && arg && (Node.isStringLiteral(arg) || Node.isNoSubstitutionTemplateLiteral(arg))) {
      out.push({ spec: arg.getLiteralValue(), line: call.getStartLineNumber() });
    }
  }
  return out;
}

export function lineOf(node: Node): number {
  return node.getStartLineNumber();
}
