import type { SupabaseClient } from "@supabase/supabase-js";
import { calculateInventoryNumbers } from "@/lib/listings/inventory-groups";
import { allocateSharedListingStock } from "@/lib/inventory/listing-allocation";

export type StockEventType = "sale" | "cancellation" | "refund" | "restock";

export interface StockEventLineInput {
  inventory_item_id: string;
  quantity: number;
  sku?: string | null;
}

export interface StockEventLineResult {
  inventory_item_id: string;
  quantity: number;
  available_before?: number;
  available_after?: number;
  oversold?: number;
  status?: string;
}

export interface ApplyStockEventResult {
  ok: boolean;
  status: "processed" | "duplicate" | "conflict" | "failed" | "skipped";
  eventKey: string;
  lines: StockEventLineResult[];
  oversoldQuantity: number;
  error?: string;
}

export function buildStockEventKey(params: {
  marketplace: string;
  externalOrderId: string;
  eventType: StockEventType;
  refundId?: string | null;
  lineId?: string | null;
  inventoryItemId?: string | null;
}): string {
  const base = `${params.marketplace.toLowerCase()}:order:${params.externalOrderId}`;
  if (params.eventType === "sale") return `${base}:sale`;
  if (params.eventType === "cancellation") return `${base}:cancel`;
  if (params.eventType === "refund") {
    const parts = [
      params.refundId || "refund",
      params.lineId || params.inventoryItemId || "line",
    ];
    return `${base}:refund:${parts.join(":")}`;
  }
  return `${params.marketplace.toLowerCase()}:restock:${params.externalOrderId}`;
}

export interface ApplyStockEventParams {
  businessId: string;
  marketplace: string;
  externalOrderId: string;
  connectionId?: string | null;
  orderId?: string | null;
  eventType: StockEventType;
  eventKey?: string;
  items: StockEventLineInput[];
}

function isMissingFunctionError(message: string | undefined): boolean {
  const msg = (message || "").toLowerCase();
  return (
    msg.includes("could not find the function") ||
    msg.includes("does not exist") ||
    msg.includes("schema cache")
  );
}

export function isMissingRelationError(error: unknown): boolean {
  const err = error as { code?: string; message?: string } | null;
  const msg = (err?.message || "").toLowerCase();
  return (
    err?.code === "42P01" ||
    err?.code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table")
  );
}

function normalizeRpcResult(
  raw: unknown,
  eventKey: string
): ApplyStockEventResult {
  let obj: Record<string, unknown> = {};
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      obj = {};
    }
  } else if (raw && typeof raw === "object") {
    obj = raw as Record<string, unknown>;
  }
  const rawStatus = String(obj.status || "failed");
  const status: ApplyStockEventResult["status"] =
    rawStatus === "processed" ||
    rawStatus === "duplicate" ||
    rawStatus === "conflict"
      ? rawStatus
      : rawStatus === "skipped"
        ? "skipped"
        : "failed";
  const lines = Array.isArray(obj.lines)
    ? (obj.lines as StockEventLineResult[])
    : [];
  return {
    ok: status === "processed" || status === "duplicate" || status === "conflict",
    status,
    eventKey: typeof obj.event_key === "string" ? obj.event_key : eventKey,
    lines,
    oversoldQuantity: Number(obj.oversold_quantity ?? 0) || 0,
    ...(status === "failed" && typeof obj.error === "string"
      ? { error: obj.error }
      : {}),
  };
}

async function applyStockEventFallback(
  supabase: SupabaseClient,
  params: ApplyStockEventParams,
  eventKey: string
): Promise<ApplyStockEventResult> {
  // Best-effort fallback for databases where migration 0005 is not applied yet.
  // It uses optimistic compare-and-set on quantity/reserved_quantity.
  let eventRowId: string | null = null;
  try {
    const { data: eventRow, error: eventErr } = await supabase
      .from("inventory_order_events")
      .insert({
        business_id: params.businessId,
        marketplace: params.marketplace,
        external_order_id: params.externalOrderId,
        event_key: eventKey,
        event_type: params.eventType,
        connection_id: params.connectionId ?? null,
        order_id: params.orderId ?? null,
        quantity: 0,
        status: "processed",
      })
      .select("id")
      .single();
    if (eventErr) {
      if ((eventErr as { code?: string }).code === "23505") {
        return {
          ok: true,
          status: "duplicate",
          eventKey,
          lines: [],
          oversoldQuantity: 0,
        };
      }
      if (!isMissingRelationError(eventErr)) {
        return {
          ok: false,
          status: "failed",
          eventKey,
          lines: [],
          oversoldQuantity: 0,
          error: eventErr.message,
        };
      }
    } else if (eventRow) {
      eventRowId = (eventRow as { id: string }).id;
    }
  } catch {
    // Continue with fallback updates.
  }

  const lines: StockEventLineResult[] = [];
  let oversoldTotal = 0;
  let status: ApplyStockEventResult["status"] = "processed";

  for (const line of params.items) {
    const qty = Math.max(0, Math.floor(Number(line.quantity) || 0));
    if (!line.inventory_item_id || qty <= 0) continue;

    let applied = false;
    for (let attempt = 0; attempt < 3 && !applied; attempt += 1) {
      const { data: inv, error: fetchErr } = await supabase
        .from("inventory_items")
        .select("*")
        .eq("id", line.inventory_item_id)
        .eq("business_id", params.businessId)
        .maybeSingle();
      if (fetchErr || !inv) break;
      const row = inv as {
        id: string;
        quantity: number;
        reserved_quantity: number;
        sold_quantity?: number | null;
        location_id?: string | null;
      };
      const currentQty = Math.max(0, Number(row.quantity ?? 0));
      const currentReserved = Math.max(0, Number(row.reserved_quantity ?? 0));
      const currentSold = Math.max(0, Number(row.sold_quantity ?? 0));
      const availableBefore = Math.max(0, currentQty - currentReserved);
      let nextQty = currentQty;
      let nextReserved = currentReserved;
      let nextSold = currentSold;
      let delta = 0;
      let movementType = "order_fulfill";
      let oversold = 0;

      if (params.eventType === "sale") {
        oversold = Math.max(0, qty - availableBefore);
        delta = Math.min(qty, currentQty);
        nextQty = Math.max(0, currentQty - delta);
        nextReserved = Math.min(currentReserved, nextQty);
        nextSold = currentSold + delta;
        movementType = "order_fulfill";
      } else if (params.eventType === "restock") {
        delta = qty;
        nextQty = currentQty + qty;
        movementType = "manual_adjustment";
      } else {
        delta = qty;
        nextQty = currentQty + qty;
        nextSold = Math.max(0, currentSold - qty);
        movementType = "order_cancel";
      }

      const update: Record<string, unknown> = {
        quantity: nextQty,
        reserved_quantity: nextReserved,
        listing_status:
          params.eventType === "sale" && nextQty - nextReserved <= 0
            ? "sold_out"
            : undefined,
      };
      // Only write sold_quantity when the column already exists.
      if (row.sold_quantity !== undefined) update.sold_quantity = nextSold;

      const { data: updated, error: updErr } = await supabase
        .from("inventory_items")
        .update(update)
        .eq("id", row.id)
        .eq("business_id", params.businessId)
        .eq("quantity", currentQty)
        .eq("reserved_quantity", currentReserved)
        .select("id")
        .maybeSingle();

      if (updErr) break;
      if (!updated) continue;

      applied = true;
      try {
        await supabase.from("inventory_movements").insert({
          business_id: params.businessId,
          inventory_item_id: row.id,
          from_location_id: params.eventType === "sale" ? row.location_id ?? null : null,
          to_location_id: params.eventType === "sale" ? null : row.location_id ?? null,
          quantity_delta: params.eventType === "sale" ? -delta : delta,
          movement_type: movementType,
          reference_type: "order",
          reference_id: params.orderId ?? null,
          notes: `${params.marketplace} order ${params.externalOrderId} (${params.eventType})`,
        });
      } catch {
        // Movement logging is best effort in the fallback path.
      }

      if (oversold > 0) {
        status = "conflict";
        oversoldTotal += oversold;
        await recordInventoryConflict(supabase, {
          businessId: params.businessId,
          inventoryItemId: row.id,
          connectionId: params.connectionId ?? null,
          conflictType: "oversell",
          severity: "critical",
          details: {
            marketplace: params.marketplace,
            external_order_id: params.externalOrderId,
            requested_quantity: qty,
            available_before: availableBefore,
            oversold_quantity: oversold,
          },
        });
      }

      lines.push({
        inventory_item_id: row.id,
        quantity: qty,
        available_before: availableBefore,
        available_after: Math.max(0, nextQty - nextReserved),
        oversold,
        status: oversold > 0 ? "oversold" : "applied",
      });
    }

    if (!applied) {
      lines.push({
        inventory_item_id: line.inventory_item_id,
        quantity: qty,
        status: "conflict",
      });
    }
  }

  if (eventRowId) {
    try {
      await supabase
        .from("inventory_order_events")
        .update({
          quantity: params.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
          status,
          details: { lines, oversold_quantity: oversoldTotal },
        })
        .eq("id", eventRowId);
    } catch {
      // Ignore audit update failures.
    }
  }

  return {
    ok: true,
    status,
    eventKey,
    lines,
    oversoldQuantity: oversoldTotal,
  };
}

/**
 * Applies a marketplace stock event once. Uses the atomic Postgres RPC when
 * available and falls back to optimistic compare-and-set updates otherwise.
 */
export async function applyInventoryStockEvent(
  supabase: SupabaseClient,
  params: ApplyStockEventParams
): Promise<ApplyStockEventResult> {
  const eventKey =
    params.eventKey ||
    buildStockEventKey({
      marketplace: params.marketplace,
      externalOrderId: params.externalOrderId,
      eventType: params.eventType,
    });
  const items = params.items.filter(
    (item) =>
      Boolean(item.inventory_item_id) &&
      Math.max(0, Math.floor(Number(item.quantity) || 0)) > 0
  );
  if (items.length === 0) {
    return {
      ok: true,
      status: "skipped",
      eventKey,
      lines: [],
      oversoldQuantity: 0,
    };
  }

  try {
    const { data, error } = await supabase.rpc("apply_inventory_stock_event", {
      p_business_id: params.businessId,
      p_event_key: eventKey,
      p_marketplace: params.marketplace,
      p_external_order_id: params.externalOrderId,
      p_connection_id: params.connectionId ?? null,
      p_order_id: params.orderId ?? null,
      p_event_type: params.eventType,
      p_items: items,
    });
    if (!error && data) {
      return normalizeRpcResult(data, eventKey);
    }
    if (error && !isMissingFunctionError(error.message)) {
      return {
        ok: false,
        status: "failed",
        eventKey,
        lines: [],
        oversoldQuantity: 0,
        error: error.message,
      };
    }
  } catch {
    // Fall through to the optimistic fallback.
  }

  return applyStockEventFallback(supabase, params, eventKey);
}

export async function recordInventoryConflict(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    inventoryItemId?: string | null;
    listingId?: string | null;
    connectionId?: string | null;
    conflictType:
      | "oversell"
      | "sync_failure"
      | "quantity_mismatch"
      | "duplicate_listing"
      | "missing_sale"
      | "orphaned_listing"
      | "unmatched_order";
    severity?: "info" | "warning" | "critical";
    details?: Record<string, unknown>;
  }
): Promise<void> {
  try {
    let existingQuery = supabase
      .from("inventory_conflicts")
      .select("id")
      .eq("business_id", params.businessId)
      .eq("conflict_type", params.conflictType)
      .eq("status", "open");
    existingQuery = params.inventoryItemId
      ? existingQuery.eq("inventory_item_id", params.inventoryItemId)
      : existingQuery.is("inventory_item_id", null);
    existingQuery = params.listingId
      ? existingQuery.eq("listing_id", params.listingId)
      : existingQuery.is("listing_id", null);

    const { data: existing, error: existingErr } = await existingQuery
      .limit(1)
      .maybeSingle();
    if (existingErr) return;

    if (existing) {
      await supabase
        .from("inventory_conflicts")
        .update({
          severity: params.severity ?? "warning",
          details: params.details ?? {},
        })
        .eq("id", (existing as { id: string }).id);
      return;
    }

    await supabase.from("inventory_conflicts").insert({
      business_id: params.businessId,
      inventory_item_id: params.inventoryItemId ?? null,
      listing_id: params.listingId ?? null,
      connection_id: params.connectionId ?? null,
      conflict_type: params.conflictType,
      severity: params.severity ?? "warning",
      status: "open",
      details: params.details ?? {},
    });
  } catch {
    // Conflict recording must never break the stock update path.
  }
}

export async function enqueueInventorySyncJob(
  supabase: SupabaseClient,
  input: {
    businessId: string;
    connectionId: string;
    listingId: string;
    inventoryItemId: string;
    provider: string;
    action: "set_quantity" | "end_listing";
    targetQuantity: number;
    reason: string;
  }
): Promise<{ ok: boolean; jobId?: string; error?: string }> {
  const nowIso = new Date().toISOString();
  try {
    // Cancel a stale opposite pending job for the same listing.
    const opposite = input.action === "end_listing" ? "set_quantity" : "end_listing";
    await supabase
      .from("inventory_sync_queue")
      .update({
        status: "completed",
        confirmed_at: nowIso,
        last_error: "Superseded by newer stock update",
        updated_at: nowIso,
      })
      .eq("business_id", input.businessId)
      .eq("listing_id", input.listingId)
      .eq("action", opposite)
      .eq("status", "pending");

    const { data: existing } = await supabase
      .from("inventory_sync_queue")
      .select("id, status")
      .eq("business_id", input.businessId)
      .eq("listing_id", input.listingId)
      .eq("action", input.action)
      .in("status", ["pending", "processing", "failed"])
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing) {
      const row = existing as { id: string; status: string };
      const update: Record<string, unknown> = {
        target_quantity: input.targetQuantity,
        reason: input.reason,
        next_attempt_at: nowIso,
        updated_at: nowIso,
      };
      if (row.status === "failed") {
        update.status = "pending";
        update.attempts = 0;
        update.last_error = null;
      }
      const { data, error } = await supabase
        .from("inventory_sync_queue")
        .update(update)
        .eq("id", row.id)
        .select("id")
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, jobId: (data as { id: string }).id };
    }

    const { data, error } = await supabase
      .from("inventory_sync_queue")
      .insert({
        business_id: input.businessId,
        connection_id: input.connectionId,
        listing_id: input.listingId,
        inventory_item_id: input.inventoryItemId,
        provider: input.provider,
        action: input.action,
        target_quantity: input.targetQuantity,
        reason: input.reason,
        status: "pending",
        next_attempt_at: nowIso,
      })
      .select("id")
      .single();

    if (error) {
      // Unique active queue index race: update the existing active row.
      const { data: raced } = await supabase
        .from("inventory_sync_queue")
        .select("id")
        .eq("business_id", input.businessId)
        .eq("listing_id", input.listingId)
        .eq("action", input.action)
        .in("status", ["pending", "processing"])
        .limit(1)
        .maybeSingle();
      if (raced) {
        await supabase
          .from("inventory_sync_queue")
          .update({
            target_quantity: input.targetQuantity,
            reason: input.reason,
            next_attempt_at: nowIso,
            updated_at: nowIso,
          })
          .eq("id", (raced as { id: string }).id);
        return { ok: true, jobId: (raced as { id: string }).id };
      }
      return { ok: false, error: error.message };
    }
    return { ok: true, jobId: (data as { id: string }).id };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not queue sync job.",
    };
  }
}

export interface QueueSyncResult {
  ok: boolean;
  availableQuantity: number;
  queued: Array<{
    listingId: string;
    connectionId: string;
    action: "set_quantity" | "end_listing";
    targetQuantity: number;
  }>;
  skipped: Array<{ listingId: string; reason: string }>;
  error?: string;
}

/**
 * Finds every active marketplace listing for an inventory item and queues the
 * required quantity update or delist. Ended listings are never relisted here.
 */
export async function queueInventorySyncForItem(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    inventoryItemId: string;
    excludeConnectionId?: string | null;
    excludeListingId?: string | null;
    mode?: "sale" | "restock" | "manual";
    reason: string;
  }
): Promise<QueueSyncResult> {
  const mode = params.mode ?? "manual";
  const { data: inv, error: invErr } = await supabase
    .from("inventory_items")
    .select("id, quantity, reserved_quantity")
    .eq("id", params.inventoryItemId)
    .eq("business_id", params.businessId)
    .maybeSingle();

  if (invErr || !inv) {
    return {
      ok: false,
      availableQuantity: 0,
      queued: [],
      skipped: [],
      error: invErr?.message || "Inventory item not found.",
    };
  }

  const availableQuantity = calculateInventoryNumbers(
    inv as {
      quantity: number | null;
      reserved_quantity: number | null;
      sold_quantity?: number | null;
    }
  ).availableQuantity;

  const { data: listings, error: listErr } = await supabase
    .from("marketplace_listings")
    .select(
      "id, inventory_item_id, connection_id, status, quantity, external_listing_id, external_product_id, external_variant_id, external_offer_id, last_synced_at, created_at, metadata, connection:marketplace_connections(id, provider, status, settings)"
    )
    .eq("business_id", params.businessId)
    .eq("inventory_item_id", params.inventoryItemId)
    .eq("status", "active");

  if (listErr) {
    return {
      ok: false,
      availableQuantity,
      queued: [],
      skipped: [],
      error: listErr.message,
    };
  }

  const queued: QueueSyncResult["queued"] = [];
  const skipped: QueueSyncResult["skipped"] = [];
  const listingRows = (listings ?? []) as Array<{
    id: string;
    inventory_item_id?: string | null;
    connection_id: string;
    status?: string | null;
    quantity?: number | null;
    external_listing_id?: string | null;
    external_product_id?: string | null;
    external_variant_id?: string | null;
    external_offer_id?: string | null;
    last_synced_at?: string | null;
    created_at?: string | null;
    metadata?: Record<string, unknown> | null;
    connection?:
      | {
          id?: string;
          provider?: string | null;
          settings?: Record<string, unknown> | null;
        }
      | Array<{
          id?: string;
          provider?: string | null;
          settings?: Record<string, unknown> | null;
        }>
      | null;
  }>;

  // Allocate shared stock across every active listing. Excluded connections
  // still consume their share so other accounts are not given stock that is
  // already advertised on the marketplace that processed the sale.
  const allocationByListing = new Map(
    allocateSharedListingStock({
      availableQuantity,
      listings: listingRows,
      reason:
        mode === "sale"
          ? "marketplace_sale"
          : mode === "restock"
            ? "order_cancellation"
            : "manual_listing_sync",
    }).map((target) => [target.listingId, target] as const)
  );

  for (const listing of listingRows) {
    const conn = Array.isArray(listing.connection)
      ? listing.connection[0] ?? null
      : listing.connection;
    const target = allocationByListing.get(listing.id);
    if (!target) continue;

    if (params.excludeListingId && listing.id === params.excludeListingId) {
      skipped.push({ listingId: listing.id, reason: "Sale already processed on this listing." });
      continue;
    }
    if (
      params.excludeConnectionId &&
      listing.connection_id === params.excludeConnectionId
    ) {
      skipped.push({ listingId: listing.id, reason: "Marketplace already has the order." });
      continue;
    }
    const settings =
      conn?.settings && typeof conn.settings === "object" ? conn.settings : {};
    if (mode === "restock" && settings.autoSyncInventory === false) {
      skipped.push({ listingId: listing.id, reason: "Automatic restock sync is off for this connection." });
      continue;
    }

    const provider = conn?.provider ?? "unknown";
    const result = await enqueueInventorySyncJob(supabase, {
      businessId: params.businessId,
      connectionId: listing.connection_id,
      listingId: listing.id,
      inventoryItemId: params.inventoryItemId,
      provider,
      action: target.action,
      targetQuantity: target.targetQuantity,
      reason: target.isDuplicate ? "duplicate_listing_stock_guard" : params.reason,
    });
    if (result.ok) {
      queued.push({
        listingId: listing.id,
        connectionId: listing.connection_id,
        action: target.action,
        targetQuantity: target.targetQuantity,
      });
    } else {
      skipped.push({ listingId: listing.id, reason: result.error || "Could not queue." });
    }
  }

  return { ok: true, availableQuantity, queued, skipped };
}

// ============================================================================
// RECONCILIATION PLANNER
// ============================================================================

export interface ReconciliationPlanInput {
  inventoryItems: Array<{
    id: string;
    quantity: number | null;
    reserved_quantity: number | null;
    sold_quantity?: number | null;
  }>;
  listings: Array<{
    id: string;
    inventory_item_id: string | null;
    connection_id: string | null;
    status: string | null;
    quantity: number | null;
    last_error?: string | null;
    provider?: string | null;
    external_listing_id?: string | null;
    external_product_id?: string | null;
    external_variant_id?: string | null;
    external_offer_id?: string | null;
    last_synced_at?: string | null;
    created_at?: string | null;
    metadata?: Record<string, unknown> | null;
  }>;
  orders?: Array<{
    id: string;
    marketplace: string;
    external_order_id: string;
    order_status: string | null;
    stock_deducted: boolean | null;
    stock_restored: boolean | null;
    order_date?: string | null;
  }>;
  unmatchedOrderItems?: Array<{
    orderId: string;
    sku: string | null;
    cardName: string;
  }>;
  now?: number;
  saleGraceMs?: number;
}

export interface ReconciliationRepair {
  listingId: string;
  inventoryItemId: string;
  connectionId: string | null;
  provider: string | null;
  action: "set_quantity" | "end_listing";
  targetQuantity: number;
  reason: string;
}

export interface ReconciliationConflict {
  conflictType:
    | "oversell"
    | "sync_failure"
    | "quantity_mismatch"
    | "duplicate_listing"
    | "missing_sale"
    | "orphaned_listing"
    | "unmatched_order";
  severity: "info" | "warning" | "critical";
  inventoryItemId?: string | null;
  listingId?: string | null;
  connectionId?: string | null;
  details: Record<string, unknown>;
}

export interface ReconciliationPlan {
  repairs: ReconciliationRepair[];
  conflicts: ReconciliationConflict[];
  summary: {
    inventoryItems: number;
    listingsChecked: number;
    repairsQueued: number;
    conflictsFound: number;
  };
}

export function planInventoryReconciliation(
  input: ReconciliationPlanInput
): ReconciliationPlan {
  const now = input.now ?? Date.now();
  const grace = input.saleGraceMs ?? 15 * 60 * 1000;
  const inventoryById = new Map(
    input.inventoryItems.map((item) => [item.id, item] as const)
  );
  const repairs: ReconciliationRepair[] = [];
  const conflicts: ReconciliationConflict[] = [];
  const seenRepair = new Set<string>();
  const addRepair = (repair: ReconciliationRepair) => {
    const key = `${repair.listingId}:${repair.action}:${repair.targetQuantity}`;
    if (seenRepair.has(key)) return;
    seenRepair.add(key);
    repairs.push(repair);
  };

  const activeByConnection = new Map<string, string[]>();
  const activeByItem = new Map<
    string,
    Array<
      ReconciliationPlanInput["listings"][number] & { connection_id: string }
    >
  >();
  for (const listing of input.listings) {
    if ((listing.status || "").toLowerCase() !== "active") continue;
    if (!listing.inventory_item_id || !listing.connection_id) continue;
    const key = `${listing.inventory_item_id}:${listing.connection_id}`;
    const list = activeByConnection.get(key) ?? [];
    list.push(listing.id);
    activeByConnection.set(key, list);
    const itemList = activeByItem.get(listing.inventory_item_id) ?? [];
    itemList.push({ ...listing, connection_id: listing.connection_id });
    activeByItem.set(listing.inventory_item_id, itemList);
  }

  // Allocate shared available stock across all active listings of each item so
  // duplicate or cross-channel listings never advertise the full stock each.
  const allocationByListing = new Map<
    string,
    ReturnType<typeof allocateSharedListingStock>[number]
  >();
  for (const [inventoryItemId, itemListings] of activeByItem) {
    const inv = inventoryById.get(inventoryItemId);
    if (!inv) continue;
    const available = calculateInventoryNumbers(inv).availableQuantity;
    const targets = allocateSharedListingStock({
      availableQuantity: available,
      listings: itemListings,
      reason: "reconciliation_quantity_mismatch",
    });
    for (const target of targets) {
      allocationByListing.set(target.listingId, target);
    }
  }
  for (const [key, ids] of activeByConnection) {
    if (ids.length <= 1) continue;
    const [inventoryItemId, connectionId] = key.split(":");
    const duplicate = input.listings.find((listing) => listing.id === ids[ids.length - 1]);
    conflicts.push({
      conflictType: "duplicate_listing",
      severity: "critical",
      inventoryItemId,
      listingId: duplicate?.id ?? null,
      connectionId,
      details: {
        active_listing_ids: ids,
        message: "More than one active listing exists on the same marketplace connection.",
      },
    });
  }

  for (const listing of input.listings) {
    const status = (listing.status || "").toLowerCase();
    if (!listing.inventory_item_id) {
      conflicts.push({
        conflictType: "orphaned_listing",
        severity: "warning",
        listingId: listing.id,
        connectionId: listing.connection_id,
        details: { message: "Marketplace listing has no inventory item." },
      });
      continue;
    }
    const inv = inventoryById.get(listing.inventory_item_id);
    if (!inv) {
      conflicts.push({
        conflictType: "orphaned_listing",
        severity: "warning",
        inventoryItemId: listing.inventory_item_id,
        listingId: listing.id,
        connectionId: listing.connection_id,
        details: { message: "Marketplace listing references a missing inventory item." },
      });
      continue;
    }
    if (status === "ended") continue;

    const available = calculateInventoryNumbers(inv).availableQuantity;
    const listingQty = Math.max(0, Number(listing.quantity ?? 0) || 0);
    const repairBase = {
      listingId: listing.id,
      inventoryItemId: listing.inventory_item_id,
      connectionId: listing.connection_id,
      provider: listing.provider ?? null,
    };

    if (status === "active") {
      if (available <= 0) {
        if (listingQty > 0) {
          addRepair({
            ...repairBase,
            action: "end_listing",
            targetQuantity: 0,
            reason: "reconciliation_sold_out",
          });
          conflicts.push({
            conflictType: "oversell",
            severity: "critical",
            inventoryItemId: listing.inventory_item_id,
            listingId: listing.id,
            connectionId: listing.connection_id,
            details: {
              message: "Active listing remains live with published quantity while inventory is sold out.",
              listing_quantity: listingQty,
              available_quantity: available,
            },
          });
        }
        if (listing.last_error) {
          conflicts.push({
            conflictType: "sync_failure",
            severity: "critical",
            inventoryItemId: listing.inventory_item_id,
            listingId: listing.id,
            connectionId: listing.connection_id,
            details: {
              message: "Marketplace listing has an unresolved sync error while inventory is sold out.",
              last_error: listing.last_error,
            },
          });
        }
      } else {
        const target = allocationByListing.get(listing.id);
        const targetQty = target ? target.targetQuantity : available;
        if (listingQty !== targetQty) {
          addRepair({
            ...repairBase,
            action: "set_quantity",
            targetQuantity: targetQty,
            reason: target?.isDuplicate
              ? "duplicate_listing_stock_guard"
              : "reconciliation_quantity_mismatch",
          });
        }
        if (listingQty > available) {
          conflicts.push({
            conflictType: "oversell",
            severity: "critical",
            inventoryItemId: listing.inventory_item_id,
            listingId: listing.id,
            connectionId: listing.connection_id,
            details: {
              message: "Marketplace listing quantity exceeds available inventory.",
              listing_quantity: listingQty,
              available_quantity: available,
            },
          });
        }
      }
    } else if (listingQty !== available) {
      conflicts.push({
        conflictType: "quantity_mismatch",
        severity: "warning",
        inventoryItemId: listing.inventory_item_id,
        listingId: listing.id,
        connectionId: listing.connection_id,
        details: {
          listing_status: status,
          listing_quantity: listingQty,
          available_quantity: available,
        },
      });
    }
  }

  for (const order of input.orders ?? []) {
    const status = (order.order_status || "").toLowerCase();
    if (status === "canceled") {
      if (order.stock_deducted && !order.stock_restored) {
        conflicts.push({
          conflictType: "missing_sale",
          severity: "warning",
          details: {
            kind: "unrestored_cancellation",
            order_id: order.id,
            marketplace: order.marketplace,
            external_order_id: order.external_order_id,
          },
        });
      }
      continue;
    }
    if (!order.stock_deducted) {
      const orderTime = order.order_date ? new Date(order.order_date).getTime() : 0;
      if (!orderTime || now - orderTime > grace) {
        conflicts.push({
          conflictType: "missing_sale",
          severity: "warning",
          details: {
            kind: "undeducted_sale",
            order_id: order.id,
            marketplace: order.marketplace,
            external_order_id: order.external_order_id,
          },
        });
      }
    }
  }

  for (const unmatched of input.unmatchedOrderItems ?? []) {
    conflicts.push({
      conflictType: "unmatched_order",
      severity: "warning",
      details: {
        order_id: unmatched.orderId,
        sku: unmatched.sku,
        card_name: unmatched.cardName,
      },
    });
  }

  return {
    repairs,
    conflicts,
    summary: {
      inventoryItems: input.inventoryItems.length,
      listingsChecked: input.listings.length,
      repairsQueued: repairs.length,
      conflictsFound: conflicts.length,
    },
  };
}

export async function reconcileBusinessInventory(
  supabase: SupabaseClient,
  params: { businessId: string; now?: number }
): Promise<{
  ok: boolean;
  repairsQueued: number;
  conflictsRecorded: number;
  error?: string;
}> {
  const [{ data: inventoryItems, error: invErr }, { data: listingRows, error: listErr }, { data: orderRows }, { data: unmatchedRows }] =
    await Promise.all([
      supabase
        .from("inventory_items")
        .select("id, quantity, reserved_quantity")
        .eq("business_id", params.businessId),
      supabase
        .from("marketplace_listings")
        .select(
          "id, inventory_item_id, connection_id, status, quantity, external_listing_id, external_product_id, external_variant_id, external_offer_id, last_synced_at, created_at, metadata, last_error, connection:marketplace_connections(id, provider)"
        )
        .eq("business_id", params.businessId)
        .neq("status", "ended"),
      supabase
        .from("orders")
        .select(
          "id, marketplace, external_order_id, order_status, stock_deducted, stock_restored, order_date"
        )
        .eq("business_id", params.businessId)
        .order("order_date", { ascending: false })
        .limit(200),
      supabase
        .from("order_items")
        .select("order_id, sku, card_name")
        .eq("business_id", params.businessId)
        .is("inventory_item_id", null)
        .limit(100),
    ]);

  if (invErr || listErr) {
    return {
      ok: false,
      repairsQueued: 0,
      conflictsRecorded: 0,
      error: invErr?.message || listErr?.message || "Could not load inventory for reconciliation.",
    };
  }

  const listings = (listingRows ?? []).map((raw) => {
    const row = raw as {
      id: string;
      inventory_item_id: string | null;
      connection_id: string | null;
      status: string | null;
      quantity: number | null;
      last_error: string | null;
      external_listing_id?: string | null;
      external_product_id?: string | null;
      external_variant_id?: string | null;
      external_offer_id?: string | null;
      last_synced_at?: string | null;
      created_at?: string | null;
      metadata?: Record<string, unknown> | null;
      connection?:
        | { id?: string; provider?: string | null }
        | Array<{ id?: string; provider?: string | null }>
        | null;
    };
    const conn = Array.isArray(row.connection) ? row.connection[0] ?? null : row.connection;
    return {
      id: row.id,
      inventory_item_id: row.inventory_item_id,
      connection_id: row.connection_id,
      status: row.status,
      quantity: row.quantity,
      last_error: row.last_error,
      provider: conn?.provider ?? null,
      external_listing_id:
        (row.external_listing_id as string | null | undefined) ?? null,
      external_product_id:
        (row.external_product_id as string | null | undefined) ?? null,
      external_variant_id:
        (row.external_variant_id as string | null | undefined) ?? null,
      external_offer_id:
        (row.external_offer_id as string | null | undefined) ?? null,
      last_synced_at:
        (row.last_synced_at as string | null | undefined) ?? null,
      created_at: (row.created_at as string | null | undefined) ?? null,
      metadata:
        row.metadata && typeof row.metadata === "object"
          ? (row.metadata as Record<string, unknown>)
          : null,
    };
  });

  const plan = planInventoryReconciliation({
    inventoryItems: (inventoryItems ?? []) as ReconciliationPlanInput["inventoryItems"],
    listings,
    orders: (orderRows ?? []) as ReconciliationPlanInput["orders"],
    unmatchedOrderItems: (unmatchedRows ?? []).map((raw) => {
      const row = raw as { order_id: string; sku: string | null; card_name: string };
      return { orderId: row.order_id, sku: row.sku, cardName: row.card_name };
    }),
    now: params.now,
  });

  for (const repair of plan.repairs) {
    const listing = listings.find((item) => item.id === repair.listingId);
    if (!listing?.connection_id) continue;
    await enqueueInventorySyncJob(supabase, {
      businessId: params.businessId,
      connectionId: listing.connection_id,
      listingId: repair.listingId,
      inventoryItemId: repair.inventoryItemId,
      provider: repair.provider ?? listing.provider ?? "unknown",
      action: repair.action,
      targetQuantity: repair.targetQuantity,
      reason: repair.reason,
    });
  }

  for (const conflict of plan.conflicts) {
    await recordInventoryConflict(supabase, {
      businessId: params.businessId,
      inventoryItemId: conflict.inventoryItemId,
      listingId: conflict.listingId,
      connectionId: conflict.connectionId,
      conflictType: conflict.conflictType,
      severity: conflict.severity,
      details: conflict.details,
    });
  }

  return {
    ok: true,
    repairsQueued: plan.repairs.length,
    conflictsRecorded: plan.conflicts.length,
  };
}
