import { z } from 'zod';
export async function GET() {
  const schema = z.object({ ok: z.boolean() });
  return Response.json({ ok: true });
}
