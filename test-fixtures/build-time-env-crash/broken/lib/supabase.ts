import { createClient } from "@supabase/supabase-js";

// Created when the module is imported: throws "supabaseUrl is required" during the build
// if the variables are not set in Vercel.
export const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
