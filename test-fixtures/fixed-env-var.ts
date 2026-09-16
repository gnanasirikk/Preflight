export async function GET() {
  const dbUrl = process.env.DATABASE_URL;
  return Response.json({ hasUrl: !!dbUrl });
}
