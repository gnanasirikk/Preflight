// build-time-env-crash: an environment variable that the build itself needs, read with no
// fallback. `next build` loads next.config and every module it prerenders; if the variable is not
// set in Vercel, the value is undefined and a constructor or validator throws, stopping the build
// ("supabaseUrl is required", "Invalid URL", "Invalid environment variables").
import { Node, SourceFile, SyntaxKind } from "ts-morph";
import { ProjectContext } from "../context";
import { BUILT_IN_ENV_VARS, enclosingFunction, envVarName, importMap, isGuarded, isModuleScope, outermostSameValue, unguardedEnvReads } from "../ast";
import { Finding } from "../types";

// SDK clients that throw when created with a missing key or URL. `envDefault` is the variable the
// client reads by itself when no key is passed.
const THROWING_CLIENTS: { module: string; exports: string[]; envDefault?: string }[] = [
  { module: "openai", exports: ["default", "OpenAI", "AzureOpenAI"], envDefault: "OPENAI_API_KEY" },
  { module: "@anthropic-ai/sdk", exports: ["default", "Anthropic"], envDefault: "ANTHROPIC_API_KEY" },
  { module: "groq-sdk", exports: ["default", "Groq"], envDefault: "GROQ_API_KEY" },
  { module: "resend", exports: ["Resend"], envDefault: "RESEND_API_KEY" },
  { module: "@pinecone-database/pinecone", exports: ["Pinecone"], envDefault: "PINECONE_API_KEY" },
  { module: "razorpay", exports: ["default"] },
  { module: "@supabase/supabase-js", exports: ["createClient"] },
  { module: "@supabase/ssr", exports: ["createBrowserClient", "createServerClient"] },
  { module: "@sanity/client", exports: ["createClient"] },
  { module: "next-sanity", exports: ["createClient"] },
  { module: "@neondatabase/serverless", exports: ["neon"] },
];

const T3_ENV_MODULES = new Set(["@t3-oss/env-nextjs", "@t3-oss/env-core"]);

// Unguarded env reads in `node`, following identifiers to module-level constants
// (const url = process.env.SUPABASE_URL!; createClient(url, key)).
function envReadsIn(sf: SourceFile, node: Node): string[] {
  const names = new Set(unguardedEnvReads(node).map((r) => r.name));
  for (const id of [node, ...node.getDescendants()].filter((n) => Node.isIdentifier(n))) {
    const decl = sf.getVariableDeclaration(id.getText());
    if (!decl || !isModuleScope(decl) || decl.getNameNode() === id) continue;
    const init = decl.getInitializer();
    if (init) for (const r of unguardedEnvReads(init)) names.add(r.name);
  }
  return [...names];
}

// process.env.X, process.env.X!, (process.env.X as string) -> the env read inside, else null
function bareEnvRead(n: Node): Node | null {
  let cur = n;
  while (Node.isNonNullExpression(cur) || Node.isAsExpression(cur) || Node.isParenthesizedExpression(cur) || Node.isSatisfiesExpression(cur)) cur = cur.getExpression();
  const name = envVarName(cur);
  return name && !BUILT_IN_ENV_VARS.has(name) ? cur : null;
}

// Functions Next.js calls during `next build` to find or prerender pages.
const BUILD_ENTRY_FUNCTIONS = new Set(["generateStaticParams", "getStaticProps", "getStaticPaths"]);
const MAX_CALL_DEPTH = 3;

type FnNode = Node;
function functionNamed(sf: SourceFile, name: string): FnNode | undefined {
  const fn = sf.getFunction(name);
  if (fn) return fn;
  const init = sf.getVariableDeclaration(name)?.getInitializer();
  return init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init)) ? init : undefined;
}

// Functions that run during the build because generateStaticParams/getStaticProps/getStaticPaths
// call them (directly, or up to MAX_CALL_DEPTH calls away, across local imports).
// Maps each file to its build-time functions and the entry that reaches them.
function buildTimeFunctions(ctx: ProjectContext): Map<string, Map<FnNode, string>> {
  const out = new Map<string, Map<FnNode, string>>();
  const add = (rel: string, fn: FnNode, via: string) => {
    const m = out.get(rel) ?? new Map<FnNode, string>();
    out.set(rel, m);
    if (m.has(fn)) return false;
    m.set(fn, via);
    return true;
  };
  const queue: { rel: string; fn: FnNode; via: string; depth: number }[] = [];
  for (const rel of ctx.codeFiles) {
    const text = ctx.read(rel) ?? "";
    if (![...BUILD_ENTRY_FUNCTIONS].some((n) => text.includes(n))) continue;
    const sf = ctx.sourceFile(rel);
    if (!sf) continue;
    for (const name of BUILD_ENTRY_FUNCTIONS) {
      const fn = functionNamed(sf, name);
      if (fn && add(rel, fn, `${name} in ${rel}`)) queue.push({ rel, fn, via: `${name} in ${rel}`, depth: 0 });
    }
  }
  while (queue.length) {
    const { rel, fn, via, depth } = queue.shift()!;
    if (depth >= MAX_CALL_DEPTH) continue;
    const sf = ctx.sourceFile(rel)!;
    const imports = importMap(sf);
    for (const call of fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const callee = call.getExpression();
      if (!Node.isIdentifier(callee)) continue;
      const name = callee.getText();
      const local = functionNamed(sf, name);
      if (local) {
        if (add(rel, local, via)) queue.push({ rel, fn: local, via, depth: depth + 1 });
        continue;
      }
      const imp = imports.get(name);
      const target = imp && imp.imported !== "*" ? ctx.resolveLocal(rel, imp.module) : null;
      const tsf = target ? ctx.sourceFile(target) : null;
      const tfn = !tsf || !imp ? undefined : imp.imported === "default" ? tsf.getFunctions().find((f) => f.isDefaultExport()) : functionNamed(tsf, imp.imported);
      if (target && tfn && add(target, tfn, via)) queue.push({ rel: target, fn: tfn, via, depth: depth + 1 });
    }
  }
  return out;
}

function checkSdkClients(ctx: ProjectContext, rel: string, sf: SourceFile, buildFns: Map<FnNode, string> | undefined): Finding[] {
  const imports = importMap(sf);
  const findings: Finding[] = [];
  const calls = [...sf.getDescendantsOfKind(SyntaxKind.NewExpression), ...sf.getDescendantsOfKind(SyntaxKind.CallExpression)];
  for (const call of calls) {
    // At the top of the module, or inside a function the build calls.
    let via: string | undefined;
    if (!isModuleScope(call)) {
      for (let fn = enclosingFunction(call); fn && !via; fn = enclosingFunction(fn)) via = buildFns?.get(fn);
      if (!via) continue;
    }
    const callee = call.getExpression().getText();
    const imp = imports.get(callee);
    const client = imp && THROWING_CLIENTS.find((c) => c.module === imp.module && c.exports.includes(imp.imported));
    if (!client) continue;
    const args = call.getArguments();
    let vars = args.flatMap((a) => envReadsIn(sf, a));
    if (vars.length === 0 && client.envDefault) {
      const first = args[0];
      const passesKey = first && (!Node.isObjectLiteralExpression(first) || first.getProperty("apiKey"));
      if (!passesKey) vars = [client.envDefault];
    }
    if (vars.length === 0) continue;
    const list = [...new Set(vars)].join(", ");
    findings.push({
      patternId: "build-time-env-crash",
      filePath: rel,
      lineNumber: call.getStartLineNumber(),
      severity: "HIGH",
      title: `${Node.isNewExpression(call) ? `new ${callee}()` : `${callee}()`} runs ${via ? "during the build" : "at import time"} with ${list}`,
      description: `${rel} creates a ${imp!.module} client ${via ? `in code that ${via} calls` : "at the top level of the module"}, using ${list} with no fallback. ${via ? "Next.js runs that function during next build" : "Next.js imports this module while building"}, so if ${list} ${vars.length > 1 ? "are" : "is"} not set in Vercel for this environment the client throws and the build stops (for example "supabaseUrl is required" or "The ${client.envDefault ?? "API key"} environment variable is missing"). Set ${list} in Vercel (Project Settings → Environment Variables)${via ? " for every environment that builds, or return no params when they are missing so pages are rendered on first request instead" : ", and create the client inside the function that uses it, or lazily on first use"}.`,
    });
  }
  return findings;
}

function checkEnvSchemas(rel: string, sf: SourceFile): Finding[] {
  const imports = importMap(sf);
  const findings: Finding[] = [];
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (!isModuleScope(call)) continue;
    const calleeNode = call.getExpression();
    const imp = imports.get(calleeNode.getText());

    // createEnv({ server: {...}, client: {...} }) from @t3-oss/env-*
    if (imp && T3_ENV_MODULES.has(imp.module) && imp.imported === "createEnv") {
      const arg = call.getArguments()[0];
      if (!arg || !Node.isObjectLiteralExpression(arg)) continue;
      // skipValidation: !!process.env.SKIP_ENV_VALIDATION only skips if that variable is set in
      // Vercel, which it usually is not; a literal or a Vercel built-in (CI, VERCEL...) does skip.
      const skip = arg.getProperty("skipValidation");
      let skipNote = "";
      if (skip) {
        const init = Node.isPropertyAssignment(skip) ? skip.getInitializer() : undefined;
        const custom = init ? unguardedEnvReads(init).map((r) => r.name).concat(init.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression).map(envVarName).filter((n): n is string => !!n)) : [];
        const ownVars = [...new Set(custom)].filter((n) => !BUILT_IN_ENV_VARS.has(n));
        if (!init || ownVars.length === 0 || custom.some((n) => BUILT_IN_ENV_VARS.has(n))) continue;
        skipNote = ` (skipValidation only applies when ${ownVars.join(" / ")} is set, which Vercel does not do by itself)`;
      }
      const required: string[] = [];
      for (const section of ["server", "client", "shared"]) {
        const p = arg.getProperty(section);
        const obj = p && Node.isPropertyAssignment(p) ? p.getInitializer() : undefined;
        if (!obj || !Node.isObjectLiteralExpression(obj)) continue;
        for (const prop of obj.getProperties()) {
          if (!Node.isPropertyAssignment(prop)) continue;
          const t = prop.getInitializer()?.getText() ?? "";
          if (!/\.(optional|default|nullish|catch)\s*\(/.test(t)) required.push(prop.getName());
        }
      }
      if (required.length === 0) continue;
      findings.push({
        patternId: "build-time-env-crash",
        filePath: rel,
        lineNumber: call.getStartLineNumber(),
        severity: "HIGH",
        title: `Env validation requires ${required.length} variable${required.length > 1 ? "s" : ""} at build time`,
        description: `${rel} validates environment variables with createEnv when the module loads, and ${required.join(", ")} ${required.length > 1 ? "are" : "is"} required${skipNote}. Next.js loads this during the build, so if any of them is missing in Vercel the build stops with "Invalid environment variables". Set all of them in Vercel (Project Settings → Environment Variables) for every environment that builds, or add skipValidation for builds that don't need them (for example skipValidation: !!process.env.SKIP_ENV_VALIDATION).`,
      });
      continue;
    }

    // schema.parse(process.env) with zod or similar
    if (Node.isPropertyAccessExpression(calleeNode) && calleeNode.getName() === "parse") {
      const arg = call.getArguments()[0];
      if (arg && arg.getText().replace(/\s/g, "") === "process.env") {
        findings.push({
          patternId: "build-time-env-crash",
          filePath: rel,
          lineNumber: call.getStartLineNumber(),
          severity: "HIGH",
          title: "process.env is validated when the module loads",
          description: `${rel} calls ${calleeNode.getText()}(process.env) at the top level, which throws if a required variable is missing. Next.js loads this module during the build, so a variable that is not set in Vercel stops the build. Set every required variable in Vercel, or validate inside the code that needs the values.`,
        });
      }
    }
  }
  return findings;
}

// Uses of an env value in next.config that throw when it is undefined:
// new URL(x), x.split(...), JSON.parse(x), new URL(`${x}/...`).
function crashesWhenUndefined(read: Node): boolean {
  const v = outermostSameValue(read);
  const parent = v.getParent();
  if (!parent) return false;
  if (Node.isPropertyAccessExpression(parent) && parent.getExpression() === v && !parent.hasQuestionDotToken()) return true;
  if (Node.isElementAccessExpression(parent) && parent.getExpression() === v && !parent.hasQuestionDotToken()) return true;
  const inUrl = (n: Node) => {
    const p = n.getParent();
    return !!p && Node.isNewExpression(p) && p.getExpression().getText() === "URL" && p.getArguments().includes(n as never);
  };
  if (inUrl(v)) return true;
  if (Node.isCallExpression(parent) && parent.getExpression().getText() === "JSON.parse") return true;
  if (Node.isTemplateSpan(parent)) {
    const tpl = parent.getParent();
    if (tpl && Node.isTemplateExpression(tpl) && inUrl(outermostSameValue(tpl))) return true;
  }
  return false;
}

function checkNextConfig(ctx: ProjectContext): Finding[] {
  const rel = ctx.nextConfigPath;
  const sf = rel ? ctx.sourceFile(rel) : null;
  if (!rel || !sf) return [];
  const findings: Finding[] = [];
  const seen = new Set<string>();
  const reads = unguardedEnvReads(sf);
  // follow `const base = process.env.X` used later in new URL(base)
  for (const decl of sf.getVariableDeclarations()) {
    const init = decl.getInitializer();
    const read = init ? bareEnvRead(init) : null;
    if (!read) continue;
    const name = envVarName(read)!;
    for (const ref of sf.getDescendantsOfKind(SyntaxKind.Identifier)) {
      if (ref.getText() === decl.getName() && ref !== decl.getNameNode() && !isGuarded(ref)) reads.push({ name, node: ref });
    }
  }
  for (const { name, node } of reads) {
    if (seen.has(name) || !crashesWhenUndefined(node)) continue;
    seen.add(name);
    findings.push({
      patternId: "build-time-env-crash",
      filePath: rel,
      lineNumber: node.getStartLineNumber(),
      severity: "HIGH",
      title: `${rel} crashes if ${name} is not set`,
      description: `${rel} uses process.env.${name} with no default in a way that throws when it is undefined (${node.getParent()?.getText().slice(0, 60)}). next.config runs at the start of the build, so if ${name} is not set in Vercel the build stops (for example "TypeError: Invalid URL", input: 'undefined'). Set ${name} in Vercel, and give it a default (process.env.${name} ?? "...") or fail with a clear message that names the variable.`,
    });
  }
  return findings;
}

export function detectBuildTimeEnvCrash(ctx: ProjectContext): Finding[] {
  const findings: Finding[] = [...checkNextConfig(ctx)];
  const buildFns = buildTimeFunctions(ctx);
  for (const rel of ctx.codeFiles) {
    if (rel === ctx.nextConfigPath) continue;
    const sf = ctx.sourceFile(rel);
    if (!sf) continue;
    const text = sf.getFullText();
    if (!text.includes("process.env") && !/\bnew (OpenAI|AzureOpenAI|Anthropic|Groq|Resend|Pinecone)\b/.test(text)) continue;
    findings.push(...checkSdkClients(ctx, rel, sf, buildFns.get(rel)), ...checkEnvSchemas(rel, sf));
  }
  return findings;
}
