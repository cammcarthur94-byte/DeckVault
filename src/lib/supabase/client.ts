import { createBrowserClient } from "@supabase/ssr";
import { getPublicEnv } from "@/lib/config/env";

export function createSupabaseBrowserClient() {
  const { supabaseUrl, supabaseAnonKey, isSupabaseConfigured } = getPublicEnv();
  if (!isSupabaseConfigured || !supabaseUrl || !supabaseAnonKey) {
    return null;
  }
  return createBrowserClient(supabaseUrl, supabaseAnonKey);
}
