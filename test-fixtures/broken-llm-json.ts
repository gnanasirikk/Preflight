import Groq from "groq-sdk";
export async function parseIt(completion: string) {
  const result = JSON.parse(completion);
  return result;
}
