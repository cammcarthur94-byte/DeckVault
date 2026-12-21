import { NextResponse } from "next/server";
import { getPublicEnv, isServiceRoleConfigured } from "@/lib/config/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET() {
  const env = getPublicEnv();

  let databaseReachable = false;
  let schemaReady = false;
  let diagnostic: string | null = null;

  if (env.isSupabaseConfigured) {
    try {
      const supabase = await createSupabaseServerClient();
      if (supabase) {
        const { error } = await supabase
          .from("games")
          .select("slug", { head: true, count: "exact" });

        if (!error) {
          databaseReachable = true;
          schemaReady = true;
        } else {
          databaseReachable = true;
          schemaReady = false;
          diagnostic = error.message;
        }
      }
    } catch (err) {
      diagnostic =
        err instanceof Error ? err.message : "Failed to reach Supabase.";
    }
  } else {
    diagnostic =
      "NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY are not set.";
  }

  return NextResponse.json({
    status: "ok",
    phase: 1,
    timestamp: new Date().toISOString(),
    supabase: {
      configured: env.isSupabaseConfigured,
      serviceRoleConfigured: isServiceRoleConfigured(),
      databaseReachable,
      schemaReady,
      diagnostic,
    },
  });
}
