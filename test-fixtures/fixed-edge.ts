export const runtime = 'edge';
export async function GET() {
  const res = await fetch('https://api.example.com/data');
  return Response.json(await res.json());
}
