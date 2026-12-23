import type { SupabaseClient } from "@supabase/supabase-js";
import type { NormalizedMarketplaceOrder } from "@/lib/inventory/order-events";
import {
  applyInventoryStockEvent,
  buildStockEventKey,
  queueInventorySyncForItem,
  recordInventoryConflict,
} from "@/lib/inventory/stock";

export interface OrderProcessingResult {
  ok: boolean;
  orderId?: string;
  created: boolean;
  updated: boolean;
  stockDeducted: number;
  stockRestored: number;
  oversoldQuantity: number;
  syncQueued: number;
  error?: string;
}

interface OrderItemRow {
  id: string;
  inventory_item_id: string | null;
  external_line_id?: string | null;
  sku: string | null;
  card_name?: string | null;
  quantity: number;
  quantity_restored?: number | null;
}

function isMissingColumnError(error: unknown): boolean {
  const err = error as { code?: string; message?: string } | null;
  const msg = (err?.message || "").toLowerCase();
  return (
    err?.code === "42703" ||
    err?.code === "PGRST204" ||
    msg.includes("could not find") ||
    msg.includes("does not exist")
  );
}

function isUniqueViolationError(error: unknown): boolean {
  const err = error as { code?: string; message?: string; details?: string } | null;
  const msg = `${err?.message ?? ""} ${err?.details ?? ""}`.toLowerCase();
  return (
    err?.code === "23505" ||
    msg.includes("duplicate key") ||
    msg.includes("unique constraint")
  );
}

async function resolveInventoryItemId(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connectionId: string;
    sku: string | null;
    catalogItemId?: string | null;
    catalogVariationId?: string | null;
  }
): Promise<string | null> {
  // 1. Authoritative SKU match on DeckLedger inventory.
  if (params.sku) {
    const { data: inv } = await supabase
      .from("inventory_items")
      .select("id")
      .eq("business_id", params.businessId)
      .eq("sku", params.sku)
      .maybeSingle();
    if (inv) return (inv as { id: string }).id;
  }

  const findListingItem = async (
    filters: Array<{ column: "external_offer_id" | "external_listing_id" | "external_product_id"; value: string }>
  ): Promise<string | null> => {
    for (const filter of filters) {
      const { data: listing } = await supabase
        .from("marketplace_listings")
        .select("inventory_item_id")
        .eq("business_id", params.businessId)
        .eq("connection_id", params.connectionId)
        .eq(filter.column, filter.value)
        .not("inventory_item_id", "is", null)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const id = (listing as { inventory_item_id?: string } | null)
        ?.inventory_item_id;
      if (id) return id;
    }
    return null;
  };

  // 2. Marketplace variation mapping for this connection (Square variation ID,
  // Wix product ID stored in external_offer_id/external_listing_id).
  if (params.catalogVariationId) {
    const matched = await findListingItem([
      { column: "external_offer_id", value: params.catalogVariationId },
      { column: "external_listing_id", value: params.catalogVariationId },
      { column: "external_product_id", value: params.catalogVariationId },
    ]);
    if (matched) return matched;
  }
  if (params.catalogItemId && params.catalogItemId !== params.catalogVariationId) {
    const matched = await findListingItem([
      { column: "external_listing_id", value: params.catalogItemId },
      { column: "external_product_id", value: params.catalogItemId },
      { column: "external_offer_id", value: params.catalogItemId },
    ]);
    if (matched) return matched;
  }

  // 3. Listing SKU mapping for this connection.
  if (!params.sku) return null;
  const { data: listing } = await supabase
    .from("marketplace_listings")
    .select("inventory_item_id")
    .eq("business_id", params.businessId)
    .eq("connection_id", params.connectionId)
    .eq("sku", params.sku)
    .not("inventory_item_id", "is", null)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (listing as { inventory_item_id?: string } | null)?.inventory_item_id ?? null;
}

async function loadOrderItems(
  supabase: SupabaseClient,
  orderId: string
): Promise<OrderItemRow[]> {
  const { data } = await supabase
    .from("order_items")
    .select("*")
    .eq("order_id", orderId)
    .order("id", { ascending: true });
  return ((data ?? []) as OrderItemRow[]).map((row) => ({
    ...row,
    quantity: Math.max(0, Number(row.quantity) || 0),
    quantity_restored: Math.max(0, Number(row.quantity_restored) || 0),
  }));
}

async function updateRestoredQuantity(
  supabase: SupabaseClient,
  itemId: string,
  restored: number
): Promise<string | null> {
  const { error } = await supabase
    .from("order_items")
    .update({ quantity_restored: restored })
    .eq("id", itemId);
  // If migration 0005 is not applied yet, the event dedupe table still guards
  // against double restoration; ignore the missing column here.
  if (!error || isMissingColumnError(error)) return null;
  return error.message || "Could not save restored order item quantity.";
}

export async function processMarketplaceOrder(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connectionId: string;
    order: NormalizedMarketplaceOrder;
  }
): Promise<OrderProcessingResult> {
  const { businessId, connectionId, order } = params;
  const marketplace = order.marketplace;
  const externalOrderId = order.externalOrderId;
  // Wix and Square order IDs are scoped to one connected store. Keep those
  // stock event keys connection-scoped. eBay and Shopify keep their existing
  // key format so previously recorded events stay idempotent.
  const eventConnectionId =
    marketplace === "wix" || marketplace === "square" ? connectionId : null;
  if (!externalOrderId) {
    return {
      ok: false,
      created: false,
      updated: false,
      stockDeducted: 0,
      stockRestored: 0,
      oversoldQuantity: 0,
      syncQueued: 0,
      error: "Order payload is missing an external order ID.",
    };
  }

  let created = false;
  let updated = false;
  let syncQueued = 0;

  // Connection-scoped duplicate prevention. Fall back to a legacy order row
  // that has no connection_id so existing mappings are preserved.
  const { data: sameConnectionOrder } = await supabase
    .from("orders")
    .select(
      "id, connection_id, order_status, fulfillment_status, stock_deducted, stock_restored"
    )
    .eq("business_id", businessId)
    .eq("marketplace", marketplace)
    .eq("external_order_id", externalOrderId)
    .eq("connection_id", connectionId)
    .maybeSingle();

  let existingOrder = sameConnectionOrder;
  if (!existingOrder) {
    const { data: legacyOrder } = await supabase
      .from("orders")
      .select(
        "id, connection_id, order_status, fulfillment_status, stock_deducted, stock_restored"
      )
      .eq("business_id", businessId)
      .eq("marketplace", marketplace)
      .eq("external_order_id", externalOrderId)
      .is("connection_id", null)
      .maybeSingle();
    existingOrder = legacyOrder;
  }

  let orderId: string | undefined = (existingOrder as { id?: string } | null)?.id;
  let stockDeductedFlag = Boolean(
    (existingOrder as { stock_deducted?: boolean } | null)?.stock_deducted
  );
  let stockRestoredFlag = Boolean(
    (existingOrder as { stock_restored?: boolean } | null)?.stock_restored
  );

  if (!existingOrder) {
    const orderInsert: Record<string, unknown> = {
      business_id: businessId,
      connection_id: connectionId,
      marketplace,
      external_order_id: externalOrderId,
      order_date: order.orderDate,
      customer_reference: order.customerReference,
      total_value: Number(order.totalValue.toFixed(2)),
      currency: order.currency,
      payment_status: order.paymentStatus,
      order_status: order.orderStatus,
      fulfillment_status: order.fulfillmentStatus,
      raw_payload: order.raw,
      stock_deducted: false,
      stock_restored: false,
    };
    let insertResult = await supabase
      .from("orders")
      .insert(orderInsert)
      .select("id")
      .single();
    if (insertResult.error && isMissingColumnError(insertResult.error)) {
      const fallbackInsert = { ...orderInsert };
      delete fallbackInsert.payment_status;
      insertResult = await supabase
        .from("orders")
        .insert(fallbackInsert)
        .select("id")
        .single();
    }
    const inserted = insertResult.data;
    const insertErr = insertResult.error;
    if (insertErr && isUniqueViolationError(insertErr)) {
      // Another sync inserted the same order first. Reuse that row and let
      // the idempotent stock-event guard prevent a second deduction.
      const { data: raced } = await supabase
        .from("orders")
        .select(
          "id, connection_id, order_status, fulfillment_status, stock_deducted, stock_restored"
        )
        .eq("business_id", businessId)
        .eq("marketplace", marketplace)
        .eq("external_order_id", externalOrderId)
        .eq("connection_id", connectionId)
        .maybeSingle();
      let racedOrder = raced;
      if (!racedOrder) {
        const { data: racedLegacy } = await supabase
          .from("orders")
          .select(
            "id, connection_id, order_status, fulfillment_status, stock_deducted, stock_restored"
          )
          .eq("business_id", businessId)
          .eq("marketplace", marketplace)
          .eq("external_order_id", externalOrderId)
          .is("connection_id", null)
          .maybeSingle();
        racedOrder = racedLegacy;
      }
      if (!racedOrder) {
        return {
          ok: false,
          created: false,
          updated: false,
          stockDeducted: 0,
          stockRestored: 0,
          oversoldQuantity: 0,
          syncQueued: 0,
          error: insertErr.message || "Could not record order.",
        };
      }
      orderId = (racedOrder as { id: string }).id;
      created = false;
      stockDeductedFlag = Boolean(
        (racedOrder as { stock_deducted?: boolean }).stock_deducted
      );
      stockRestoredFlag = Boolean(
        (racedOrder as { stock_restored?: boolean }).stock_restored
      );
    } else if (insertErr || !inserted) {
      return {
        ok: false,
        created: false,
        updated: false,
        stockDeducted: 0,
        stockRestored: 0,
        oversoldQuantity: 0,
        syncQueued: 0,
        error: insertErr?.message || "Could not record order.",
      };
    } else {
      orderId = (inserted as { id: string }).id;
      created = true;
      stockDeductedFlag = false;
      stockRestoredFlag = false;
    }
  } else {
    const existing = existingOrder as {
      id: string;
      order_status: string | null;
      fulfillment_status: string | null;
    };
    const updateValues: Record<string, unknown> = {
      connection_id: connectionId,
      order_date: order.orderDate,
      customer_reference: order.customerReference,
      total_value: Number(order.totalValue.toFixed(2)),
      currency: order.currency,
      payment_status: order.paymentStatus,
      order_status: order.orderStatus,
      fulfillment_status: order.fulfillmentStatus,
      raw_payload: order.raw,
    };
    let updateResult = await supabase
      .from("orders")
      .update(updateValues)
      .eq("id", existing.id)
      .eq("business_id", businessId);
    if (updateResult.error && isMissingColumnError(updateResult.error)) {
      const fallbackUpdate = { ...updateValues };
      delete fallbackUpdate.payment_status;
              updateResult = await supabase
          .from("orders")
          .update(fallbackUpdate)
          .eq("id", existing.id)
          .eq("business_id", businessId);
    }
    const updateErr = updateResult.error;
    if (updateErr) {
      return {
        ok: false,
        orderId: existing.id,
        created: false,
        updated: false,
        stockDeducted: 0,
        stockRestored: 0,
        oversoldQuantity: 0,
        syncQueued: 0,
        error: updateErr.message,
      };
    }
    updated =
      existing.order_status !== order.orderStatus ||
      existing.fulfillment_status !== order.fulfillmentStatus;
    orderId = existing.id;
  }

  if (!orderId) {
    return {
      ok: false,
      created,
      updated,
      stockDeducted: 0,
      stockRestored: 0,
      oversoldQuantity: 0,
      syncQueued: 0,
      error: "Order ID unavailable.",
    };
  }

  // 1. Ensure order items exist and are linked to authoritative inventory.
  const existingItems = await loadOrderItems(supabase, orderId);
  const matchedItemIds = new Set<string>();
  const itemErrors: string[] = [];

  for (const line of order.lines) {
    const existingItem =
      existingItems.find(
        (item) =>
          item.external_line_id &&
          item.external_line_id === line.lineId
      ) ??
      existingItems.find(
        (item) =>
          !matchedItemIds.has(item.id) &&
          !item.external_line_id &&
          item.sku &&
          line.sku &&
          item.sku === line.sku
      ) ??
      null;

    if (existingItem) {
      matchedItemIds.add(existingItem.id);
      if (!existingItem.inventory_item_id) {
        existingItem.inventory_item_id = await resolveInventoryItemId(supabase, {
          businessId,
          connectionId,
          sku: line.sku,
          catalogItemId: line.catalogItemId,
          catalogVariationId: line.catalogVariationId,
        });
      }
      const patch: Record<string, unknown> = {};
      if (!existingItem.external_line_id) patch.external_line_id = line.lineId;
      if (Object.keys(patch).length > 0) {
        const { error } = await supabase
          .from("order_items")
          .update(patch)
          .eq("id", existingItem.id);
        if (error && !isMissingColumnError(error)) {
          itemErrors.push(
            `Order item ${existingItem.id} could not be linked: ${error.message}`
          );
        }
      }
      continue;
    }

    const inventoryItemId = await resolveInventoryItemId(supabase, {
      businessId,
      connectionId,
      sku: line.sku,
      catalogItemId: line.catalogItemId,
      catalogVariationId: line.catalogVariationId,
    });
    const baseInsert: Record<string, unknown> = {
      business_id: businessId,
      order_id: orderId,
      inventory_item_id: inventoryItemId,
      sku: line.sku || "UNLINKED",
      card_name: line.title,
      quantity: line.quantity,
      unit_price: Number(line.unitPrice.toFixed(2)),
    };
    let { error: itemInsertErr } = await supabase
      .from("order_items")
      .insert({
        ...baseInsert,
        external_line_id: line.lineId,
        quantity_restored: 0,
      });
    if (itemInsertErr && isMissingColumnError(itemInsertErr)) {
      const retry = await supabase.from("order_items").insert(baseInsert);
      itemInsertErr = retry.error;
    }
    if (itemInsertErr) {
      itemErrors.push(
        `Order item for line ${line.lineId} could not be saved: ${itemInsertErr.message}`
      );
      continue;
    }

    // Record idempotently if a concurrent sync inserted the same line.
    const refreshed = await loadOrderItems(supabase, orderId);
    const justInserted =
      refreshed.find((item) => item.external_line_id === line.lineId) ??
      refreshed.find(
        (item) =>
          item.sku === (line.sku || "UNLINKED") &&
          item.card_name === line.title &&
          item.inventory_item_id === inventoryItemId
      );
    if (justInserted) {
      existingItems.push(justInserted);
      matchedItemIds.add(justInserted.id);
    }
  }

  if (itemErrors.length > 0) {
    await recordInventoryConflict(supabase, {
      businessId,
      connectionId,
      conflictType: "sync_failure",
      severity: "critical",
      details: {
        stage: "order_item_import",
        marketplace,
        external_order_id: externalOrderId,
        errors: itemErrors,
      },
    });
    return {
      ok: false,
      orderId,
      created,
      updated,
      stockDeducted: 0,
      stockRestored: 0,
      oversoldQuantity: 0,
      syncQueued: 0,
      error: itemErrors[0],
    };
  }

  let items = await loadOrderItems(supabase, orderId);

  // 2. Sale deduction: once per order, atomic and oversell-safe.
  let stockDeductedQty = 0;
  let stockRestoredQty = 0;
  let oversoldQuantity = 0;
  let processingError: string | null = null;

  if (
    !order.isCanceled &&
    order.isEligibleForStockDeduction &&
    !stockDeductedFlag
  ) {
    const linked = items.filter(
      (item) => item.inventory_item_id && item.quantity > 0
    );
    if (linked.length > 0) {
      const result = await applyInventoryStockEvent(supabase, {
        businessId,
        marketplace,
        externalOrderId,
        connectionId,
        orderId,
        eventType: "sale",
        eventKey: buildStockEventKey({
          marketplace,
          externalOrderId,
          eventType: "sale",
          connectionId: eventConnectionId,
        }),
        items: linked.map((item) => ({
          inventory_item_id: item.inventory_item_id as string,
          quantity: item.quantity,
          sku: item.sku,
        })),
      });
      if (result.ok && result.status !== "failed") {
        const duplicateEvent = result.status === "duplicate";
        stockDeductedFlag = true;
        if (!duplicateEvent) {
          stockDeductedQty = linked.reduce((sum, item) => sum + item.quantity, 0);
          oversoldQuantity = result.oversoldQuantity;
        }
        const { error: flagError } = await supabase
          .from("orders")
          .update({ stock_deducted: true })
          .eq("id", orderId)
          .eq("business_id", businessId);
        if (flagError) {
          processingError =
            processingError ||
            `Stock deduction was recorded but the order flag could not be saved: ${flagError.message}`;
        }

        for (const inventoryItemId of new Set(
          linked.map((item) => item.inventory_item_id as string)
        )) {
          const queued = await queueInventorySyncForItem(supabase, {
            businessId,
            inventoryItemId,
            mode: "sale",
            reason: "marketplace_sale",
          });
          syncQueued += queued.queued.length;
        }
      } else {
        const errorMessage =
          result.error || "Order sale stock deduction failed.";
        processingError = processingError || errorMessage;
        await recordInventoryConflict(supabase, {
          businessId,
          connectionId,
          conflictType: "sync_failure",
          severity: "critical",
          details: {
            stage: "order_sale_stock_deduction",
            marketplace,
            external_order_id: externalOrderId,
            error: result.error,
          },
        });
      }
    }

    const unmatched = items.filter(
      (item) => !item.inventory_item_id && item.quantity > 0
    );
    for (const item of unmatched) {
      await recordInventoryConflict(supabase, {
        businessId,
        connectionId,
        conflictType: "unmatched_order",
        severity: "warning",
        details: {
          order_id: orderId,
          marketplace,
          external_order_id: externalOrderId,
          sku: item.sku,
          card_name: item.card_name,
          quantity: item.quantity,
        },
      });
    }
  }

  // 3. Full cancellation: restore only the quantity not already restored by
  // partial refunds, exactly once.
  if (order.isCanceled && stockDeductedFlag && !stockRestoredFlag) {
    items = await loadOrderItems(supabase, orderId);
    const restore = items
      .map((item) => ({
        item,
        remaining: Math.max(
          0,
          item.quantity - Math.max(0, Number(item.quantity_restored) || 0)
        ),
      }))
      .filter(({ item, remaining }) => item.inventory_item_id && remaining > 0);

    if (restore.length > 0) {
      const result = await applyInventoryStockEvent(supabase, {
        businessId,
        marketplace,
        externalOrderId,
        connectionId,
        orderId,
        eventType: "cancellation",
        eventKey: buildStockEventKey({
          marketplace,
          externalOrderId,
          eventType: "cancellation",
          connectionId: eventConnectionId,
        }),
        items: restore.map(({ item, remaining }) => ({
          inventory_item_id: item.inventory_item_id as string,
          quantity: remaining,
          sku: item.sku,
        })),
      });
      if (result.ok && result.status !== "failed") {
        const duplicateEvent = result.status === "duplicate";
        for (const { item, remaining } of restore) {
          item.quantity_restored = (Number(item.quantity_restored) || 0) + remaining;
          const bookError = await updateRestoredQuantity(
            supabase,
            item.id,
            Number(item.quantity_restored)
          );
          if (bookError) {
            processingError =
              processingError ||
              `Stock was restored but the order item bookkeeping could not be saved: ${bookError}`;
          }
        }
        if (!duplicateEvent) {
          stockRestoredQty = restore.reduce((sum, entry) => sum + entry.remaining, 0);
        }
        stockRestoredFlag = true;
        const { error: flagError } = await supabase
          .from("orders")
          .update({ stock_restored: true })
          .eq("id", orderId)
          .eq("business_id", businessId);
        if (flagError) {
          processingError =
            processingError ||
            `Stock restoration was recorded but the order flag could not be saved: ${flagError.message}`;
        }
        for (const inventoryItemId of new Set(
          restore.map(({ item }) => item.inventory_item_id as string)
        )) {
          const queued = await queueInventorySyncForItem(supabase, {
            businessId,
            inventoryItemId,
            mode: "restock",
            reason: "order_cancellation",
          });
          syncQueued += queued.queued.length;
        }
      } else {
        processingError =
          processingError ||
          result.error ||
          "Order cancellation stock restore failed.";
        await recordInventoryConflict(supabase, {
          businessId,
          connectionId,
          conflictType: "sync_failure",
          severity: "critical",
          details: {
            stage: "order_cancellation_restock",
            marketplace,
            external_order_id: externalOrderId,
            error: result.error,
          },
        });
      }
    } else {
      stockRestoredFlag = true;
      const { error: flagError } = await supabase
        .from("orders")
        .update({ stock_restored: true })
        .eq("id", orderId)
        .eq("business_id", businessId);
      if (flagError) {
        processingError =
          processingError ||
          `Order flag could not be saved: ${flagError.message}`;
      }
    }
  }

  // 4. Partial cancellations / refunds with an actual restock effect.
  // A full cancellation was already handled above.
  if (!order.isCanceled && stockDeductedFlag && order.refundLines.length > 0) {
    items = await loadOrderItems(supabase, orderId);
    for (const refundLine of order.refundLines) {
      if (!refundLine.restock || refundLine.quantity <= 0) continue;
      const item =
        items.find(
          (row) =>
            row.external_line_id && row.external_line_id === refundLine.lineId
        ) ??
        items.find(
          (row) =>
            refundLine.sku &&
            row.sku === refundLine.sku &&
            row.inventory_item_id
        );
      if (!item || !item.inventory_item_id) continue;
      const restoredSoFar = Math.max(0, Number(item.quantity_restored) || 0);
      const remaining = Math.max(0, item.quantity - restoredSoFar);
      // Cumulative refund lines (for example Wix restockQuantity) report the
      // total restocked quantity, so only the new delta is applied.
      const restoreQty = refundLine.cumulative
        ? Math.max(0, Math.min(refundLine.quantity, item.quantity) - restoredSoFar)
        : Math.min(refundLine.quantity, remaining);
      if (restoreQty <= 0) continue;

      const result = await applyInventoryStockEvent(supabase, {
        businessId,
        marketplace,
        externalOrderId,
        connectionId,
        orderId,
        eventType: "refund",
        eventKey: buildStockEventKey({
          marketplace,
          externalOrderId,
          eventType: "refund",
          refundId: refundLine.cumulative
            ? `${refundLine.refundId}:total-${refundLine.quantity}`
            : refundLine.refundId,
          lineId: refundLine.lineId,
          connectionId: eventConnectionId,
        }),
        items: [
          {
            inventory_item_id: item.inventory_item_id,
            quantity: restoreQty,
            sku: item.sku,
          },
        ],
      });
      if (result.ok && result.status === "processed") {
        item.quantity_restored = restoredSoFar + restoreQty;
        const bookError = await updateRestoredQuantity(
          supabase,
          item.id,
          Number(item.quantity_restored)
        );
        if (bookError) {
          processingError =
            processingError ||
            `Refund stock was restored but the order item bookkeeping could not be saved: ${bookError}`;
        }
        stockRestoredQty += restoreQty;
        const queued = await queueInventorySyncForItem(supabase, {
          businessId,
          inventoryItemId: item.inventory_item_id,
          mode: "restock",
          reason: "order_refund",
        });
        syncQueued += queued.queued.length;
      } else if (
        result.ok &&
        result.status === "duplicate" &&
        refundLine.cumulative
      ) {
        // The cumulative refund event was already applied (for example after
        // a crash before the line bookkeeping). Advance bookkeeping only.
        item.quantity_restored = Math.max(
          restoredSoFar,
          Math.min(refundLine.quantity, item.quantity)
        );
        const bookError = await updateRestoredQuantity(
          supabase,
          item.id,
          Number(item.quantity_restored)
        );
        if (bookError) {
          processingError =
            processingError ||
            `Refund bookkeeping could not be saved: ${bookError}`;
        }
      } else if (!result.ok || result.status === "failed") {
        processingError =
          processingError ||
          result.error ||
          "Order refund stock restore failed.";
        await recordInventoryConflict(supabase, {
          businessId,
          connectionId,
          conflictType: "sync_failure",
          severity: "critical",
          details: {
            stage: "order_refund_restock",
            marketplace,
            external_order_id: externalOrderId,
            refund_id: refundLine.refundId,
            error: result.error,
          },
        });
      }
    }
  }

  return {
    ok: processingError === null,
    orderId,
    created,
    updated,
    stockDeducted: stockDeductedQty,
    stockRestored: stockRestoredQty,
    oversoldQuantity,
    syncQueued,
    ...(processingError ? { error: processingError } : {}),
  };
}
