import { cookies } from "next/headers";
import { unstable_rethrow } from "next/navigation";

export default async function ProfilePage() {
  let name: string | null = null;
  try {
    name = (await cookies()).get("name")?.value ?? null;
  } catch (error) {
    unstable_rethrow(error);
  }
  return <p>{name ?? "Guest"}</p>;
}
