export async function GET() {
  const res = await fetch("http://localhost:3000/api/data");
  return Response.json(await res.json());
}
