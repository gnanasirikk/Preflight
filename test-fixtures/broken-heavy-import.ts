import puppeteer from 'puppeteer';
export async function GET() {
  const browser = await puppeteer.launch();
  return Response.json({ ok: true });
}
