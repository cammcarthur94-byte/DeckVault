import type { SupabaseClient } from "@supabase/supabase-js";
import { purgeShopifyShopData } from "@/lib/marketplaces/shopify-privacy";

/** Pending and handled privacy requests are deleted after this many days. */
export const PRIVACY_REQUEST_RETENTION_DAYS = 30;
/** Uninstalled Shopify shop data is purged after this many days. */
export const UNINSTALLED_SHOP_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface RetentionCleanupResult {
  ok: boolean;
  cutoffIso: string;
  deletedPendingPrivacyRequests: number;
  deletedHandledPrivacyRequests: number;
  purgedUninstalledShops: number;
  purgedOrders: number;
  purgedListings: number;
  errors: string[];
}

interface ConnectionRetentionRow {
  id: string;
  business_id: string;
  shop_domain?: string | null;
  account_identifier?: string | null;
  auth_error?: string | null;
  updated_at?: string | null;
}

function isUninstalledShopifyConnection(row: ConnectionRetentionRow): boolean {
  if (/uninstall/i.test(String(row.auth_error ?? ""))) return true;
  return row.account_identifier === "[redacted-shop]";
}

async function deleteOldPrivacyRequests(
  supabase: SupabaseClient,
  status: "pending" | "handled",
  cutoffIso: string,
  errors: string[]
): Promise<number> {
  const timeColumn = status === "pending" ? "requested_at" : "handled_at";
  const { data, error } = await supabase
    .from("shopify_privacy_requests")
    .select("id")
    .eq("status", status)
    .lt(timeColumn, cutoffIso);

  if (error) {
    errors.push(`load ${status} privacy requests: ${error.message}`);
    return 0;
  }
  const ids = ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
  if (ids.length === 0) return 0;

  const { error: deleteError } = await supabase
    .from("shopify_privacy_requests")
    .delete()
    .in("id", ids);
  if (deleteError) {
    errors.push(`delete ${status} privacy requests: ${deleteError.message}`);
    return 0;
  }
  return ids.length;
}

/**
 * Daily retention cleanup:
 * - Deletes pending privacy requests received 30+ days ago.
 * - Deletes handled privacy requests marked handled 30+ days ago.
 * - Purges orders, listings, privacy requests, and credentials for Shopify
 *   stores uninstalled 30+ days ago when shop/redact was missed.
 */
export async function runRetentionCleanup(
  supabase: SupabaseClient,
  options?: { now?: Date }
): Promise<RetentionCleanupResult> {
  const now = options?.now ?? new Date();
  const cutoffIso = new Date(
    now.getTime() - PRIVACY_REQUEST_RETENTION_DAYS * DAY_MS
  ).toISOString();
  const uninstalledCutoffIso = new Date(
    now.getTime() - UNINSTALLED_SHOP_RETENTION_DAYS * DAY_MS
  ).toISOString();
  const errors: string[] = [];

  const deletedPending = await deleteOldPrivacyRequests(
    supabase,
    "pending",
    cutoffIso,
    errors
  );
  const deletedHandled = await deleteOldPrivacyRequests(
    supabase,
    "handled",
    cutoffIso,
    errors
  );

  const { data: disconnected, error: connError } = await supabase
    .from("marketplace_connections")
    .select("id, business_id, shop_domain, account_identifier, auth_error, updated_at")
    .eq("provider", "shopify")
    .eq("status", "disconnected")
    .lt("updated_at", uninstalledCutoffIso)
    .limit(100);

  if (connError) {
    errors.push(`load uninstalled shops: ${connError.message}`);
  }

  let purgedUninstalledShops = 0;
  let purgedOrders = 0;
  let purgedListings = 0;

  for (const row of (disconnected ?? []) as ConnectionRetentionRow[]) {
    if (!isUninstalledShopifyConnection(row)) continue;
    const purged = await purgeShopifyShopData(
      supabase,
      { id: row.id, business_id: row.business_id },
      row.shop_domain ?? ""
    );
    if (!purged.ok) {
      errors.push(`purge shop ${row.id}: ${purged.error ?? "unknown error"}`);
      continue;
    }
    purgedUninstalledShops += 1;
    purgedOrders += purged.deletedOrders;
    purgedListings += purged.deletedListings;
  }

  return {
    ok: errors.length === 0,
    cutoffIso,
    deletedPendingPrivacyRequests: deletedPending,
    deletedHandledPrivacyRequests: deletedHandled,
    purgedUninstalledShops,
    purgedOrders,
    purgedListings,
    errors,
  };
}
