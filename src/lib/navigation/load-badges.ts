import type { SupabaseClient } from "@supabase/supabase-js";
import { loadInventoryCleanupReport } from "@/lib/inventory/cleanup-server";
import type { InventoryCleanupReport } from "@/lib/inventory/cleanup";
import type {
  RawScanIssueItem,
  RawScanIssueSession,
} from "@/lib/scanning/issues";

export interface NavigationBadges {
  scans: number;
  listings: number;
  cleanup: number;
  orders: number;
  marketplaces: number;
}

export const ZERO_BADGES: NavigationBadges = {
  scans: 0,
  listings: 0,
  cleanup: 0,
  orders: 0,
  marketplaces: 0,
};

export interface ListingErrorSummary {
  id: string;
  sku: string | null;
  title: string | null;
  status: string;
  lastError: string | null;
}

export interface NavigationBadgeData {
  badges: NavigationBadges;
  /** False when one count source failed. Do not lower saved baselines then. */
  complete: boolean;
  scanItems: RawScanIssueItem[];
  scanSessions: RawScanIssueSession[];
  listingErrors: ListingErrorSummary[];
  cleanup: InventoryCleanupReport | null;
}

/** Loads sidebar counts and the issue details used by the Action Center. */
export async function loadNavigationBadgeData(
  supabase: SupabaseClient,
  businessId: string,
  options: { includeDetails?: boolean } = {}
): Promise<NavigationBadgeData> {
  const includeDetails = options.includeDetails !== false;
  const scansQuery = includeDetails
    ? supabase
        .from("scan_items")
        .select(
          "id, session_id, status, review_reason, error_message, diagnostic_reason, confidence_score, created_at, vision_raw, matched_card:card_catalog(card_name, set_name, rarity, card_number)",
          { count: "exact" }
        )
        .eq("business_id", businessId)
        .in("status", ["needs_review", "failed"])
        .order("created_at", { ascending: false })
        .limit(1000)
    : supabase
        .from("scan_items")
        .select("id", { count: "exact", head: true })
        .eq("business_id", businessId)
        .in("status", ["needs_review", "failed"]);
  const sessionsQuery = includeDetails
    ? supabase
        .from("scan_sessions")
        .select("id, name")
        .eq("business_id", businessId)
    : Promise.resolve({ data: [] as RawScanIssueSession[] });

  const [
    scansRes,
    sessionsRes,
    listingsRes,
    ordersRes,
    cleanupResult,
  ] = await Promise.all([
    scansQuery,
    sessionsQuery,
    supabase
      .from("marketplace_listings")
      .select("id, sku, title, status, last_error")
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
    loadInventoryCleanupReport(supabase, businessId).catch(() => null),
  ]);

  const listingErrors: ListingErrorSummary[] = [];
  for (const row of (listingsRes.data ?? []) as Array<{
    id: string;
    sku?: string | null;
    title?: string | null;
    status?: string | null;
    last_error?: string | null;
  }>) {
    const status = String(row.status ?? "").toLowerCase();
    const hasError =
      status === "error" || status === "failed" || Boolean(row.last_error);
    if (!hasError) continue;
    listingErrors.push({
      id: String(row.id),
      sku: row.sku ?? null,
      title: row.title ?? null,
      status: String(row.status ?? "error"),
      lastError: row.last_error ?? null,
    });
  }

  const cleanupItemIds = new Set<string>();
  for (const category of cleanupResult?.categories ?? []) {
    for (const row of cleanupResult?.affected[category.id] ?? []) {
      cleanupItemIds.add(row.itemId);
    }
  }
  const marketplaceConflicts =
    cleanupResult?.categories.find((category) => category.id === "marketplace_conflicts")
      ?.count ?? 0;

  const scanRows = includeDetails
    ? ((scansRes.data as unknown as RawScanIssueItem[] | null) ?? [])
    : [];

  const badges: NavigationBadges = {
    scans: scansRes.count ?? scanRows.length,
    listings: listingErrors.length,
    cleanup: cleanupItemIds.size,
    orders: ordersRes.count ?? 0,
    marketplaces: marketplaceConflicts,
  };

  return {
    badges,
    complete: Boolean(
      !scansRes.error &&
        !listingsRes.error &&
        !ordersRes.error &&
        cleanupResult
    ),
    scanItems: scanRows,
    scanSessions: (sessionsRes.data as RawScanIssueSession[] | null) ?? [],
    listingErrors,
    cleanup: cleanupResult,
  };
}
