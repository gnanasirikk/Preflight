import { cookies } from "next/headers";

export const dynamic = "force-static";

export default async function AccountPage() {
  const user = (await cookies()).get("user")?.value;
  return <p>Signed in as {user}</p>;
}
