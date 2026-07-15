import { headers } from "next/headers";

export const dynamic = 'force-dynamic';

export async function GET() {
  const headersList = headers();
  const userAgent = headersList.get("user-agent");
  return Response.json({ userAgent });
}
