export const runtime = 'edge';
import fs from 'fs';
export async function GET() {
  const data = fs.readFileSync('./file.txt');
  return Response.json({ data });
}
