import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { syncEbayOrdersToDb } from "@/lib/marketplaces/ebay-workflows";
import { syncShopifyOrdersToDb } from "@/lib/marketplaces/shopify-workflows";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import { processInventorySyncQueue } from "@/lib/inventory/sync-worker";
import { reconcileBusinessInventory } from "@/lib/inventory/stock";

/**
 * Scheduled reconciliation endpoint for Vercel Cron / external schedulers.
 * Protected by CRON_SECRET header or Bearer token.
 *
 * 1. Polls eBay and Shopify order APIs (delayed notifications are caught here).
 * 2. Processes queued inventory updates/delists.
 * 3. Reconciles inventory, listings, and orders, repairing safe mismatches.
 * 4. Processes any repair jobs created by reconciliation.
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
    .eq("status", "connected")
    .in("provider", ["ebay", "shopify"])
    .limit(50);

  const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const summary: Array<{
    connectionId: string;
    businessId: string;
    provider: string;
    ok: boolean;
    imported?: number;
    updated?: number;
    error?: string;
  }> = [];
  const businessIds = new Set<string>();

  for (const conn of (connections ?? []) as MarketplaceConnectionRecord[]) {
    businessIds.add(conn.business_id);
    if (conn.provider === "ebay") {
      const res = await syncEbayOrdersToDb(supabase, {
        businessId: conn.business_id,
        connection: conn,
        sinceIso,
      });
      summary.push({
        connectionId: conn.id,
        businessId: conn.business_id,
        provider: conn.provider,
        ok: res.ok,
        imported: res.imported,
        updated: res.updated,
        error: res.error,
      });
    } else if (conn.provider === "shopify") {
      const res = await syncShopifyOrdersToDb(
        supabase,
        conn.business_id,
        conn.id
      );
      summary.push({
        connectionId: conn.id,
        businessId: conn.business_id,
        provider: conn.provider,
        ok: res.ok,
        imported: res.imported,
        updated: res.updated,
        error: res.error,
      });
    }
  }

  const inventorySync: Record<string, unknown> = {};
  for (const businessId of businessIds) {
    const firstPass = await processInventorySyncQueue(supabase, {
      businessId,
      limit: 50,
    });
    const reconciliation = await reconcileBusinessInventory(supabase, {
      businessId,
    });
    const repairPass = await processInventorySyncQueue(supabase, {
      businessId,
      limit: 50,
    });
    inventorySync[businessId] = {
      firstPass,
      reconciliation,
      repairPass,
    };
  }

  return NextResponse.json({
    reconciled: summary.length,
    summary,
    inventorySync,
  });
}

export async function GET(request: Request) {
  return runReconciliation(request);
}

export async function POST(request: Request) {
  return runReconciliation(request);
}
