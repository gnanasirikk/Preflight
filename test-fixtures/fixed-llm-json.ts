import Groq from "groq-sdk";
export async function parseIt(completion: string) {
  const cleaned = completion.replace(/```json|```/g, "").trim();
  const result = JSON.parse(cleaned);
  return result;
}
