export async function GET() {
  const apiKey = process.env.UNDOCUMENTED_API_KEY;
  return Response.json({ hasKey: !!apiKey });
}
