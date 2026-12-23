import type { SupabaseClient } from "@supabase/supabase-js";
import {
  PICKING_STATUS_LABELS,
  formatOrderNumberLabel,
  getMarketplaceOrderNumber,
  normalizePickListStatus,
  normalizePickingStatus,
  resolveOrderPaymentStatus,
  resolveOrderPickingStatus,
  type PickListStatus,
  type PickingStatus,
} from "./helpers";

type Row = Record<string, unknown>;

export const ACTIVE_PICK_LIST_STATUSES = [
  "ready",
  "picking",
  "picked",
  "open",
  "in_progress",
] as const;

export interface OrderRecord {
  id: string;
  business_id: string;
  external_order_id: string;
  marketplace: string;
  order_status: string | null;
  fulfillment_status: string | null;
  picking_status?: string | null;
  payment_status?: string | null;
  order_date?: string | null;
  total_value?: number | string | null;
  currency?: string | null;
  raw_payload?: unknown;
}

export interface OrderItemRecord {
  id: string;
  business_id: string;
  order_id: string;
  inventory_item_id: string | null;
  sku: string | null;
  card_name: string;
  card_number: string | null;
  quantity: number;
  unit_price?: number | null;
  location_snapshot: string | null;
}

interface InventoryRecord {
  id: string;
  sku: string | null;
  card_name: string | null;
  set_name: string | null;
  card_number: string | null;
  condition: string | null;
  currency: string | null;
  quantity: number | null;
  reserved_quantity: number | null;
  location_id: string | null;
}

interface LocationRecord {
  id: string;
  path: string | null;
  name: string | null;
  code: string | null;
}

export interface PickListRecord {
  id: string;
  business_id: string;
  name: string;
  list_type: string;
  status: string;
  batch_number?: string | null;
  idempotency_key?: string | null;
  started_at?: string | null;
  picked_at?: string | null;
  completed_at?: string | null;
  printed_at?: string | null;
  print_count?: number | null;
  created_at: string;
  created_by?: string | null;
  is_duplicate?: boolean;
  duplicate_of?: string | null;
  items?: PickListDisplayItem[];
}

export interface PickListDisplayItem {
  id: string;
  pick_list_id: string;
  order_id: string;
  order_item_id: string;
  inventory_item_id: string | null;
  location_path: string;
  quantity_required: number;
  quantity_picked: number;
  is_picked: boolean;
  picked_by?: string | null;
  picked_at?: string | null;
  order: {
    id: string;
    external_order_id: string;
    order_number: string;
    marketplace: string;
    order_status?: string | null;
    fulfillment_status?: string | null;
  } | null;
  order_item: {
    id?: string;
    sku: string | null;
    card_name: string;
    card_number: string | null;
  } | null;
  inventory_item: {
    id: string;
    sku: string | null;
    card_name: string | null;
    set_name: string | null;
    card_number: string | null;
    condition: string | null;
    currency: string | null;
    location_path: string | null;
  } | null;
}

function toRows<T>(data: unknown): T[] {
  return Array.isArray(data) ? (data as T[]) : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function locationLabel(location: LocationRecord | undefined): string {
  if (!location) return "Unassigned";
  return location.path || location.name || location.code || "Unassigned";
}

function displayBatchNumber(pickList: { batch_number?: string | null; id: string; created_at?: string | null }): string {
  if (pickList.batch_number) return pickList.batch_number;
  const created = pickList.created_at ? new Date(pickList.created_at) : new Date();
  const stamp = Number.isNaN(created.getTime())
    ? "00000000"
    : `${created.getUTCFullYear()}${String(created.getUTCMonth() + 1).padStart(2, "0")}${String(created.getUTCDate()).padStart(2, "0")}`;
  return `PL-${stamp}-${pickList.id.slice(0, 6).toUpperCase()}`;
}

function makeBatchNumber(): string {
  const now = new Date();
  const stamp = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}${String(now.getUTCDate()).padStart(2, "0")}`;
  const suffix =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 4).toUpperCase()
      : Math.random().toString(36).slice(2, 6).toUpperCase();
  return `PL-${stamp}-${suffix}`;
}

function isUniqueViolation(error: unknown): boolean {
  if (!error) return false;
  const record = error as { code?: string; message?: string; details?: string };
  return (
    record.code === "23505" ||
    /duplicate key|unique constraint/i.test(`${record.message ?? ""} ${record.details ?? ""}`)
  );
}

function isMissingRelationError(error: unknown): boolean {
  if (!error) return false;
  const record = error as { code?: string; message?: string; details?: string };
  return (
    record.code === "42P01" ||
    record.code === "PGRST205" ||
    /pick_batch_orders|pick_batch_events|schema cache/i.test(
      `${record.message ?? ""} ${record.details ?? ""}`
    )
  );
}

interface ActiveAssignment {
  pickListId: string;
  label: string;
}

/**
 * Active order-to-batch assignments come from pick_batch_orders, which has a
 * unique index on active order_id values. The legacy fallback keeps the app
 * usable before migration 0025 is applied.
 */
async function loadActiveAssignments(
  supabase: SupabaseClient,
  businessId: string,
  orderIds: string[]
): Promise<Map<string, ActiveAssignment>> {
  const assignments = new Map<string, ActiveAssignment>();
  if (orderIds.length === 0) return assignments;

  const { data: activeRows, error: activeError } = await supabase
    .from("pick_batch_orders")
    .select("order_id, pick_list_id")
    .eq("business_id", businessId)
    .eq("is_active", true)
    .in("order_id", orderIds);
  const rows = toRows<{ order_id: string; pick_list_id: string }>(activeRows);
  if (!activeError) {
    if (rows.length === 0) return assignments;
    const listIds = Array.from(new Set(rows.map((row) => row.pick_list_id)));
    const { data: listData } = await supabase
      .from("pick_lists")
      .select("id, name, batch_number")
      .eq("business_id", businessId)
      .in("id", listIds);
    const listMap = new Map(
      toRows<{ id: string; name: string; batch_number?: string | null }>(listData).map(
        (list) => [list.id, list]
      )
    );
    for (const row of rows) {
      const list = listMap.get(row.pick_list_id);
      assignments.set(row.order_id, {
        pickListId: row.pick_list_id,
        label: list?.batch_number || list?.name || row.pick_list_id,
      });
    }
    return assignments;
  }

  if (!isMissingRelationError(activeError)) return assignments;

  const { data: activeListsData } = await supabase
    .from("pick_lists")
    .select("id, name, batch_number, status")
    .eq("business_id", businessId)
    .in("status", [...ACTIVE_PICK_LIST_STATUSES]);
  const activeLists = toRows<{
    id: string;
    name: string;
    batch_number?: string | null;
    status: string;
  }>(activeListsData);
  const activeListIds = activeLists.map((list) => list.id);
  if (activeListIds.length === 0) return assignments;
  const activeListMap = new Map(activeLists.map((list) => [list.id, list]));
  const { data: activeItemsData } = await supabase
    .from("pick_list_items")
    .select("order_id, pick_list_id")
    .eq("business_id", businessId)
    .in("pick_list_id", activeListIds)
    .in("order_id", orderIds);
  for (const row of toRows<{ order_id: string; pick_list_id: string }>(activeItemsData)) {
    const list = activeListMap.get(row.pick_list_id);
    assignments.set(row.order_id, {
      pickListId: row.pick_list_id,
      label: list?.batch_number || list?.name || row.pick_list_id,
    });
  }
  return assignments;
}

export interface PickValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  orders: OrderRecord[];
  itemsByOrder: Map<string, OrderItemRecord[]>;
  lineDetails: Map<string, { locationPath: string; shortage: boolean }>;
  activeAssignments: Map<string, ActiveAssignment>;
}

/**
 * Validate order selection before creating a pick batch.
 * Looks at real order rows, order items, inventory links, existing reservations,
 * and active pick assignments. It never changes stock or marketplace status.
 */
export async function validatePickListRequest(
  supabase: SupabaseClient,
  params: { businessId: string; orderIds: string[] }
): Promise<PickValidationResult> {
  const orderIds = Array.from(new Set(params.orderIds));
  const errors: string[] = [];
  const warnings: string[] = [];
  const itemsByOrder = new Map<string, OrderItemRecord[]>();
  const lineDetails = new Map<string, { locationPath: string; shortage: boolean }>();
  const activeAssignments = new Map<string, ActiveAssignment>();

  const { data: ordersData, error: ordersErr } = await supabase
    .from("orders")
    .select("*")
    .eq("business_id", params.businessId)
    .in("id", orderIds);
  if (ordersErr) {
    return {
      ok: false,
      errors: [`Could not load selected orders: ${ordersErr.message}`],
      warnings,
      orders: [],
      itemsByOrder,
      lineDetails,
      activeAssignments,
    };
  }
  const orders = toRows<OrderRecord>(ordersData);
  const orderMap = new Map(orders.map((order) => [order.id, order]));
  if (orders.length !== orderIds.length) {
    errors.push("One or more selected orders were not found.");
  }

  const { data: itemsData, error: itemsErr } = await supabase
    .from("order_items")
    .select("*")
    .eq("business_id", params.businessId)
    .in("order_id", orderIds);
  if (itemsErr) {
    errors.push(`Could not load order items: ${itemsErr.message}`);
  }
  for (const item of toRows<OrderItemRecord>(itemsData)) {
    const list = itemsByOrder.get(item.order_id) ?? [];
    list.push(item);
    itemsByOrder.set(item.order_id, list);
  }

  const loadedAssignments = await loadActiveAssignments(
    supabase,
    params.businessId,
    orderIds
  );
  for (const [orderId, assignment] of loadedAssignments) {
    activeAssignments.set(orderId, assignment);
  }

  const inventoryIds = Array.from(
    new Set(
      toRows<OrderItemRecord>(itemsData)
        .map((item) => item.inventory_item_id)
        .filter((id): id is string => Boolean(id))
    )
  );
  const inventoryMap = new Map<string, InventoryRecord>();
  const locationMap = new Map<string, LocationRecord>();
  if (inventoryIds.length > 0) {
    const { data: inventoryData } = await supabase
      .from("inventory_items")
      .select(
        "id, sku, card_name, set_name, card_number, condition, currency, quantity, reserved_quantity, location_id"
      )
      .eq("business_id", params.businessId)
      .in("id", inventoryIds);
    for (const inv of toRows<InventoryRecord>(inventoryData)) {
      inventoryMap.set(inv.id, inv);
    }
    const locationIds = Array.from(
      new Set(
        toRows<InventoryRecord>(inventoryData)
          .map((inv) => inv.location_id)
          .filter((id): id is string => Boolean(id))
      )
    );
    if (locationIds.length > 0) {
      const { data: locationsData } = await supabase
        .from("inventory_locations")
        .select("id, path, name, code")
        .eq("business_id", params.businessId)
        .in("id", locationIds);
      for (const location of toRows<LocationRecord>(locationsData)) {
        locationMap.set(location.id, location);
      }
    }
  }

  // Existing manual-order reservations are stored as order_reserve movements.
  // Treat those lines as already reserved so pick list creation never reserves twice.
  const reservedLines = new Set<string>();
  if (orderIds.length > 0) {
    const { data: reserveMovements } = await supabase
      .from("inventory_movements")
      .select("reference_id, inventory_item_id, movement_type")
      .eq("business_id", params.businessId)
      .eq("reference_type", "order")
      .eq("movement_type", "order_reserve")
      .in("reference_id", orderIds);
    for (const movement of toRows<{
      reference_id: string;
      inventory_item_id: string;
    }>(reserveMovements)) {
      reservedLines.add(`${movement.reference_id}:${movement.inventory_item_id}`);
    }
  }

  for (const orderId of orderIds) {
    const order = orderMap.get(orderId);
    if (!order) continue;
    const label = formatOrderNumberLabel(getMarketplaceOrderNumber(order));
    const orderStatus = String(order.order_status ?? "").toLowerCase();
    const fulfillmentStatus = String(order.fulfillment_status ?? "").toLowerCase();
    const pickingStatus = resolveOrderPickingStatus(order);
    const paymentStatus = resolveOrderPaymentStatus(order);

    if (orderStatus === "canceled" || fulfillmentStatus === "canceled") {
      errors.push(`Order ${label} is canceled and cannot be picked.`);
      continue;
    }
    if (["refunded", "voided", "failed"].includes(paymentStatus)) {
      errors.push(`Order ${label} payment status is ${paymentStatus} and cannot be picked.`);
      continue;
    }
    if (
      orderStatus === "completed" ||
      orderStatus === "shipped" ||
      orderStatus === "packed" ||
      fulfillmentStatus === "shipped" ||
      fulfillmentStatus === "delivered" ||
      fulfillmentStatus === "packed"
    ) {
      errors.push(`Order ${label} is already shipped, packed, or completed.`);
      continue;
    }
    if (pickingStatus === "packed") {
      errors.push(`Order ${label} is already packed.`);
      continue;
    }
    const activeBatch = activeAssignments.get(order.id);
    if (activeBatch) {
      errors.push(`Order ${label} is already assigned to active pick batch ${activeBatch.label}.`);
      continue;
    }
    if (pickingStatus === "picked") {
      errors.push(`Order ${label} is already marked picked and cannot be added to another batch.`);
      continue;
    }

    const lines = itemsByOrder.get(order.id) ?? [];
    if (lines.length === 0) {
      errors.push(`Order ${label} has no line items to pick.`);
      continue;
    }

    for (const line of lines) {
      const inv = line.inventory_item_id
        ? inventoryMap.get(line.inventory_item_id)
        : undefined;
      if (!line.inventory_item_id || !inv) {
        errors.push(
          `Order ${label}: ${line.card_name || "line item"} is not linked to an inventory item.`
        );
        continue;
      }
      const location = inv.location_id ? locationMap.get(inv.location_id) : undefined;
      const storedLocation = text(line.location_snapshot);
      const locationPath =
        storedLocation || locationLabel(location);
      const isReserved = reservedLines.has(`${order.id}:${inv.id}`);
      const available = Math.max(
        0,
        Number(inv.quantity ?? 0) - Number(inv.reserved_quantity ?? 0)
      );
      const shortage = !isReserved && available < Number(line.quantity ?? 0);
      if (shortage) {
        warnings.push(
          `Short stock for ${inv.card_name || line.card_name} (${inv.sku || line.sku || "no SKU"}): need ${line.quantity}, available ${available}. Picking can continue with a shortage.`
        );
      }
      lineDetails.set(line.id, { locationPath, shortage });
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    orders,
    itemsByOrder,
    lineDetails,
    activeAssignments,
  };
}

export type CreatePickListResult =
  | {
      ok: true;
      pickList: PickListRecord;
      itemCount: number;
      warnings: string[];
      idempotent: boolean;
      reusedExisting: boolean;
    }
  | {
      ok: false;
      status: number;
      error: string;
      details?: string[];
      warnings?: string[];
    };

async function loadExistingBatchResult(
  supabase: SupabaseClient,
  businessId: string,
  pickListId: string,
  options?: { idempotent?: boolean; warnings?: string[] }
): Promise<CreatePickListResult | null> {
  const { data: existing } = await supabase
    .from("pick_lists")
    .select("*")
    .eq("id", pickListId)
    .eq("business_id", businessId)
    .maybeSingle();
  if (!existing) return null;
  const list = existing as PickListRecord;
  const { data: existingItems } = await supabase
    .from("pick_list_items")
    .select("id")
    .eq("business_id", businessId)
    .eq("pick_list_id", list.id);
  return {
    ok: true,
    pickList: list,
    itemCount: toRows<{ id: string }>(existingItems).length,
    warnings: options?.warnings ?? [],
    idempotent: options?.idempotent ?? false,
    reusedExisting: !options?.idempotent,
  };
}

async function findExistingActiveBatchForOrders(
  supabase: SupabaseClient,
  businessId: string,
  orderIds: string[]
): Promise<CreatePickListResult | null> {
  const assignments = await loadActiveAssignments(supabase, businessId, orderIds);
  for (const orderId of orderIds) {
    const assignment = assignments.get(orderId);
    if (assignment) {
      const result = await loadExistingBatchResult(
        supabase,
        businessId,
        assignment.pickListId
      );
      if (result) return result;
    }
  }
  return null;
}

async function cleanupNewBatch(
  supabase: SupabaseClient,
  businessId: string,
  pickListId: string
): Promise<void> {
  await supabase
    .from("pick_list_items")
    .delete()
    .eq("pick_list_id", pickListId)
    .eq("business_id", businessId);
  await supabase
    .from("pick_batch_orders")
    .delete()
    .eq("pick_list_id", pickListId)
    .eq("business_id", businessId);
  await supabase
    .from("pick_lists")
    .delete()
    .eq("id", pickListId)
    .eq("business_id", businessId);
}

/**
 * Create a persistent pick batch with a stable batch number, idempotency key,
 * per-order allocations, and no inventory or marketplace status side effects.
 * The pick_batch_orders unique index prevents concurrent duplicate assignments.
 */
export async function createPickList(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    userId: string;
    orderIds: string[];
    name?: string;
    listType?: "individual" | "batch";
    idempotencyKey?: string | null;
  }
): Promise<CreatePickListResult> {
  const orderIds = Array.from(new Set(params.orderIds));
  const idempotencyKey = text(params.idempotencyKey) || null;

  if (idempotencyKey) {
    const { data: existing } = await supabase
      .from("pick_lists")
      .select("*")
      .eq("business_id", params.businessId)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (existing) {
      const reused = await loadExistingBatchResult(
        supabase,
        params.businessId,
        (existing as PickListRecord).id,
        { idempotent: true }
      );
      if (reused) return reused;
    }
  }

  const validation = await validatePickListRequest(supabase, {
    businessId: params.businessId,
    orderIds,
  });
  if (!validation.ok) {
    const selectedAssignments = orderIds.map((id) =>
      validation.activeAssignments.get(id)
    );
    const firstBatchId = selectedAssignments[0]?.pickListId;
    const allAssignedToSameBatch =
      Boolean(firstBatchId) &&
      selectedAssignments.every((assignment) => assignment?.pickListId === firstBatchId);
    const onlyAssignmentErrors = validation.errors.every((error) =>
      error.includes("already assigned to active pick batch")
    );
    if (allAssignedToSameBatch && onlyAssignmentErrors && firstBatchId) {
      const existingBatch = await loadExistingBatchResult(
        supabase,
        params.businessId,
        firstBatchId,
        { warnings: validation.warnings }
      );
      if (existingBatch) return existingBatch;
    }
    return {
      ok: false,
      status: validation.errors.some((e) => e.includes("not found")) ? 404 : 409,
      error: validation.errors[0] || "Selected orders are not eligible for picking.",
      details: validation.errors,
      warnings: validation.warnings,
    };
  }

  const orderedOrders = orderIds
    .map((id) => validation.orders.find((order) => order.id === id))
    .filter((order): order is OrderRecord => Boolean(order));
  const listType = orderedOrders.length === 1 ? "individual" : (params.listType ?? "batch");
  const batchNumber = makeBatchNumber();
  const defaultName =
    listType === "individual"
      ? `Pick List — Order ${
          orderedOrders[0]
            ? formatOrderNumberLabel(getMarketplaceOrderNumber(orderedOrders[0]))
            : ""
        }`
      : `Pick Batch ${batchNumber}`;
  const now = new Date().toISOString();

  const { data: inserted, error: insertErr } = await supabase
    .from("pick_lists")
    .insert({
      business_id: params.businessId,
      name: text(params.name) || defaultName,
      list_type: listType,
      status: "ready",
      batch_number: batchNumber,
      idempotency_key: idempotencyKey,
      created_by: params.userId,
      print_count: 0,
      settings: {},
      created_at: now,
    })
    .select("*")
    .single();

  if (insertErr || !inserted) {
    if (isUniqueViolation(insertErr) && idempotencyKey) {
      const { data: existing } = await supabase
        .from("pick_lists")
        .select("*")
        .eq("business_id", params.businessId)
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();
      if (existing) {
        const reused = await loadExistingBatchResult(
          supabase,
          params.businessId,
          (existing as PickListRecord).id,
          { idempotent: true }
        );
        if (reused) return reused;
      }
    }
    return {
      ok: false,
      status: 500,
      error: insertErr?.message || "Failed to create pick list.",
      warnings: validation.warnings,
    };
  }

  const pickList = inserted as PickListRecord;

  // Reserve every order in the batch through the unique active assignment table.
  // If another request wins the race, the unique index rejects this insert.
  const batchOrderRows = orderedOrders.map((order) => ({
    business_id: params.businessId,
    pick_list_id: pickList.id,
    order_id: order.id,
    is_active: true,
  }));
  const { error: assignmentErr } = await supabase
    .from("pick_batch_orders")
    .insert(batchOrderRows);
  if (assignmentErr) {
    if (isUniqueViolation(assignmentErr)) {
      await cleanupNewBatch(supabase, params.businessId, pickList.id);
      const existingBatch = await findExistingActiveBatchForOrders(
        supabase,
        params.businessId,
        orderIds
      );
      if (existingBatch) {
        return { ...existingBatch, warnings: validation.warnings };
      }
      return {
        ok: false,
        status: 409,
        error: "One or more selected orders are already assigned to an active pick batch.",
        warnings: validation.warnings,
      };
    }
    if (!isMissingRelationError(assignmentErr)) {
      await cleanupNewBatch(supabase, params.businessId, pickList.id);
      return {
        ok: false,
        status: 500,
        error: `Could not reserve selected orders for picking: ${assignmentErr.message}. The batch was rolled back; try again.`,
        warnings: validation.warnings,
      };
    }
    // Graceful fallback until migration 0025 is applied.
  }

  const pickItemRows: Row[] = [];
  for (const order of orderedOrders) {
    const lines = validation.itemsByOrder.get(order.id) ?? [];
    for (const line of lines) {
      pickItemRows.push({
        business_id: params.businessId,
        pick_list_id: pickList.id,
        order_id: order.id,
        order_item_id: line.id,
        inventory_item_id: line.inventory_item_id,
        location_path: validation.lineDetails.get(line.id)?.locationPath || "Unassigned",
        quantity_required: Number(line.quantity ?? 1),
        quantity_picked: 0,
        is_picked: false,
      });
    }
  }

  if (pickItemRows.length === 0) {
    await cleanupNewBatch(supabase, params.businessId, pickList.id);
    return {
      ok: false,
      status: 409,
      error: "Selected orders have no line items to pick.",
      warnings: validation.warnings,
    };
  }

  const { error: itemInsertErr } = await supabase
    .from("pick_list_items")
    .insert(pickItemRows);
  if (itemInsertErr) {
    // Safe retry: remove the partial batch header, associations, and rows.
    await cleanupNewBatch(supabase, params.businessId, pickList.id);
    return {
      ok: false,
      status: 500,
      error: `Could not save pick list items: ${itemInsertErr.message}. The batch was rolled back; try again.`,
      warnings: validation.warnings,
    };
  }

  await writePickEvent(supabase, {
    businessId: params.businessId,
    pickListId: pickList.id,
    userId: params.userId,
    action: "created",
    details: {
      batchNumber,
      orderIds,
      itemCount: pickItemRows.length,
    },
  });

  return {
    ok: true,
    pickList: { ...pickList, batch_number: batchNumber, status: "ready", created_at: now },
    itemCount: pickItemRows.length,
    warnings: validation.warnings,
    idempotent: false,
    reusedExisting: false,
  };
}

export async function loadPickLists(
  supabase: SupabaseClient,
  businessId: string,
  options?: { limit?: number; pickListId?: string }
): Promise<{ pickLists: PickListRecord[]; error: string | null }> {
  let listQuery = supabase
    .from("pick_lists")
    .select("*")
    .eq("business_id", businessId);
  if (options?.pickListId) {
    listQuery = listQuery.eq("id", options.pickListId);
  }
  const { data: listsData, error: listsErr } = await listQuery
    .order("created_at", { ascending: false })
    .limit(options?.limit ?? 50);
  if (listsErr) {
    return { pickLists: [], error: listsErr.message };
  }
  const lists = toRows<PickListRecord>(listsData);
  if (lists.length === 0) return { pickLists: [], error: null };

  const listIds = lists.map((list) => list.id);
  const { data: itemData } = await supabase
    .from("pick_list_items")
    .select("*")
    .eq("business_id", businessId)
    .in("pick_list_id", listIds);
  const rawItems = toRows<Row>(itemData);
  const { data: assignmentData, error: assignmentError } = await supabase
    .from("pick_batch_orders")
    .select("pick_list_id, deactivated_reason, superseded_by_pick_list_id")
    .eq("business_id", businessId)
    .in("pick_list_id", listIds);
  const assignmentRows = assignmentError
    ? []
    : toRows<{
        pick_list_id: string;
        deactivated_reason?: string | null;
        superseded_by_pick_list_id?: string | null;
      }>(assignmentData);

  const orderIds = Array.from(
    new Set(rawItems.map((item) => String(item.order_id ?? "")).filter(Boolean))
  );
  const orderItemIds = Array.from(
    new Set(rawItems.map((item) => String(item.order_item_id ?? "")).filter(Boolean))
  );
  const inventoryIds = Array.from(
    new Set(rawItems.map((item) => String(item.inventory_item_id ?? "")).filter(Boolean))
  );

  const orderMap = new Map<string, OrderRecord>();
  if (orderIds.length > 0) {
    const { data } = await supabase
      .from("orders")
      .select("id, external_order_id, marketplace, order_status, fulfillment_status, raw_payload")
      .eq("business_id", businessId)
      .in("id", orderIds);
    for (const order of toRows<OrderRecord>(data)) orderMap.set(order.id, order);
  }

  const orderItemMap = new Map<string, OrderItemRecord>();
  if (orderItemIds.length > 0) {
    const { data } = await supabase
      .from("order_items")
      .select("id, sku, card_name, card_number, quantity, inventory_item_id, location_snapshot")
      .eq("business_id", businessId)
      .in("id", orderItemIds);
    for (const item of toRows<OrderItemRecord>(data)) orderItemMap.set(item.id, item);
  }

  const inventoryMap = new Map<string, InventoryRecord>();
  const locationMap = new Map<string, LocationRecord>();
  if (inventoryIds.length > 0) {
    const { data } = await supabase
      .from("inventory_items")
      .select(
        "id, sku, card_name, set_name, card_number, condition, currency, quantity, reserved_quantity, location_id"
      )
      .eq("business_id", businessId)
      .in("id", inventoryIds);
    const inventory = toRows<InventoryRecord>(data);
    for (const inv of inventory) inventoryMap.set(inv.id, inv);
    const locationIds = Array.from(
      new Set(inventory.map((inv) => inv.location_id).filter((id): id is string => Boolean(id)))
    );
    if (locationIds.length > 0) {
      const { data: locData } = await supabase
        .from("inventory_locations")
        .select("id, path, name, code")
        .eq("business_id", businessId)
        .in("id", locationIds);
      for (const loc of toRows<LocationRecord>(locData)) locationMap.set(loc.id, loc);
    }
  }

  const itemsByList = new Map<string, PickListDisplayItem[]>();
  for (const item of rawItems) {
    const listId = String(item.pick_list_id ?? "");
    const orderId = String(item.order_id ?? "");
    const orderItemId = String(item.order_item_id ?? "");
    const inventoryId = String(item.inventory_item_id ?? "");
    const inv = inventoryMap.get(inventoryId);
    const loc = inv?.location_id ? locationMap.get(inv.location_id) : undefined;
    const storedLocation = text(item.location_path);
    const resolvedLocation =
      storedLocation && storedLocation !== "Unassigned"
        ? storedLocation
        : loc
          ? locationLabel(loc)
          : orderItemMap.get(orderItemId)?.location_snapshot || storedLocation || "Unassigned";
    const order = orderMap.get(orderId);
    const orderItem = orderItemMap.get(orderItemId);
    const displayItem: PickListDisplayItem = {
      id: String(item.id ?? ""),
      pick_list_id: listId,
      order_id: orderId,
      order_item_id: orderItemId,
      inventory_item_id: inventoryId || null,
      location_path: resolvedLocation,
      quantity_required: Number(item.quantity_required ?? 0),
      quantity_picked: Number(item.quantity_picked ?? 0),
      is_picked: Boolean(item.is_picked),
      picked_by: (item.picked_by as string | null | undefined) ?? null,
      picked_at: (item.picked_at as string | null | undefined) ?? null,
      order: order
        ? {
            id: order.id,
            external_order_id: order.external_order_id,
            order_number: getMarketplaceOrderNumber(order),
            marketplace: order.marketplace,
            order_status: order.order_status,
            fulfillment_status: order.fulfillment_status,
          }
        : null,
      order_item: orderItem
        ? {
            id: orderItem.id,
            sku: orderItem.sku,
            card_name: orderItem.card_name,
            card_number: orderItem.card_number,
          }
        : null,
      inventory_item: inv
        ? {
            id: inv.id,
            sku: inv.sku,
            card_name: inv.card_name,
            set_name: inv.set_name,
            card_number: inv.card_number,
            condition: inv.condition,
            currency: inv.currency,
            location_path: loc ? locationLabel(loc) : null,
          }
        : null,
    };
    const list = itemsByList.get(listId) ?? [];
    list.push(displayItem);
    itemsByList.set(listId, list);
  }

  return {
    pickLists: lists.map((list) => {
      const items = itemsByList.get(list.id) ?? [];
      const duplicateRow = assignmentRows.find(
        (row) =>
          row.pick_list_id === list.id &&
          row.deactivated_reason === "duplicate_active_order"
      );
      const createdAt = list.created_at ? new Date(list.created_at) : new Date();
      const stamp = Number.isNaN(createdAt.getTime())
        ? "00000000"
        : `${createdAt.getUTCFullYear()}${String(createdAt.getUTCMonth() + 1).padStart(2, "0")}${String(createdAt.getUTCDate()).padStart(2, "0")}`;
      const rawBatchNumber = displayBatchNumber(list);
      const batchNumber = /^PL-\d{8}-[0-9A-F]{6}$/i.test(rawBatchNumber)
        ? `PL-${stamp}-${
            items[0]?.order?.order_number?.replace(/[^a-z0-9]/gi, "").slice(-5).toUpperCase() ||
            "BATCH"
          }`
        : rawBatchNumber;
      return {
        ...list,
        batch_number: batchNumber,
        status: normalizePickListStatus(list.status),
        is_duplicate: Boolean(duplicateRow),
        duplicate_of: duplicateRow?.superseded_by_pick_list_id ?? null,
        items,
      };
    }),
    error: null,
  };
}

export type PickListAction =
  | { action: "start_picking" }
  | { action: "confirm_quantities"; items: Array<{ itemId: string; quantityPicked: number }> }
  | { action: "mark_picked" }
  | { action: "mark_packed" }
  | { action: "register_print" };

export type TransitionPickListResult =
  | {
      ok: true;
      status: PickListStatus;
      listStatus: PickListStatus;
      printCount?: number;
      updatedItems?: number;
      shortages?: number;
    }
  | { ok: false; status: number; error: string };

async function loadBatchItems(
  supabase: SupabaseClient,
  businessId: string,
  pickListId: string
): Promise<Row[]> {
  const { data } = await supabase
    .from("pick_list_items")
    .select("*")
    .eq("business_id", businessId)
    .eq("pick_list_id", pickListId);
  return toRows<Row>(data);
}

async function orderIdsForBatch(
  supabase: SupabaseClient,
  businessId: string,
  pickListId: string
): Promise<string[]> {
  const items = await loadBatchItems(supabase, businessId, pickListId);
  return Array.from(
    new Set(items.map((item) => String(item.order_id ?? "")).filter(Boolean))
  );
}

async function setOrdersPickingStatus(
  supabase: SupabaseClient,
  businessId: string,
  orderIds: string[],
  pickingStatus: PickingStatus
): Promise<void> {
  if (orderIds.length === 0) return;
  await supabase
    .from("orders")
    .update({ picking_status: pickingStatus })
    .eq("business_id", businessId)
    .in("id", orderIds);
}

async function writePickAudit(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    userId: string;
    pickListId: string;
    inventoryItemId: string | null;
    notes: string;
  }
): Promise<void> {
  if (!params.inventoryItemId) return;
  await supabase.from("inventory_movements").insert({
    business_id: params.businessId,
    inventory_item_id: params.inventoryItemId,
    from_location_id: null,
    to_location_id: null,
    quantity_delta: 0,
    movement_type: "manual_adjustment",
    reference_type: "pick_list",
    reference_id: params.pickListId,
    notes: params.notes,
    performed_by: params.userId,
  });
}

async function writePickEvent(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    pickListId: string;
    userId: string;
    action: string;
    details?: Row;
  }
): Promise<void> {
  await supabase.from("pick_batch_events").insert({
    business_id: params.businessId,
    pick_list_id: params.pickListId,
    action: params.action,
    details: {
      ...(params.details ?? {}),
      initiatedBy: params.userId,
      initiatedByType: "user",
    },
    performed_by: params.userId,
    created_at: new Date().toISOString(),
  });
}

async function deactivateBatchOrders(
  supabase: SupabaseClient,
  businessId: string,
  pickListId: string,
  reason: string,
  now: string
): Promise<void> {
  await supabase
    .from("pick_batch_orders")
    .update({
      is_active: false,
      deactivated_at: now,
      deactivated_reason: reason,
    })
    .eq("business_id", businessId)
    .eq("pick_list_id", pickListId)
    .eq("is_active", true);
}

/**
 * Internal picking workflow transitions. These updates never change marketplace
 * order_status, fulfillment_status, or inventory quantities.
 */
export async function transitionPickList(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    userId: string;
    pickListId: string;
    input: PickListAction;
  }
): Promise<TransitionPickListResult> {
  const { data: listData, error: listErr } = await supabase
    .from("pick_lists")
    .select("*")
    .eq("id", params.pickListId)
    .eq("business_id", params.businessId)
    .maybeSingle();
  if (listErr || !listData) {
    return {
      ok: false,
      status: 404,
      error: listErr?.message || "Pick list not found.",
    };
  }
  const list = listData as PickListRecord;
  const batchLabel = list.batch_number || list.name || list.id;
  const currentStatus = normalizePickListStatus(list.status);
  const now = new Date().toISOString();
  const orderIds = await orderIdsForBatch(supabase, params.businessId, params.pickListId);

  if (params.input.action === "start_picking") {
    if (list.status === "packed" || list.status === "canceled") {
      return { ok: false, status: 409, error: "Canceled or packed pick lists cannot be started." };
    }
    if (currentStatus === "picking") {
      return { ok: true, status: "picking", listStatus: "picking" };
    }
    const startedAt = list.started_at || now;
    const { data: updatedRows, error: startErr } = await supabase
      .from("pick_lists")
      .update({
        status: "picking",
        started_at: startedAt,
      })
      .eq("id", list.id)
      .eq("business_id", params.businessId)
      .in("status", ["ready", "open", "in_progress"])
      .select("id");
    if (startErr) {
      return { ok: false, status: 500, error: startErr.message };
    }
    if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
      // Another request changed the status first. Do not write a second audit event.
      const { data: latest } = await supabase
        .from("pick_lists")
        .select("status")
        .eq("id", list.id)
        .eq("business_id", params.businessId)
        .maybeSingle();
      const latestStatus = normalizePickListStatus(
        (latest as { status?: string } | null)?.status
      );
      return { ok: true, status: latestStatus, listStatus: latestStatus };
    }
    await setOrdersPickingStatus(supabase, params.businessId, orderIds, "picking");
    await writePickEvent(supabase, {
      businessId: params.businessId,
      pickListId: list.id,
      userId: params.userId,
      action: "start_picking",
      details: {
        batchNumber: batchLabel,
        orderIds,
        startedAt,
        trigger: "explicit_action",
      },
    });
    return { ok: true, status: "picking", listStatus: "picking" };
  }

  if (params.input.action === "confirm_quantities") {
    if (list.status === "packed" || list.status === "canceled") {
      return { ok: false, status: 409, error: "Packed or canceled pick lists cannot be changed." };
    }
    const batchItems = await loadBatchItems(supabase, params.businessId, params.pickListId);
    const itemMap = new Map(batchItems.map((item) => [String(item.id), item]));
    const seen = new Set<string>();
    const changes: Array<{
      item: Row;
      previous: number;
      next: number;
      required: number;
    }> = [];

    for (const update of params.input.items) {
      if (seen.has(update.itemId)) {
        return { ok: false, status: 400, error: "Duplicate item in quantity update." };
      }
      seen.add(update.itemId);
      const item = itemMap.get(update.itemId);
      if (!item) {
        return { ok: false, status: 404, error: "Pick list item not found in this batch." };
      }
      const required = Number(item.quantity_required ?? 0);
      const next = Number(update.quantityPicked);
      if (!Number.isInteger(next) || next < 0) {
        return { ok: false, status: 400, error: "Picked quantities must be whole numbers of 0 or more." };
      }
      if (next > required) {
        return {
          ok: false,
          status: 409,
          error: `Picked quantity cannot exceed required quantity (${required}).`,
        };
      }
      const previous = Number(item.quantity_picked ?? 0);
      if (previous !== next) {
        changes.push({ item, previous, next, required });
      }
    }

    for (const change of changes) {
      const itemId = String(change.item.id);
      const isFullyPicked = change.next >= change.required;
      await supabase
        .from("pick_list_items")
        .update({
          quantity_picked: change.next,
          is_picked: isFullyPicked,
          picked_by: change.next > 0 ? params.userId : null,
          picked_at: change.next > 0 ? now : null,
        })
        .eq("id", itemId)
        .eq("pick_list_id", params.pickListId)
        .eq("business_id", params.businessId);
      await writePickAudit(supabase, {
        businessId: params.businessId,
        userId: params.userId,
        pickListId: params.pickListId,
        inventoryItemId: (change.item.inventory_item_id as string | null) ?? null,
        notes: `Pick adjustment ${batchLabel}: quantity ${change.previous} → ${change.next} of ${change.required}${
          change.next < change.required
            ? ` (shortage ${change.required - change.next})`
            : ""
        }`,
      });
    }

    const quantityFor = (item: Row): number => {
      const change = changes.find(
        (entry) => String(entry.item.id) === String(item.id)
      );
      return change ? change.next : Number(item.quantity_picked ?? 0);
    };
    const hasProgress = batchItems.some((item) => quantityFor(item) > 0);
    const shortageLines = batchItems.filter(
      (item) => quantityFor(item) < Number(item.quantity_required ?? 0)
    ).length;
    const allPicked =
      batchItems.length > 0 &&
      batchItems.every(
        (item) => quantityFor(item) >= Number(item.quantity_required ?? 0)
      );
    let nextListStatus = currentStatus;

    if (list.status !== "picked" && list.status !== "completed") {
      if (allPicked) {
        nextListStatus = "picked";
        await supabase
          .from("pick_lists")
          .update({
            status: "picked",
            started_at: list.started_at || now,
            picked_at: now,
            completed_at: null,
          })
          .eq("id", list.id)
          .eq("business_id", params.businessId);
        await setOrdersPickingStatus(supabase, params.businessId, orderIds, "picked");
      } else if (hasProgress) {
        nextListStatus = "picking";
        await supabase
          .from("pick_lists")
          .update({
            status: "picking",
            started_at: list.started_at || now,
          })
          .eq("id", list.id)
          .eq("business_id", params.businessId);
        await setOrdersPickingStatus(supabase, params.businessId, orderIds, "picking");
      } else if (list.status === "open" || list.status === "in_progress") {
        nextListStatus = "ready";
        await supabase
          .from("pick_lists")
          .update({ status: "ready" })
          .eq("id", list.id)
          .eq("business_id", params.businessId);
      }
    }

    await writePickEvent(supabase, {
      businessId: params.businessId,
      pickListId: list.id,
      userId: params.userId,
      action: "confirm_picked",
      details: {
        batchNumber: batchLabel,
        orderIds,
        allPicked,
        shortageLines,
        listStatus: nextListStatus,
        changes: changes.map((change) => ({
          itemId: change.item.id,
          orderId: change.item.order_id,
          from: change.previous,
          to: change.next,
          required: change.required,
        })),
      },
    });

    return {
      ok: true,
      status: nextListStatus,
      listStatus: nextListStatus,
      updatedItems: changes.length,
      shortages: shortageLines,
    };
  }

  if (params.input.action === "mark_picked") {
    if (list.status === "canceled") {
      return { ok: false, status: 409, error: "Canceled pick lists cannot be marked picked." };
    }
    if (list.status === "packed") {
      return { ok: false, status: 409, error: "This batch is already packed." };
    }
    if (currentStatus === "picked" && list.status === "picked") {
      return { ok: true, status: "picked", listStatus: "picked", shortages: 0 };
    }
    const batchItems = await loadBatchItems(supabase, params.businessId, params.pickListId);
    let shortages = 0;
    for (const item of batchItems) {
      const required = Number(item.quantity_required ?? 0);
      const picked = Number(item.quantity_picked ?? 0);
      if (picked < required) {
        shortages += 1;
        await writePickAudit(supabase, {
          businessId: params.businessId,
          userId: params.userId,
          pickListId: params.pickListId,
          inventoryItemId: (item.inventory_item_id as string | null) ?? null,
          notes: `Pick shortage ${batchLabel}: required ${required}, picked ${picked} (short ${required - picked}). Marked picked with shortage.`,
        });
      }
    }
    await supabase
      .from("pick_lists")
      .update({
        status: "picked",
        started_at: list.started_at || now,
        picked_at: now,
        completed_at: null,
      })
      .eq("id", list.id)
      .eq("business_id", params.businessId);
    await setOrdersPickingStatus(supabase, params.businessId, orderIds, "picked");
    await writePickEvent(supabase, {
      businessId: params.businessId,
      pickListId: list.id,
      userId: params.userId,
      action: "mark_picked",
      details: { batchNumber: batchLabel, orderIds, shortages, pickedAt: now },
    });
    return { ok: true, status: "picked", listStatus: "picked", shortages };
  }

  if (params.input.action === "mark_packed") {
    if (list.status === "canceled") {
      return { ok: false, status: 409, error: "Canceled pick lists cannot be packed." };
    }
    if (list.status === "packed" || list.status === "completed") {
      return { ok: true, status: "packed", listStatus: "packed" };
    }
    if (currentStatus !== "picked") {
      return {
        ok: false,
        status: 409,
        error: "Mark the pick list picked before packing.",
      };
    }
    await supabase
      .from("pick_lists")
      .update({
        status: "packed",
        completed_at: now,
      })
      .eq("id", list.id)
      .eq("business_id", params.businessId);
    await setOrdersPickingStatus(supabase, params.businessId, orderIds, "packed");
    await deactivateBatchOrders(
      supabase,
      params.businessId,
      list.id,
      "batch_packed",
      now
    );
    await writePickEvent(supabase, {
      businessId: params.businessId,
      pickListId: list.id,
      userId: params.userId,
      action: "mark_packed",
      details: { batchNumber: batchLabel, orderIds, packedAt: now },
    });
    return { ok: true, status: "packed", listStatus: "packed" };
  }

  // register_print: printing and reprinting only record print metadata through
  // one atomic database transaction. They never change picking status, item
  // state, fulfillment, or orders.
  const { data: printData, error: printErr } = await supabase.rpc(
    "register_pick_list_print_atomic",
    {
      p_business_id: params.businessId,
      p_pick_list_id: list.id,
      p_actor_id: params.userId,
    }
  );
  const printResult = (printData ?? null) as {
    ok?: boolean;
    error?: string;
    printCount?: number;
  } | null;
  if (printErr || !printResult || printResult.ok === false) {
    return {
      ok: false,
      status: printErr ? 500 : 404,
      error:
        printErr?.message ||
        printResult?.error ||
        "Could not register the pick list print.",
    };
  }
  const printCount = Number(printResult.printCount ?? Number(list.print_count ?? 0) + 1);
  return {
    ok: true,
    status: currentStatus,
    listStatus: currentStatus,
    printCount,
  };
}

export function pickingStatusLabel(status: PickingStatus | string): string {
  const normalized = normalizePickingStatus(status) ?? "ready";
  return PICKING_STATUS_LABELS[normalized];
}
