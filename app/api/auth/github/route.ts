import { NextResponse } from "next/server";

export async function GET() {
  const clientId = process.env.GITHUB_CLIENT_ID;
  const redirectUri = process.env.GITHUB_REDIRECT_URI;

  const githubAuthUrl = new URL("https://github.com/login/oauth/authorize");
  githubAuthUrl.searchParams.set("client_id", clientId!);
  githubAuthUrl.searchParams.set("redirect_uri", redirectUri!);
  githubAuthUrl.searchParams.set("scope", "repo read:user");

  return NextResponse.redirect(githubAuthUrl.toString());
}