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
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "GROQ_API_KEY is not set on the server." }, { status: 503 });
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
Do not wrap the JSON in markdown.`;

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
      return NextResponse.json({ error: `Groq API error (${res.status}).` }, { status: 502 });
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
    });
  } catch (err) {
    console.error("Preflight explain: Groq request failed", err);
    return NextResponse.json({ error: "Could not reach the explanation service." }, { status: 502 });
  }
}
