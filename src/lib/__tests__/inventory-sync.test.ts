import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildInventoryGroups,
  calculateInventoryNumbers,
  countInventoryGroupsByTab,
  countUniqueInventoryRows,
  getOversellWarningCount,
  matchesInventoryGroupTab,
  type InventoryItemSnapshot,
  type InventoryListingSnapshot,
} from "@/lib/listings/inventory-groups";
import {
  applyInventoryStockEvent,
  buildStockEventKey,
  planInventoryReconciliation,
  type ReconciliationPlanInput,
} from "@/lib/inventory/stock";
import {
  normalizeEbayOrder,
  normalizeShopifyOrder,
} from "@/lib/inventory/order-events";

const inventoryItems: InventoryItemSnapshot[] = [
  {
    id: "inv-pikachu",
    sku: "PKM-065",
    card_name: "Pikachu",
    set_name: "Scarlet & Violet",
    card_number: "65/202",
    quantity: 1,
    reserved_quantity: 0,
    sold_quantity: 0,
    listing_status: "listed",
    listing_price: 10,
    currency: "USD",
    created_at: "2026-01-01T00:00:00.000Z",
  } as InventoryItemSnapshot,
  {
    id: "inv-pikachu-copy-2",
    sku: "PKM-065-B",
    card_name: "Pikachu",
    set_name: "Scarlet & Violet",
    card_number: "65/202",
    quantity: 1,
    reserved_quantity: 0,
    sold_quantity: 0,
    listing_status: "unlisted",
    created_at: "2026-01-02T00:00:00.000Z",
  },
];

const listings: InventoryListingSnapshot[] = [
  {
    id: "listing-ebay",
    connection_id: "conn-ebay",
    inventory_item_id: "inv-pikachu",
    sku: "PKM-065",
    title: "Pikachu 65/202",
    listing_price: 12,
    currency: "USD",
    quantity: 1,
    status: "active",
    external_listing_id: "123456",
    created_at: "2026-01-03T00:00:00.000Z",
    connection: { id: "conn-ebay", provider: "ebay", region: "CA" },
  },
  {
    id: "listing-shopify",
    connection_id: "conn-shopify",
    inventory_item_id: "inv-pikachu",
    sku: "PKM-065",
    title: "Pikachu 65/202",
    listing_price: 11,
    currency: "USD",
    quantity: 1,
    status: "active",
    external_product_id: "gid://shopify/Product/1",
    metadata: { handle: "pikachu-65-202", shopifyInventoryItemId: "inv-item-1" },
    created_at: "2026-01-04T00:00:00.000Z",
    connection: { id: "conn-shopify", provider: "shopify", shop_domain: "test.myshopify.com" },
  },
];

describe("consolidated inventory groups", () => {
  it("shows one card listed on Shopify and eBay as a single row", () => {
    const groups = buildInventoryGroups({
      inventoryItems: inventoryItems.slice(0, 1),
      listings,
    });
    expect(groups).toHaveLength(1);
    expect(countUniqueInventoryRows(groups)).toBe(1);
    expect(groups[0].inventoryItemId).toBe("inv-pikachu");
    expect(groups[0].publications).toHaveLength(2);
    expect(groups[0].publications.map((p) => p.provider).sort()).toEqual([
      "ebay",
      "shopify",
    ]);
    expect(groups[0].status).toBe("active");
    expect(groups[0].hasOversellRisk).toBe(false);
  });

  it("keeps multiple copies of the same card as separate rows", () => {
    const groups = buildInventoryGroups({ inventoryItems, listings });
    expect(groups).toHaveLength(2);
    expect(countUniqueInventoryRows(groups)).toBe(2);
    const copy2 = groups.find((g) => g.inventoryItemId === "inv-pikachu-copy-2");
    expect(copy2?.publications).toHaveLength(0);
    expect(copy2?.status).toBe("unlisted");
  });

  it("keeps multiple listings for one inventory item under that item only", () => {
    const extra: InventoryListingSnapshot = {
      ...listings[0],
      id: "listing-ebay-2",
      connection_id: "conn-ebay-2",
      connection: { id: "conn-ebay-2", provider: "ebay" },
    };
    const groups = buildInventoryGroups({
      inventoryItems: inventoryItems.slice(0, 1),
      listings: [...listings, extra],
    });
    expect(groups).toHaveLength(1);
    expect(groups[0].publications).toHaveLength(3);
  });

  it("uses available = total stock - reserved - sold without double counting", () => {
    expect(
      calculateInventoryNumbers({ quantity: 3, reserved_quantity: 1, sold_quantity: 2 })
    ).toMatchObject({
      totalStock: 5,
      reservedQuantity: 1,
      soldQuantity: 2,
      availableQuantity: 2,
      onHandQuantity: 3,
    });
    expect(
      calculateInventoryNumbers({ quantity: 0, reserved_quantity: 0, sold_quantity: 1 })
        .availableQuantity
    ).toBe(0);
  });

  it("flags oversell risk when all stock is sold but listings are still active", () => {
    const soldOut = [{ ...inventoryItems[0], quantity: 0, sold_quantity: 1 }];
    const groups = buildInventoryGroups({
      inventoryItems: soldOut,
      listings,
    });
    expect(groups[0].numbers.availableQuantity).toBe(0);
    expect(groups[0].hasOversellRisk).toBe(true);
    expect(groups[0].status).toBe("needs_attention");
    expect(getOversellWarningCount(groups)).toBe(1);
    expect(matchesInventoryGroupTab(groups[0], "needs_attention")).toBe(true);
    expect(countInventoryGroupsByTab(groups).sold_out).toBe(1);
  });

  it("does not flag oversell risk once every active listing has published quantity zero", () => {
    const soldOut = [{ ...inventoryItems[0], quantity: 0, sold_quantity: 1 }];
    const zeroed = listings.map((listing) => ({ ...listing, quantity: 0 }));
    const groups = buildInventoryGroups({
      inventoryItems: soldOut,
      listings: zeroed,
    });
    expect(groups[0].numbers.availableQuantity).toBe(0);
    expect(groups[0].hasOversellRisk).toBe(false);
    expect(groups[0].status).toBe("sold_out");
    expect(getOversellWarningCount(groups)).toBe(0);
  });

  it("prioritizes open sync failures and pending sync jobs in status", () => {
    const groups = buildInventoryGroups({
      inventoryItems: inventoryItems.slice(0, 1),
      listings,
      syncJobs: [
        {
          id: "job-1",
          connection_id: "conn-shopify",
          listing_id: "listing-shopify",
          inventory_item_id: "inv-pikachu",
          provider: "shopify",
          action: "end_listing",
          target_quantity: 0,
          status: "failed",
          last_error: "Shopify API outage",
        },
      ],
      conflicts: [
        {
          id: "c1",
          inventory_item_id: "inv-pikachu",
          listing_id: "listing-shopify",
          conflict_type: "sync_failure",
          severity: "critical",
          status: "open",
        },
      ],
    });
    expect(groups[0].hasSyncFailure).toBe(true);
    expect(groups[0].status).toBe("sync_failed");
    const shopifyPub = groups[0].publications.find((p) => p.listingId === "listing-shopify");
    expect(shopifyPub?.publicationStatus).toBe("sync_failed");
    expect(countInventoryGroupsByTab(groups).needs_attention).toBe(1);
  });

  it("marks syncing while a quantity update is pending", () => {
    const groups = buildInventoryGroups({
      inventoryItems: inventoryItems.slice(0, 1),
      listings,
      syncJobs: [
        {
          id: "job-2",
          connection_id: "conn-ebay",
          listing_id: "listing-ebay",
          inventory_item_id: "inv-pikachu",
          provider: "ebay",
          action: "end_listing",
          target_quantity: 0,
          status: "pending",
        },
      ],
    });
    expect(groups[0].isSyncing).toBe(true);
    expect(groups[0].status).toBe("syncing");
    expect(matchesInventoryGroupTab(groups[0], "syncing")).toBe(true);
  });
});

describe("stock event keys and idempotency", () => {
  it("builds distinct keys for sales, cancellations, and per-line refunds", () => {
    const sale = buildStockEventKey({
      marketplace: "shopify",
      externalOrderId: "#1001",
      eventType: "sale",
    });
    const cancel = buildStockEventKey({
      marketplace: "shopify",
      externalOrderId: "#1001",
      eventType: "cancellation",
    });
    const refundA = buildStockEventKey({
      marketplace: "shopify",
      externalOrderId: "#1001",
      eventType: "refund",
      refundId: "r1",
      lineId: "line-a",
    });
    const refundB = buildStockEventKey({
      marketplace: "shopify",
      externalOrderId: "#1001",
      eventType: "refund",
      refundId: "r1",
      lineId: "line-b",
    });
    expect(new Set([sale, cancel, refundA, refundB]).size).toBe(4);
    expect(sale).toBe("shopify:order:#1001:sale");
  });

  it("returns duplicate for repeated webhook deliveries without changing stock", async () => {
    const fake = {
      rpc: async () => ({
        data: { status: "duplicate", event_key: "shopify:order:#1001:sale" },
        error: null,
      }),
    } as unknown as SupabaseClient;
    const result = await applyInventoryStockEvent(fake, {
      businessId: "b1",
      marketplace: "shopify",
      externalOrderId: "#1001",
      eventType: "sale",
      items: [{ inventory_item_id: "inv-pikachu", quantity: 1 }],
    });
    expect(result.ok).toBe(true);
    expect(result.status).toBe("duplicate");
    expect(result.lines).toHaveLength(0);
  });

  it("surfaces oversell conflicts and zero available from the atomic RPC response", async () => {
    const fake = {
      rpc: async () => ({
        data: {
          status: "conflict",
          event_key: "ebay:order:ORDER-1:sale",
          oversold_quantity: 1,
          lines: [
            {
              inventory_item_id: "inv-pikachu",
              quantity: 1,
              available_before: 0,
              available_after: 0,
              oversold: 1,
              status: "oversold",
            },
          ],
        },
        error: null,
      }),
    } as unknown as SupabaseClient;
    const result = await applyInventoryStockEvent(fake, {
      businessId: "b1",
      marketplace: "ebay",
      externalOrderId: "ORDER-1",
      eventType: "sale",
      items: [{ inventory_item_id: "inv-pikachu", quantity: 1 }],
    });
    expect(result.status).toBe("conflict");
    expect(result.oversoldQuantity).toBe(1);
    expect(result.lines[0].available_after).toBe(0);
  });
});

describe("Shopify and eBay order normalization", () => {
  it("normalizes a paid Shopify REST webhook as an eligible sale", () => {
    const order = normalizeShopifyOrder({
      id: 9001,
      name: "#1001",
      created_at: "2026-02-01T10:00:00Z",
      financial_status: "paid",
      fulfillment_status: null,
      total_price: "12.50",
      currency: "USD",
      line_items: [
        { id: 1, sku: "PKM-065", title: "Pikachu", quantity: 1, price: "12.50" },
      ],
    });
    expect(order.externalOrderId).toBe("#1001");
    expect(order.isCanceled).toBe(false);
    expect(order.isEligibleForStockDeduction).toBe(true);
    expect(order.orderStatus).toBe("awaiting_fulfillment");
    expect(order.lines[0]).toMatchObject({ sku: "PKM-065", quantity: 1 });
  });

  it("does not deduct stock for unpaid or cancelled Shopify orders", () => {
    expect(
      normalizeShopifyOrder({
        id: 1,
        name: "#1002",
        financial_status: "pending",
        line_items: [],
      }).isEligibleForStockDeduction
    ).toBe(false);
    const canceled = normalizeShopifyOrder({
      id: 2,
      name: "#1003",
      financial_status: "paid",
      cancelled_at: "2026-02-02T00:00:00Z",
      line_items: [{ id: 1, sku: "PKM-065", quantity: 1 }],
    });
    expect(canceled.isCanceled).toBe(true);
    expect(canceled.orderStatus).toBe("canceled");
  });

  it("parses partial refunds with actual restock effect, including GraphQL nodes", () => {
    const refund = normalizeShopifyOrder({
      id: 3,
      name: "#1004",
      financial_status: "partially_refunded",
      totalPriceSet: { shopMoney: { amount: "20.00", currencyCode: "USD" } },
      lineItems: {
        nodes: [
          {
            id: "gid://line/1",
            sku: "PKM-065",
            title: "Pikachu",
            quantity: 2,
            originalUnitPriceSet: { shopMoney: { amount: "10.00", currencyCode: "USD" } },
          },
        ],
      },
      refunds: {
        nodes: [
          {
            id: "refund-1",
            refundLineItems: {
              nodes: [
                {
                  quantity: 1,
                  restockType: "RETURN",
                  lineItem: { id: "gid://line/1", sku: "PKM-065" },
                },
                {
                  quantity: 1,
                  restockType: "NO_RESTOCK",
                  lineItem: { id: "gid://line/2", sku: "PKM-066" },
                },
              ],
            },
          },
        ],
      },
    });
    const restocked = refund.refundLines.filter((line) => line.restock);
    const notRestocked = refund.refundLines.filter((line) => !line.restock);
    expect(restocked).toHaveLength(1);
    expect(restocked[0]).toMatchObject({
      refundId: "refund-1",
      lineId: "gid://line/1",
      sku: "PKM-065",
      quantity: 1,
    });
    expect(notRestocked).toHaveLength(1);
    expect(refund.isEligibleForStockDeduction).toBe(true);
  });

  it("normalizes eBay sales, pending payments, and cancellations", () => {
    const base = {
      orderId: "ORDER-1",
      creationDate: "2026-02-03T00:00:00Z",
      orderPaymentStatus: "PAID",
      pricingSummary: { total: { value: "15.00", currency: "USD" } },
      lineItems: [
        {
          lineItemId: "li-1",
          sku: "PKM-065",
          title: "Pikachu",
          quantity: 1,
          lineItemCost: { value: "15.00", currency: "USD" },
        },
      ],
    };
    const sale = normalizeEbayOrder(base);
    expect(sale.isEligibleForStockDeduction).toBe(true);
    expect(sale.externalOrderId).toBe("ORDER-1");
    expect(sale.lines[0]).toMatchObject({ lineId: "li-1", sku: "PKM-065" });

    const pending = normalizeEbayOrder({ ...base, orderPaymentStatus: "PENDING" });
    expect(pending.isEligibleForStockDeduction).toBe(false);

    const canceled = normalizeEbayOrder({
      ...base,
      cancelStatus: { cancelState: "CANCELED" },
    });
    expect(canceled.isCanceled).toBe(true);
    expect(canceled.orderStatus).toBe("canceled");
  });
});

describe("inventory reconciliation planner", () => {
  const baseInput: ReconciliationPlanInput = {
    inventoryItems: [
      { id: "inv-1", quantity: 0, reserved_quantity: 0, sold_quantity: 1 },
      { id: "inv-2", quantity: 1, reserved_quantity: 1, sold_quantity: 0 },
    ],
    listings: [
      {
        id: "ebay-live",
        inventory_item_id: "inv-1",
        connection_id: "conn-ebay",
        status: "active",
        quantity: 1,
        provider: "ebay",
      },
      {
        id: "shopify-live",
        inventory_item_id: "inv-1",
        connection_id: "conn-shopify",
        status: "active",
        quantity: 1,
        provider: "shopify",
      },
      {
        id: "ebay-mismatch",
        inventory_item_id: "inv-2",
        connection_id: "conn-ebay",
        status: "active",
        quantity: 2,
        provider: "ebay",
      },
      {
        id: "shopify-ended",
        inventory_item_id: "inv-2",
        connection_id: "conn-shopify",
        status: "ended",
        quantity: 0,
        provider: "shopify",
      },
    ],
    orders: [],
    now: new Date("2026-03-01T12:00:00Z").getTime(),
  };

  it("queues end_listing for every active listing when available stock is zero", () => {
    const plan = planInventoryReconciliation(baseInput);
    const delists = plan.repairs.filter((r) => r.action === "end_listing");
    expect(delists.map((r) => r.listingId).sort()).toEqual([
      "ebay-live",
      "ebay-mismatch",
      "shopify-live",
    ]);
    expect(plan.conflicts.some((c) => c.conflictType === "oversell")).toBe(true);
    expect(plan.summary.repairsQueued).toBe(3);
  });

  it("queues a safe quantity update when listing quantity exceeds available stock", () => {
    const input: ReconciliationPlanInput = {
      ...baseInput,
      inventoryItems: [{ id: "inv-2", quantity: 2, reserved_quantity: 1 }],
      listings: [
        {
          id: "ebay-mismatch",
          inventory_item_id: "inv-2",
          connection_id: "conn-ebay",
          status: "active",
          quantity: 2,
          provider: "ebay",
        },
      ],
    };
    const plan = planInventoryReconciliation(input);
    expect(plan.repairs).toContainEqual(
      expect.objectContaining({
        listingId: "ebay-mismatch",
        action: "set_quantity",
        targetQuantity: 1,
      })
    );
    expect(plan.conflicts[0]).toMatchObject({
      conflictType: "oversell",
      inventoryItemId: "inv-2",
      listingId: "ebay-mismatch",
    });
  });

  it("never relists ended listings during restock reconciliation and repairs mismatch when below available", () => {
    const input: ReconciliationPlanInput = {
      ...baseInput,
      inventoryItems: [{ id: "inv-2", quantity: 5, reserved_quantity: 1 }],
      listings: [
        {
          id: "shopify-ended",
          inventory_item_id: "inv-2",
          connection_id: "conn-shopify",
          status: "ended",
          quantity: 0,
          provider: "shopify",
        },
        {
          id: "ebay-active-low",
          inventory_item_id: "inv-2",
          connection_id: "conn-ebay",
          status: "active",
          quantity: 1,
          provider: "ebay",
        },
      ],
    };
    const plan = planInventoryReconciliation(input);
    expect(plan.repairs).toHaveLength(1);
    expect(plan.repairs[0]).toMatchObject({
      listingId: "ebay-active-low",
      action: "set_quantity",
      targetQuantity: 4,
    });
    expect(plan.repairs.some((r) => r.listingId === "shopify-ended")).toBe(false);
  });

  it("detects duplicate listings, orphaned listings, and missing sales", () => {
    const input: ReconciliationPlanInput = {
      inventoryItems: [{ id: "inv-1", quantity: 2, reserved_quantity: 0 }],
      listings: [
        {
          id: "dup-1",
          inventory_item_id: "inv-1",
          connection_id: "conn-ebay",
          status: "active",
          quantity: 2,
        },
        {
          id: "dup-2",
          inventory_item_id: "inv-1",
          connection_id: "conn-ebay",
          status: "active",
          quantity: 2,
        },
        {
          id: "orphan",
          inventory_item_id: "missing-inv",
          connection_id: "conn-shopify",
          status: "active",
          quantity: 1,
        },
      ],
      orders: [
        {
          id: "order-old",
          marketplace: "ebay",
          external_order_id: "ORDER-OLD",
          order_status: "awaiting_fulfillment",
          stock_deducted: false,
          stock_restored: false,
          order_date: "2026-03-01T10:00:00Z",
        },
        {
          id: "order-new",
          marketplace: "shopify",
          external_order_id: "#NEW",
          order_status: "awaiting_fulfillment",
          stock_deducted: false,
          stock_restored: false,
          order_date: "2026-03-01T11:55:00Z",
        },
        {
          id: "order-cancel",
          marketplace: "ebay",
          external_order_id: "ORDER-CANCEL",
          order_status: "canceled",
          stock_deducted: true,
          stock_restored: false,
          order_date: "2026-03-01T09:00:00Z",
        },
      ],
      unmatchedOrderItems: [{ orderId: "order-old", sku: "UNKNOWN", cardName: "Mystery Card" }],
      now: new Date("2026-03-01T12:00:00Z").getTime(),
    };
    const plan = planInventoryReconciliation(input);
    const types = plan.conflicts.map((c) => c.conflictType);
    expect(types).toContain("duplicate_listing");
    expect(types).toContain("orphaned_listing");
    expect(types).toContain("unmatched_order");
    const missing = plan.conflicts.filter((c) => c.conflictType === "missing_sale");
    // Old undeducted sale + unrestored canceled order; recent sale is within grace period.
    expect(missing).toHaveLength(2);
    expect(
      missing.some(
        (c) => (c.details as { external_order_id?: string }).external_order_id === "#NEW"
      )
    ).toBe(false);
  });

  it("flags a failed delist when an active sold-out listing still has an error", () => {
    const plan = planInventoryReconciliation({
      inventoryItems: [{ id: "inv-1", quantity: 0, reserved_quantity: 0 }],
      listings: [
        {
          id: "ebay-live",
          inventory_item_id: "inv-1",
          connection_id: "conn-ebay",
          status: "active",
          quantity: 1,
          last_error: "withdraw timeout",
          provider: "ebay",
        },
      ],
    });
    expect(plan.repairs).toContainEqual(
      expect.objectContaining({ listingId: "ebay-live", action: "end_listing" })
    );
    expect(plan.conflicts).toContainEqual(
      expect.objectContaining({
        conflictType: "sync_failure",
        listingId: "ebay-live",
      })
    );
  });
});
