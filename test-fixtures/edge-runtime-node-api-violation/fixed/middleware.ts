import { NextResponse, type NextRequest } from "next/server";
import { jwtVerify } from "jose";

export async function middleware(req: NextRequest) {
  const token = req.cookies.get("token")?.value ?? "";
  await jwtVerify(token, new TextEncoder().encode(process.env.JWT_SECRET ?? ""));
  return NextResponse.next();
}
