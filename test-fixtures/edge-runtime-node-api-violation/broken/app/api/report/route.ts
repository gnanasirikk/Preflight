import fs from "fs";

export const runtime = "edge";

export async function GET() {
  return new Response(fs.readFileSync("report.txt", "utf-8"));
}
