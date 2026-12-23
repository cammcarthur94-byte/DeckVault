import { createClient } from "@supabase/supabase-js";
import { getPublicEnv } from "@/lib/config/env";
import { checkProductionDataWriteAllowed } from "@/lib/config/environment-safety";

/**
 * Server-only Supabase client using SUPABASE_SECRET_KEY (service role).
 * Used strictly by background cron jobs and verified webhook receivers where
 * no user session cookie is present.
 */
export function createSupabaseAdminClient() {
  const { supabaseUrl } = getPublicEnv();
  const secretKey =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !secretKey) {
    return null;
  }

  const guard = checkProductionDataWriteAllowed(supabaseUrl);
  if (!guard.allowed) {
    console.error(`[supabase-admin] ${guard.reason}`);
    return null;
  }

  return createClient(supabaseUrl, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
