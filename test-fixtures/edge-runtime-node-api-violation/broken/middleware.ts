import { NextResponse, type NextRequest } from "next/server";
import jwt from "jsonwebtoken";

export function middleware(req: NextRequest) {
  const token = req.cookies.get("token")?.value ?? "";
  jwt.verify(token, process.env.JWT_SECRET ?? "");
  return NextResponse.next();
}
