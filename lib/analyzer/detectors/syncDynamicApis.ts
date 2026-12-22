// sync-dynamic-apis: from Next.js 15, params, searchParams, cookies(), headers() and draftMode()
// are asynchronous. Next.js 15 still allows synchronous access with a warning; Next.js 16 removed
// it. Typing params as a plain object (not a Promise) fails `next build`'s type check from 15 on.
import { Node, SourceFile, SyntaxKind } from "ts-morph";
import { ProjectContext, appFileKind } from "../context";
import { defaultExportFunction, nextHeadersCalls } from "../ast";
import { Finding, Severity } from "../types";

const PROP_NAMES = ["params", "searchParams"];
const ROUTE_FILES = new Set(["page", "layout", "default", "template", "route", "not-found"]);
const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

// The functions Next.js calls with { params, searchParams }: the default export, generateMetadata,
// and in route.ts the HTTP method handlers (second argument).
function propReceivers(sf: SourceFile, kind: string): { fn: Node; paramIndex: number }[] {
  const out: { fn: Node; paramIndex: number }[] = [];
  const def = defaultExportFunction(sf);
  if (def && kind !== "route") out.push({ fn: def, paramIndex: 0 });
  for (const f of sf.getFunctions()) {
    const n = f.getName() ?? "";
    if (n === "generateMetadata" || n === "generateViewport") out.push({ fn: f, paramIndex: 0 });
    if (kind === "route" && HTTP_METHODS.has(n)) out.push({ fn: f, paramIndex: 1 });
  }
  for (const d of sf.getVariableDeclarations()) {
    const init = d.getInitializer();
    if (!init || !(Node.isArrowFunction(init) || Node.isFunctionExpression(init))) continue;
    if (d.getName() === "generateMetadata") out.push({ fn: init, paramIndex: 0 });
    if (kind === "route" && HTTP_METHODS.has(d.getName())) out.push({ fn: init, paramIndex: 1 });
  }
  return out;
}

function paramsOf(fn: Node): Node[] {
  return Node.isFunctionDeclaration(fn) || Node.isArrowFunction(fn) || Node.isFunctionExpression(fn) ? fn.getParameters() : [];
}

// The type node for `params`/`searchParams` in the parameter's annotation (inline or a local type/interface).
function propTypes(sf: SourceFile, param: Node): { name: string; type: Node }[] {
  if (!Node.isParameterDeclaration(param)) return [];
  let typeNode = param.getTypeNode();
  if (typeNode && Node.isTypeReference(typeNode)) {
    const ref = typeNode.getTypeName().getText();
    const alias = sf.getTypeAlias(ref)?.getTypeNode();
    const iface = sf.getInterface(ref);
    if (alias) typeNode = alias;
    else if (iface) {
      return iface.getProperties().filter((p) => PROP_NAMES.includes(p.getName()) && p.getTypeNode()).map((p) => ({ name: p.getName(), type: p.getTypeNode()! }));
    }
  }
  if (!typeNode || !Node.isTypeLiteral(typeNode)) return [];
  return typeNode.getProperties().filter((p) => PROP_NAMES.includes(p.getName()) && p.getTypeNode()).map((p) => ({ name: p.getName(), type: p.getTypeNode()! }));
}

// Local names that hold the (still unawaited) params/searchParams values inside fn.
function propBindings(param: Node): { local: string; prop: string; viaProps?: string }[] {
  if (!Node.isParameterDeclaration(param)) return [];
  const nameNode = param.getNameNode();
  if (Node.isObjectBindingPattern(nameNode)) {
    return nameNode.getElements()
      .filter((e) => PROP_NAMES.includes(e.getPropertyNameNode()?.getText() ?? e.getName()))
      .map((e) => ({ local: e.getName(), prop: e.getPropertyNameNode()?.getText() ?? e.getName() }));
  }
  if (Node.isIdentifier(nameNode)) return PROP_NAMES.map((p) => ({ local: p, prop: p, viaProps: nameNode.getText() }));
  return [];
}

// Is this use of the promise synchronous? (x.slug, const { slug } = x, x["slug"])
function isSyncUse(expr: Node): boolean {
  const p = expr.getParent();
  if (!p) return false;
  if (Node.isPropertyAccessExpression(p) && p.getExpression() === expr) return p.getName() !== "then" && p.getName() !== "catch" && p.getName() !== "finally";
  if (Node.isElementAccessExpression(p) && p.getExpression() === expr) return true;
  if (Node.isVariableDeclaration(p) && p.getInitializer() === expr && Node.isObjectBindingPattern(p.getNameNode())) return true;
  return false;
}

export function detectSyncDynamicApis(ctx: ProjectContext): Finding[] {
  const major = ctx.nextMajor;
  if (major == null || major < 15) return [];
  // Next.js 15 still allows synchronous access (with a warning). Next.js 16 removed it, but a build
  // with it still succeeds: the page gets undefined values at run time (seen in our dataset). The
  // plain-object type annotation fails next build's type check on Next.js 15.
  const syncSeverity: Severity = major >= 16 ? "MEDIUM" : "LOW";
  const checkTypes = major === 15;
  const typeCheckOff = /ignoreBuildErrors\s*:\s*true/.test(ctx.nextConfigText);
  const findings: Finding[] = [];

  for (const rel of ctx.codeFiles) {
    const sf = ctx.sourceFile(rel);
    if (!sf) continue;
    const kind = appFileKind(rel);

    if (kind && ROUTE_FILES.has(kind)) {
      let typeHit: { line: number; name: string } | null = null;
      let syncHit: { line: number; text: string } | null = null;
      for (const { fn, paramIndex } of propReceivers(sf, kind)) {
        const param = paramsOf(fn)[paramIndex];
        if (!param) continue;
        if (checkTypes && /\.tsx?$/.test(rel) && !typeCheckOff) {
          for (const { name, type } of propTypes(sf, param)) {
            if (!/^Promise\s*</.test(type.getText()) && !typeHit) typeHit = { line: type.getStartLineNumber(), name };
          }
        }
        for (const b of propBindings(param)) {
          for (const id of fn.getDescendantsOfKind(SyntaxKind.Identifier)) {
            if (syncHit) break;
            if (b.viaProps) {
              // props.params.slug
              const pa = id.getParent();
              if (id.getText() === b.viaProps && pa && Node.isPropertyAccessExpression(pa) && pa.getName() === b.prop && pa.getExpression() === id && isSyncUse(pa)) {
                syncHit = { line: pa.getStartLineNumber(), text: pa.getParent()!.getText().slice(0, 50) };
              }
            } else if (id.getText() === b.local && !Node.isBindingElement(id.getParent()) && isSyncUse(id)) {
              syncHit = { line: id.getStartLineNumber(), text: id.getParent()!.getText().slice(0, 50) };
            }
          }
        }
      }
      if (typeHit) {
        findings.push({
          patternId: "sync-dynamic-apis",
          filePath: rel,
          lineNumber: typeHit.line,
          severity: "HIGH",
          title: `${typeHit.name} is typed as a plain object, not a Promise`,
          description: `This project uses Next.js ${ctx.nextVersion}, where ${typeHit.name} is a Promise. ${rel} types it as a plain object, so next build's type check fails ("Type ... does not satisfy the constraint ..."). Type it as Promise<{ ... }> and read it with await (const { slug } = await ${typeHit.name}).`,
        });
      }
      if (syncHit) {
        findings.push({
          patternId: "sync-dynamic-apis",
          filePath: rel,
          lineNumber: syncHit.line,
          severity: syncSeverity,
          title: "params / searchParams read without await",
          description: `This project uses Next.js ${ctx.nextVersion}, where params and searchParams are Promises, but ${rel} reads them directly (${syncHit.text}). ${major >= 16 ? "Next.js 16 removed synchronous access: the deploy succeeds, but the values are undefined, so the page breaks when it is opened" : "Next.js 15 still allows this with a warning, but it breaks when you upgrade to 16"}. Make the function async and await the value (const { slug } = await params); in a client component use React.use(params).`,
        });
      }
    }

    // cookies().get(...), headers().get(...) without await, anywhere in server code
    for (const call of nextHeadersCalls(sf)) {
      const p = call.getParent();
      if (p && Node.isPropertyAccessExpression(p) && p.getExpression() === call) {
        findings.push({
          patternId: "sync-dynamic-apis",
          filePath: rel,
          lineNumber: call.getStartLineNumber(),
          severity: syncSeverity,
          title: `${call.getExpression().getText()}() used without await`,
          description: `This project uses Next.js ${ctx.nextVersion}, where ${call.getExpression().getText()}() returns a Promise, but ${rel} uses the result directly (${p.getText().slice(0, 50)}). ${major >= 16 ? "Next.js 16 removed synchronous access, so this throws when the code runs" : "Next.js 15 still allows this with a warning, but it breaks on Next.js 16"}. Use (await ${call.getExpression().getText()}()).${p.getName()}(...) inside an async function.`,
        });
        break;
      }
    }
  }
  return findings;
}
