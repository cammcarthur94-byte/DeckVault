import { createBrowserClient } from "@supabase/ssr";
import { getPublicEnv } from "@/lib/config/env";
import { checkProductionDataWriteAllowed } from "@/lib/config/environment-safety";
import { wrapBrowserClientReadOnly } from "@/lib/supabase/restricted-writes";

export function createSupabaseBrowserClient() {
  const { supabaseUrl, supabaseAnonKey, isSupabaseConfigured } = getPublicEnv();
  if (!isSupabaseConfigured || !supabaseUrl || !supabaseAnonKey) {
    return null;
  }
  const client = createBrowserClient(supabaseUrl, supabaseAnonKey);
  const guard = checkProductionDataWriteAllowed(supabaseUrl);
  if (!guard.allowed) {
    console.error(`[supabase-browser] ${guard.reason}`);
    return wrapBrowserClientReadOnly(client, guard.reason);
  }
  return client;
}
