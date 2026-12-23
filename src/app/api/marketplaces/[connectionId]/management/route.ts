import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import { getConnectionListingLimitStatus } from "@/lib/marketplaces/listing-limits";

/**
 * Aggregated data for the standardized marketplace management page.
 * Returns only one tenant's connection data and tolerates missing optional
 * sync tables before migration 0005 is applied.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ connectionId: string }> }
) {
  const { connectionId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }
  const businessId = tenant.activeBusiness.id;

  const { data: connection, error: connErr } = await supabase
    .from("marketplace_connections")
    .select("*")
    .eq("id", connectionId)
    .eq("business_id", businessId)
    .maybeSingle();
  if (connErr) {
    return NextResponse.json({ error: connErr.message }, { status: 500 });
  }
  if (!connection) {
    return NextResponse.json(
      { error: "Marketplace connection not found." },
      { status: 404 }
    );
  }

  const [
    listingsRes,
    inventoryRes,
    jobsRes,
    conflictsRes,
    logsRes,
    syncRunsRes,
  ] = await Promise.all([
    supabase
      .from("marketplace_listings")
      .select(
        "*, inventory_item:inventory_items(*, card_catalog:card_catalog(image_url))"
      )
      .eq("business_id", businessId)
      .eq("connection_id", connectionId)
      .order("created_at", { ascending: false })
      .limit(500),
    supabase
      .from("inventory_items")
      .select("*, card_catalog:card_catalog(image_url)")
      .eq("business_id", businessId)
      .order("created_at", { ascending: false })
      .limit(500),
    supabase
      .from("inventory_sync_queue")
      .select("*")
      .eq("business_id", businessId)
      .eq("connection_id", connectionId)
      .order("updated_at", { ascending: false })
      .limit(100),
    supabase
      .from("inventory_conflicts")
      .select("*")
      .eq("business_id", businessId)
      .eq("connection_id", connectionId)
      .eq("status", "open")
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("marketplace_sync_logs")
      .select("*")
      .eq("business_id", businessId)
      .eq("connection_id", connectionId)
      .order("started_at", { ascending: false })
      .limit(50),
    supabase
      .from("marketplace_sync_jobs")
      .select(
        "id, job_type, status, attempts, summary, error_message, started_at, completed_at, created_at"
      )
      .eq("business_id", businessId)
      .eq("connection_id", connectionId)
      .order("created_at", { ascending: false })
      .limit(25),
  ]);

  if (listingsRes.error) {
    return NextResponse.json(
      { error: listingsRes.error.message },
      { status: 500 }
    );
  }

  let listingLimitStatus = null;
  try {
    listingLimitStatus = await getConnectionListingLimitStatus(
      supabase,
      businessId,
      connection as Pick<
        MarketplaceConnectionRecord,
        | "id"
        | "provider"
        | "region"
        | "settings"
        | "account_identifier"
        | "shop_domain"
      >
    );
  } catch {
    listingLimitStatus = null;
  }

  return NextResponse.json({
    connection,
    listings: listingsRes.data ?? [],
    inventoryItems: inventoryRes.error
      ? []
      : (inventoryRes.data ?? []).filter(
          (row) =>
            !(row as { archived_at?: string | null }).archived_at &&
            !(row as { merged_into_item_id?: string | null })
              .merged_into_item_id
        ),
    syncJobs: jobsRes.error ? [] : jobsRes.data ?? [],
    conflicts: conflictsRes.error ? [] : conflictsRes.data ?? [],
    syncLogs: logsRes.error ? [] : logsRes.data ?? [],
    syncRuns: syncRunsRes.error ? [] : syncRunsRes.data ?? [],
    ...(syncRunsRes.error ? { syncRunsWarning: syncRunsRes.error.message } : {}),
    listingLimitStatus,
  });
}
