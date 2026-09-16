import Anthropic from "@anthropic-ai/sdk";

export async function POST() {
  const anthropic = new Anthropic();
  const result = await anthropic.messages.create({ /* ... */ });
  return Response.json(result);
}
