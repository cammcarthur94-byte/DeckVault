import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { runRetentionCleanup } from "@/lib/marketplaces/retention";
import { recordBackgroundJobFailure } from "@/lib/monitoring/logger";
import { resolveRequestId } from "@/lib/monitoring/request-id";

/**
 * Daily retention worker for old privacy requests and uninstalled Shopify
 * shops. Protected by CRON_SECRET header or Bearer token (Vercel Cron sends
 * Bearer; Supabase Cron sends the same secret from Vault).
 */
export async function runRetentionCleanupRequest(
  request: Request,
  deps?: { supabase?: SupabaseClient | null; now?: Date }
) {
  const requestId = resolveRequestId(request);
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get("authorization") || "";
  const headerSecret = request.headers.get("x-cron-secret") || "";

  if (!cronSecret) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured on this server.", requestId },
      { status: 503 }
    );
  }
  if (authHeader !== `Bearer ${cronSecret}` && headerSecret !== cronSecret) {
    return NextResponse.json({ error: "Unauthorized", requestId }, { status: 401 });
  }

  const supabase =
    deps && "supabase" in deps ? deps.supabase : createSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase service key not configured.", requestId },
      { status: 503 }
    );
  }

  const result = await runRetentionCleanup(supabase, { now: deps?.now });
  if (!result.ok) {
    await recordBackgroundJobFailure(
      {
        event: "retention_cleanup_failed",
        message: result.errors.join("; "),
        service: "retention",
        metadata: { requestId },
      },
      supabase
    );
  }

  return NextResponse.json(
    { ...result, requestId },
    {
      status: result.ok ? 200 : 500,
      headers: { "x-request-id": requestId, "cache-control": "no-store" },
    }
  );
}

export async function GET(request: Request) {
  return runRetentionCleanupRequest(request);
}

export async function POST(request: Request) {
  return runRetentionCleanupRequest(request);
}
