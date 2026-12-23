import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getPublicEnv } from "@/lib/config/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { wrapClientForRestrictedWrites } from "@/lib/supabase/restricted-writes";

export async function createSupabaseServerClient() {
  const { supabaseUrl, supabaseAnonKey, isSupabaseConfigured } = getPublicEnv();
  if (!isSupabaseConfigured || !supabaseUrl || !supabaseAnonKey) {
    return null;
  }

  const cookieStore = await cookies();

  const userClient = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        } catch {
          // Called from a Server Component where mutating cookies is not allowed;
          // session refresh is handled in src/proxy.ts.
        }
      },
    },
  });

  // Restricted tables (orders, pick_lists, pick_batch_events, inventory_items)
  // reject direct client writes. Server routes that already authenticated and
  // authorized the request route those writes to the service-role client.
  return wrapClientForRestrictedWrites(userClient, createSupabaseAdminClient);
}
