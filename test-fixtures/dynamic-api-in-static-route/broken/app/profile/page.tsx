import { cookies } from "next/headers";

export default async function ProfilePage() {
  let name: string | null = null;
  try {
    name = (await cookies()).get("name")?.value ?? null;
  } catch {
    // swallows the error Next.js uses to make this route dynamic
  }
  return <p>{name ?? "Guest"}</p>;
}
