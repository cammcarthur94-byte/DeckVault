import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";

export interface ActivityTimelineEvent {
  id: string;
  category:
    | "scanned"
    | "created"
    | "quantity"
    | "location"
    | "merge"
    | "listing"
    | "sale"
    | "sync_error";
  title: string;
  detail: string | null;
  timestamp: string;
  quantityDelta?: number | null;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ itemId: string }> }
) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { itemId } = await context.params;
  const businessId = tenant.activeBusiness.id;

  const { data: item, error: itemErr } = await supabase
    .from("inventory_items")
    .select("id, sku, card_name, set_name, card_number, quantity, acquisition_cost, currency, created_at")
    .eq("id", itemId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (itemErr || !item) {
    return NextResponse.json({ error: "Inventory item not found." }, { status: 404 });
  }

  const [movementsRes, scansRes, mergesRes, listingsRes, conflictsRes, lotsRes] =
    await Promise.all([
      supabase
        .from("inventory_movements")
        .select(
          "id, movement_type, quantity_delta, notes, created_at, from_location:inventory_locations!inventory_movements_from_location_id_fkey(code, path), to_location:inventory_locations!inventory_movements_to_location_id_fkey(code, path)"
        )
        .eq("business_id", businessId)
        .eq("inventory_item_id", itemId)
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("scan_items")
        .select("id, created_at, detected_name, recognition_status")
        .eq("business_id", businessId)
        .eq("inventory_item_id", itemId)
        .order("created_at", { ascending: false })
        .limit(20),
      supabase
        .from("inventory_merges")
        .select(
          "id, source_inventory_item_ids, combined_quantity, location_strategy, created_at, undone_at"
        )
        .eq("business_id", businessId)
        .eq("canonical_inventory_item_id", itemId)
        .order("created_at", { ascending: false })
        .limit(20),
      supabase
        .from("marketplace_listings")
        .select(
          "id, title, status, quantity, last_error, created_at, updated_at, connection:marketplace_connections(provider, account_identifier, shop_domain)"
        )
        .eq("business_id", businessId)
        .eq("inventory_item_id", itemId)
        .order("created_at", { ascending: false })
        .limit(25),
      supabase
        .from("inventory_conflicts")
        .select("id, conflict_type, severity, status, details, created_at")
        .eq("business_id", businessId)
        .eq("inventory_item_id", itemId)
        .order("created_at", { ascending: false })
        .limit(25),
      supabase
        .from("inventory_cost_lots")
        .select("id, quantity, unit_cost, currency, source_sku, acquired_at")
        .eq("business_id", businessId)
        .eq("inventory_item_id", itemId)
        .order("acquired_at", { ascending: false })
        .limit(50),
    ]);

  const events: ActivityTimelineEvent[] = [];

  // 1. Created event
  if (item.created_at) {
    events.push({
      id: `created-${item.id}`,
      category: "created",
      title: "Added to Inventory",
      detail: `SKU ${item.sku} created`,
      timestamp: item.created_at,
    });
  }

  // 2. Scans
  for (const scan of scansRes.data ?? []) {
    events.push({
      id: `scan-${scan.id}`,
      category: "scanned",
      title: "Card Scanned",
      detail: scan.detected_name
        ? `Recognized as ${scan.detected_name} (${scan.recognition_status || "matched"})`
        : "Captured via scanner",
      timestamp: scan.created_at,
    });
  }

  // 3. Movements (quantity adjustments, transfers, sales, merges)
  for (const mov of movementsRes.data ?? []) {
    const type = String(mov.movement_type || "manual_adjustment");
    const fromLoc = Array.isArray(mov.from_location)
      ? mov.from_location[0]
      : mov.from_location;
    const toLoc = Array.isArray(mov.to_location)
      ? mov.to_location[0]
      : mov.to_location;
    const locDetail =
      fromLoc || toLoc
        ? `${fromLoc?.code || "Unassigned"} → ${toLoc?.code || "Unassigned"}`
        : null;

    let category: ActivityTimelineEvent["category"] = "quantity";
    let title = type.replace(/_/g, " ");
    if (type === "location_move") {
      category = "location";
      title = "Location Transfer";
    } else if (type === "inventory_merge") {
      category = "merge";
      title = "Duplicate Records Combined";
    } else if (type === "inventory_merge_undo") {
      category = "merge";
      title = "Combine Undone";
    } else if (
      type === "marketplace_sale" ||
      type === "order_fulfill" ||
      type === "order_reserve"
    ) {
      category = "sale";
      title =
        type === "marketplace_sale"
          ? "Marketplace Sale"
          : type === "order_reserve"
            ? "Reserved for Order"
            : "Order Fulfilled";
    } else if (type === "order_cancel" || type === "order_cancellation" || type === "order_restock") {
      category = "sale";
      title = "Order Cancelled / Restocked";
    } else if (type === "scan_in") {
      category = "scanned";
      title = "Scanned into Inventory";
    } else if (type === "csv_import") {
      category = "created";
      title = "Imported via CSV";
    } else {
      title = "Quantity Adjustment";
    }

    events.push({
      id: `mov-${mov.id}`,
      category,
      title,
      detail: [locDetail, mov.notes].filter(Boolean).join(" · ") || null,
      timestamp: mov.created_at,
      quantityDelta: mov.quantity_delta,
    });
  }

  // 4. Merge audit rows (if any undone event or extra detail)
  for (const merge of mergesRes.data ?? []) {
    if (merge.undone_at) {
      events.push({
        id: `merge-undo-${merge.id}`,
        category: "merge",
        title: "Duplicate Combine Restored",
        detail: `Restored ${merge.source_inventory_item_ids?.length ?? 0} original records`,
        timestamp: merge.undone_at,
      });
    }
  }

  // 5. Marketplace listings created + sync errors
  for (const listing of listingsRes.data ?? []) {
    const conn = Array.isArray(listing.connection)
      ? listing.connection[0]
      : listing.connection;
    const provider = (conn?.provider || "Marketplace").toUpperCase();
    const account = conn?.shop_domain || conn?.account_identifier || "";
    events.push({
      id: `listing-${listing.id}`,
      category: "listing",
      title: `Listed on ${provider}`,
      detail: `${listing.title}${account ? ` · ${account}` : ""} · Qty ${listing.quantity ?? 0} (${listing.status || "active"})`,
      timestamp: listing.created_at,
    });
    if (listing.last_error) {
      events.push({
        id: `listing-err-${listing.id}`,
        category: "sync_error",
        title: `${provider} Sync Failure`,
        detail: String(listing.last_error),
        timestamp: listing.updated_at || listing.created_at,
      });
    }
  }

  // 6. Sync / oversell conflicts
  for (const conflict of conflictsRes.data ?? []) {
    const detailObj =
      conflict.details && typeof conflict.details === "object"
        ? (conflict.details as Record<string, unknown>)
        : {};
    events.push({
      id: `conflict-${conflict.id}`,
      category: "sync_error",
      title: `Inventory Conflict (${String(conflict.conflict_type || "sync").replace(/_/g, " ")})`,
      detail:
        typeof detailObj.error === "string"
          ? detailObj.error
          : `Status: ${conflict.status}`,
      timestamp: conflict.created_at,
    });
  }

  events.sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );

  return NextResponse.json({
    item,
    events,
    costLots: lotsRes.error ? [] : (lotsRes.data ?? []),
  });
}
