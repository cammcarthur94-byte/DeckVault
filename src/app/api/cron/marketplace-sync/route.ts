import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { syncEbayOrdersToDb } from "@/lib/marketplaces/ebay-workflows";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

/**
 * Scheduled reconciliation endpoint for Vercel Cron / external schedulers.
 * Protected by CRON_SECRET header or Bearer token.
 */
async function runReconciliation(request: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get("authorization") || "";
  const headerSecret = request.headers.get("x-cron-secret") || "";

  if (!cronSecret) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured on this server." },
      { status: 503 }
    );
  }

  if (
    authHeader !== `Bearer ${cronSecret}` &&
    headerSecret !== cronSecret
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase service key not configured." },
      { status: 503 }
    );
  }

  const { data: connections } = await supabase
    .from("marketplace_connections")
    .select("*")
    .eq("provider", "ebay")
    .eq("status", "connected")
    .limit(50);

  const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const summary: Array<{
    connectionId: string;
    ok: boolean;
    imported?: number;
    error?: string;
  }> = [];

  for (const conn of (connections ?? []) as MarketplaceConnectionRecord[]) {
    const res = await syncEbayOrdersToDb(supabase, {
      businessId: conn.business_id,
      connection: conn,
      sinceIso,
    });
    summary.push({
      connectionId: conn.id,
      ok: res.ok,
      imported: res.imported,
      error: res.error,
    });
  }

  return NextResponse.json({
    reconciled: summary.length,
    summary,
  });
}

export async function GET(request: Request) {
  return runReconciliation(request);
}

export async function POST(request: Request) {
  return runReconciliation(request);
}
