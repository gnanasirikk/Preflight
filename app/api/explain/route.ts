import { NextRequest, NextResponse } from "next/server";
import { TAXONOMY } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Removes ```json fences that LLMs sometimes add around their JSON.
function stripFences(text: string): string {
  return text.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
}

export async function POST(request: NextRequest) {
  if (!request.cookies.get("github_access_token")?.value) {
    return NextResponse.json({ error: "Not authenticated with GitHub" }, { status: 401 });
  }
  let f: { patternId?: string; title?: string; description?: string; filePath?: string; lineNumber?: number; severity?: string };
  try {
    f = await request.json();
  } catch {
    return NextResponse.json({ error: "Body must be valid JSON." }, { status: 400 });
  }
  if (!f.patternId || !f.title) {
    return NextResponse.json({ error: "patternId and title are required." }, { status: 400 });
  }

  const known = (TAXONOMY as Record<string, { why: string; fix: string } | undefined>)[f.patternId];
  // When the model is unavailable, answer with the verified TAXONOMY.md text instead of an error.
  const fallback = (reason: string) =>
    known
      ? NextResponse.json({ explanation: known.why, fix: known.fix, source: "taxonomy" })
      : NextResponse.json({ error: reason }, { status: 503 });

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    console.warn("Preflight explain: GROQ_API_KEY is not set; using the taxonomy text.");
    return fallback("Explanations are unavailable right now. Try again later.");
  }
  const prompt = `You are helping a developer fix a deployment problem found by a static analysis tool before they deploy a Next.js app to Vercel.

Finding:
- Pattern: ${f.patternId}
- Severity: ${f.severity}
- File: ${f.filePath}:${f.lineNumber}
- Title: ${f.title}
- Details: ${f.description}
${known ? `\nVerified background (use this, do not contradict it):\n- Why it fails: ${known.why}\n- Standard fix: ${known.fix}\n` : ""}
Reply with ONLY a JSON object with exactly these keys:
{"explanation": "2-3 short sentences in plain language on why this breaks the deployment", "fix": "the exact, actionable fix, with a small code snippet if useful"}
Formatting inside the strings: wrap file names, commands and short code in single backticks (\`like-this\`). Put any multi-line code, or any JSON or config snippet, in a fenced block on its own lines (three backticks, a language name, a newline, the code, a newline, three backticks), with real line breaks and indentation. Keep the explanation free of code blocks.
Do not wrap the JSON object itself in markdown.`;

  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
        temperature: 0.2,
        reasoning_effort: "low",
        max_tokens: 1500,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: prompt }],
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      console.error(`Preflight explain: Groq API error ${res.status}`);
      return fallback(res.status === 429 ? "Too many explanation requests. Wait a moment and try again." : "The explanation service had a problem. Try again.");
    }
    const data = await res.json();
    const raw: string = data.choices?.[0]?.message?.content ?? "";
    let parsed: { explanation?: string; fix?: string };
    try {
      parsed = JSON.parse(stripFences(raw));
    } catch {
      // Model did not return JSON: fall back to the verified taxonomy text.
      parsed = { explanation: known?.why ?? raw, fix: known?.fix ?? "" };
    }
    return NextResponse.json({
      explanation: parsed.explanation ?? known?.why ?? "",
      fix: parsed.fix ?? known?.fix ?? "",
      source: "model",
    });
  } catch (err) {
    console.error("Preflight explain: Groq request failed", err);
    return fallback("Could not reach the explanation service. Try again.");
  }
}
