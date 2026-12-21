import { redirect } from "next/navigation";
import { getPublicEnv } from "@/lib/config/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const instant = false;

export default async function HomePage() {
  const env = getPublicEnv();
  if (!env.isSupabaseConfigured) {
    redirect("/dashboard");
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    redirect("/dashboard");
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    redirect("/dashboard");
  }

  redirect("/login");
}
