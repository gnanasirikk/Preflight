import * as fs from "fs";
import * as path from "path";
import { Node, Project, SourceFile, SyntaxKind } from "ts-morph";

interface Finding {
  patternId: string;
  filePath: string;
  lineNumber: number;
  severity: "LOW" | "MEDIUM" | "HIGH";
  title: string;
  description: string;
}

const BROWSER_GLOBALS = new Set(["window", "document", "localStorage"]);

// Files in the App Router are Server Components unless they start with "use client".
// error.tsx and global-error.tsx must be client files, so a missing directive there is a different bug.
function isAppRouterServerFile(relPath: string): boolean {
  const p = relPath.replace(/\\/g, "/");
  if (!/(^|\/)app\//.test(p)) return false;
  if (!/\.(tsx|ts|jsx|js)$/.test(p) || /\.d\.ts$/.test(p)) return false;
  return !/(^|\/)(global-)?error\.(tsx|ts|jsx|js)$/.test(p);
}

function hasUseClientDirective(sf: SourceFile): boolean {
  for (const st of sf.getStatements()) {
    if (!Node.isExpressionStatement(st)) break;
    const expr = st.getExpression();
    if (!Node.isStringLiteral(expr)) break; // directives only appear before any other statement
    if (expr.getLiteralValue() === "use client") return true;
  }
  return false;
}

// Names the file declares itself (const document = ..., function f(window), imports),
// which shadow the browser globals and are safe.
function locallyDeclaredNames(sf: SourceFile): Set<string> {
  const names = new Set<string>();
  const add = (n: Node | undefined) => { if (n && Node.isIdentifier(n)) names.add(n.getText()); };
  for (const d of sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) add(d.getNameNode());
  for (const d of sf.getDescendantsOfKind(SyntaxKind.BindingElement)) add(d.getNameNode());
  for (const d of sf.getDescendantsOfKind(SyntaxKind.Parameter)) add(d.getNameNode());
  for (const d of sf.getDescendantsOfKind(SyntaxKind.FunctionDeclaration)) add(d.getNameNode());
  for (const d of sf.getDescendantsOfKind(SyntaxKind.ClassDeclaration)) add(d.getNameNode());
  for (const d of sf.getDescendantsOfKind(SyntaxKind.ImportSpecifier)) add(d.getAliasNode() ?? d.getNameNode());
  for (const d of sf.getDescendantsOfKind(SyntaxKind.ImportClause)) add(d.getDefaultImport());
  for (const d of sf.getDescendantsOfKind(SyntaxKind.NamespaceImport)) add(d.getNameNode());
  return names;
}

// `relPath` is the file's path inside the repo (used to tell whether it is in app/);
// defaults to the source file's own path.
export function detectBrowserApiInServerComponent(sourceFile: SourceFile, relPath?: string): Finding[] {
  const filePath = relPath ?? sourceFile.getFilePath();
  if (!isAppRouterServerFile(filePath) || hasUseClientDirective(sourceFile)) return [];

  const declared = locallyDeclaredNames(sourceFile);
  // A file that checks `typeof window` is guarding its browser-only code.
  const guarded = new Set(
    sourceFile.getDescendantsOfKind(SyntaxKind.TypeOfExpression).map((t) => t.getExpression().getText())
  );

  const used = new Map<string, number>(); // name -> first line
  for (const id of sourceFile.getDescendantsOfKind(SyntaxKind.Identifier)) {
    const name = id.getText();
    if (!BROWSER_GLOBALS.has(name) || declared.has(name) || guarded.has(name) || used.has(name)) continue;
    const parent = id.getParent();
    if (Node.isPropertyAccessExpression(parent) && parent.getNameNode() === id) continue; // foo.document
    if (Node.isPropertyAssignment(parent) && parent.getNameNode() === id) continue; // { document: x }
    if (Node.isPropertySignature(parent) || Node.isPropertyDeclaration(parent) || Node.isMethodDeclaration(parent)) continue;
    if (Node.isJsxAttribute(parent)) continue;
    if (id.getFirstAncestor((a) => Node.isTypeNode(a))) continue; // type positions
    used.set(name, id.getStartLineNumber());
  }
  if (used.size === 0) return [];

  const names = [...used.keys()];
  return [{
    patternId: "browser-api-in-server-component",
    filePath,
    lineNumber: Math.min(...used.values()),
    severity: "HIGH",
    title: `Browser API in a Server Component (${names.join(", ")})`,
    description: `This App Router file has no "use client" directive, so it runs on the server, where ${names.join(", ")} ${names.length === 1 ? "does" : "do"} not exist. Rendering it throws "${names[0]} is not defined" during the build or on the first request. Add "use client" at the top and move the browser code into useEffect, or move it into a separate client component.`,
  }];
}

// Runs the detector on every .ts/.tsx file of a fixture project.
export function runTest(projectRoot: string) {
  const project = new Project({ compilerOptions: { jsx: 4 } });
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(tsx?|jsx?)$/.test(e.name) ? [path.join(dir, e.name)] : []
    );
  const findings = walk(projectRoot).flatMap((abs) =>
    detectBrowserApiInServerComponent(project.addSourceFileAtPath(abs), path.relative(projectRoot, abs))
  );
  const out = findings;
  console.log(JSON.stringify(out, null, 2));
  return out;
}
