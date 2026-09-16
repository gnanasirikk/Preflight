import Anthropic from "@anthropic-ai/sdk";

const anthropic = new Anthropic();

export async function POST() {
  const result = await anthropic.messages.create({ /* ... */ });
  return Response.json(result);
}
