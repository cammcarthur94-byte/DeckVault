import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { syncEbayOrdersToDb } from "@/lib/marketplaces/ebay-workflows";
import { syncShopifyOrdersToDb } from "@/lib/marketplaces/shopify-workflows";
import { syncWixOrdersToDb } from "@/lib/marketplaces/wix-workflows";
import { syncSquareOrdersToDb } from "@/lib/marketplaces/square-workflows";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import { processInventorySyncQueue } from "@/lib/inventory/sync-worker";
import { reconcileBusinessInventory } from "@/lib/inventory/stock";
import {
  finishMarketplaceSyncJob,
  recordMarketplaceSyncOutcome,
  startMarketplaceSyncJob,
} from "@/lib/marketplaces/sync-jobs";
import {
  recordBackgroundJobFailure,
  recordMarketplaceApiFailure,
} from "@/lib/monitoring/logger";
import { resolveRequestId } from "@/lib/monitoring/request-id";

/**
 * Scheduled reconciliation endpoint for Vercel Cron / external schedulers.
 * Protected by CRON_SECRET header or Bearer token.
 *
 * 1. Acquires a durable per-connection sync job. This blocks overlap with
 *    manual syncs and other cron invocations, and recovers stale running jobs.
 * 2. Polls eBay, Shopify, Wix, and Square order APIs (delayed notifications are caught here).
 * 3. Processes queued inventory updates/delists.
 * 4. Reconciles inventory, listings, and orders, repairing safe mismatches.
 * 5. Processes any repair jobs created by reconciliation.
 */
export async function runReconciliation(
  request: Request,
  deps?: { supabase?: SupabaseClient | null }
) {
  const requestId = resolveRequestId(request);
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

  const supabase =
    deps && "supabase" in deps ? deps.supabase : createSupabaseAdminClient();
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
    .in("provider", ["ebay", "shopify", "wix", "square"])
    .limit(50);

  const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const summary: Array<{
    connectionId: string;
    businessId: string;
    provider: string;
    ok: boolean;
    skipped?: boolean;
    jobId?: string;
    imported?: number;
    updated?: number;
    error?: string;
    jobPersisted?: boolean;
  }> = [];
  const businessIds = new Set<string>();

  for (const conn of (connections ?? []) as MarketplaceConnectionRecord[]) {
    // One running job per connection across manual sync and cron.
    const jobStart = await startMarketplaceSyncJob(supabase, {
      businessId: conn.business_id,
      connectionId: conn.id,
      provider: conn.provider,
      jobType: "scheduled_orders",
    });
    if (!jobStart.ok || !jobStart.jobId) {
      summary.push({
        connectionId: conn.id,
        businessId: conn.business_id,
        provider: conn.provider,
        ok: false,
        skipped: true,
        error:
          jobStart.error ||
          "A sync is already running for this connection. Scheduled run skipped.",
      });
      continue;
    }

    businessIds.add(conn.business_id);
    const jobId = jobStart.jobId;
    let ok = false;
    let imported = 0;
    let updated = 0;
    let errorMessage: string | null = null;

    try {
      if (conn.provider === "ebay") {
        const res = await syncEbayOrdersToDb(supabase, {
          businessId: conn.business_id,
          connection: conn,
          sinceIso,
        });
        ok = res.ok;
        imported = res.imported;
        updated = res.updated;
        errorMessage = res.ok ? null : res.error || "eBay order sync failed.";
      } else if (conn.provider === "shopify") {
        const res = await syncShopifyOrdersToDb(
          supabase,
          conn.business_id,
          conn.id
        );
        ok = res.ok;
        imported = res.imported;
        updated = res.updated;
        errorMessage = res.ok ? null : res.error || "Shopify order sync failed.";
      } else if (conn.provider === "wix") {
        const res = await syncWixOrdersToDb(supabase, {
          businessId: conn.business_id,
          connection: conn,
          sinceIso,
        });
        ok = res.ok;
        imported = res.imported;
        updated = res.updated;
        errorMessage = res.ok ? null : res.error || "Wix order sync failed.";
      } else if (conn.provider === "square") {
        const res = await syncSquareOrdersToDb(supabase, {
          businessId: conn.business_id,
          connection: conn,
          sinceIso,
        });
        ok = res.ok;
        imported = res.imported;
        updated = res.updated;
        errorMessage = res.ok ? null : res.error || "Square order sync failed.";
      }
      if (!ok) {
        await recordMarketplaceApiFailure(
          {
            provider: conn.provider,
            event: "scheduled_order_sync_failed",
            message: errorMessage,
            businessId: conn.business_id,
            connectionId: conn.id,
            requestId,
          },
          supabase
        );
      }
    } catch (error) {
      ok = false;
      errorMessage =
        error instanceof Error ? error.message : "Scheduled order sync failed.";
      await recordBackgroundJobFailure(
        {
          event: "marketplace_sync_cron_connection_failed",
          jobId,
          businessId: conn.business_id,
          message: errorMessage,
          service: "marketplace_sync",
          metadata: { provider: conn.provider, requestId },
        },
        supabase
      );
    }

    const jobFinish = await finishMarketplaceSyncJob(supabase, {
      businessId: conn.business_id,
      jobId,
      status: ok ? "completed" : "failed",
      summary: {
        syncType: "scheduled_orders",
        imported,
        updated,
        requestId,
      },
      errorMessage,
    });
    const outcome = await recordMarketplaceSyncOutcome(supabase, {
      businessId: conn.business_id,
      connectionId: conn.id,
      ok,
    });
    const completedAt = new Date().toISOString();
    await supabase.from("marketplace_sync_logs").insert({
      business_id: conn.business_id,
      connection_id: conn.id,
      provider: conn.provider,
      sync_type: "orders",
      status: ok ? "completed" : "failed",
      items_processed: imported + updated,
      items_failed: ok ? 0 : 1,
      error_message: errorMessage,
      details: {
        source: "scheduled_cron",
        jobId,
        imported,
        updated,
        jobPersisted: jobFinish.ok,
        outcomePersisted: outcome.ok,
        requestId,
      },
      completed_at: completedAt,
    });

    summary.push({
      connectionId: conn.id,
      businessId: conn.business_id,
      provider: conn.provider,
      ok,
      jobId,
      imported,
      updated,
      error: errorMessage ?? undefined,
      jobPersisted: jobFinish.ok,
    });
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
    const passError = firstPass.error || repairPass.error;
    if (passError) {
      await recordBackgroundJobFailure(
        {
          event: "marketplace_sync_cron_failed",
          businessId,
          message: passError,
          service: "inventory_sync",
          metadata: { requestId },
        },
        supabase
      );
    }
    inventorySync[businessId] = {
      firstPass,
      reconciliation,
      repairPass,
    };
  }

  return NextResponse.json(
    {
      reconciled: summary.length,
      summary,
      inventorySync,
      requestId,
    },
    { headers: { "x-request-id": requestId } }
  );
}

export async function GET(request: Request) {
  return runReconciliation(request);
}

export async function POST(request: Request) {
  return runReconciliation(request);
}
