export async function GET() {
  const res = await fetch(process.env.NEXT_PUBLIC_API_URL + "/api/data");
  return Response.json(await res.json());
}
