import { createClient } from "@supabase/supabase-js";

function staticClient() {
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_KEY!);
}

export async function getAllSlugs() {
  const { data } = await staticClient().from("posts").select("slug");
  return data ?? [];
}
