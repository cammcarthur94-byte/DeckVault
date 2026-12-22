import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildInventoryCleanupReport,
  type InventoryCleanupReport,
  type OpenInventoryConflict,
} from "@/lib/inventory/cleanup";
import {
  loadMergeInventoryRecords,
  loadMergeMarketplaceListings,
} from "@/lib/inventory/merge-server";

export async function loadInventoryCleanupReport(
  supabase: SupabaseClient,
  businessId: string
): Promise<InventoryCleanupReport> {
  const records = await loadMergeInventoryRecords(supabase, businessId);
  const listings = await loadMergeMarketplaceListings(
    supabase,
    businessId,
    records.map((record) => record.id)
  );

  let conflicts: OpenInventoryConflict[] = [];
  try {
    const { data, error } = await supabase
      .from("inventory_conflicts")
      .select(
        "id, inventory_item_id, listing_id, conflict_type, severity, status, details"
      )
      .eq("business_id", businessId)
      .eq("status", "open");
    if (!error) {
      conflicts = (data ?? []).map((row) => ({
        id: String(row.id),
        inventory_item_id: (row.inventory_item_id as string | null) ?? null,
        listing_id: (row.listing_id as string | null) ?? null,
        conflict_type: String(row.conflict_type),
        severity: String(row.severity),
        status: String(row.status),
        details:
          row.details && typeof row.details === "object"
            ? (row.details as Record<string, unknown>)
            : null,
      }));
    }
  } catch {
    // Conflict table is optional before migration 0005 is applied.
  }

  return buildInventoryCleanupReport({ records, listings, conflicts });
}
