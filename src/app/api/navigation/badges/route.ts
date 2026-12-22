import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { loadInventoryCleanupReport } from "@/lib/inventory/cleanup-server";
import type { NavBadgeKey } from "@/lib/config/navigation";

export interface NavigationBadges {
  scans: number;
  listings: number;
  cleanup: number;
  orders: number;
  marketplaces: number;
}

const ZERO_BADGES: NavigationBadges = {
  scans: 0,
  listings: 0,
  cleanup: 0,
  orders: 0,
  marketplaces: 0,
};

export async function GET() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ badges: ZERO_BADGES });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ badges: ZERO_BADGES });
  }
  const businessId = tenant.activeBusiness.id;

  const [
    scansRes,
    listingsRes,
    ordersRes,
    conflictsRes,
    cleanupResult,
  ] = await Promise.all([
    supabase
      .from("scan_items")
      .select("id", { count: "exact", head: true })
      .eq("business_id", businessId)
      .in("status", ["needs_review", "failed"]),
    supabase
      .from("marketplace_listings")
      .select("id, status, last_error, inventory_item_id")
      .eq("business_id", businessId)
      .neq("status", "ended")
      .limit(2000),
    supabase
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("business_id", businessId)
      .in("order_status", [
        "new",
        "awaiting_fulfillment",
        "picking",
        "packed",
      ]),
    supabase
      .from("inventory_conflicts")
      .select("id", { count: "exact", head: true })
      .eq("business_id", businessId)
      .eq("status", "open")
      .eq("conflict_type", "sync_failure"),
    loadInventoryCleanupReport(supabase, businessId).catch(() => null),
  ]);

  const listingRows = listingsRes.data ?? [];
  const listingErrorItemIds = new Set<string>();
  for (const row of listingRows) {
    const status = String(row.status ?? "").toLowerCase();
    const hasError =
      status === "error" ||
      status === "failed" ||
      Boolean((row as { last_error?: string | null }).last_error);
    if (hasError) {
      const itemId = (row as { inventory_item_id?: string | null })
        .inventory_item_id;
      if (itemId) listingErrorItemIds.add(itemId);
      else listingErrorItemIds.add(String(row.id));
    }
  }

  // Cleanup badge counts unique affected inventory items across all categories
  // so one item with several issues is only counted once.
  const cleanupItemIds = new Set<string>();
  if (cleanupResult) {
    for (const category of cleanupResult.categories) {
      for (const row of cleanupResult.affected[category.id] ?? []) {
        cleanupItemIds.add(row.itemId);
      }
    }
  }

  const badges: NavigationBadges = {
    scans: scansRes.count ?? 0,
    listings: listingErrorItemIds.size,
    cleanup: cleanupItemIds.size,
    orders: ordersRes.count ?? 0,
    marketplaces: conflictsRes.count ?? 0,
  };

  return NextResponse.json({ badges });
}

export type NavigationBadgeKey = NavBadgeKey;
