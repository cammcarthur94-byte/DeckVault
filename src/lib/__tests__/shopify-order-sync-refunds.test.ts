import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";

const mocks = vi.hoisted(() => ({
  fake: null as FakeSupabase | null,
  applyStockEvent: vi.fn(),
  recordConflict: vi.fn(),
  queueSync: vi.fn(),
  eventKeys: new Set<string>(),
  stockCalls: [] as Array<{
    eventType: string;
    eventKey: string;
    quantity: number;
  }>,
  failNextStockEvent: false,
}));

vi.mock("@/lib/inventory/stock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/inventory/stock")>();
  return {
    ...actual,
    applyInventoryStockEvent: mocks.applyStockEvent,
    recordInventoryConflict: mocks.recordConflict,
    queueInventorySyncForItem: mocks.queueSync,
  };
});

import {
  fetchShopifyOrders,
  shopifyGraphql,
  type ShopifyOrderNode,
} from "@/lib/marketplaces/shopify-api";
import { normalizeShopifyOrder } from "@/lib/inventory/order-events";
import { processMarketplaceOrder } from "@/lib/inventory/order-processing";

function graphqlOrder(
  overrides: Partial<ShopifyOrderNode> = {}
): ShopifyOrderNode {
  return {
    id: "gid://shopify/Order/5001",
    name: "#5001",
    createdAt: "2026-12-01T10:00:00Z",
    displayFinancialStatus: "PAID",
    displayFulfillmentStatus: "UNFULFILLED",
    cancelledAt: null,
    totalPriceSet: { shopMoney: { amount: "20.00", currencyCode: "USD" } },
    lineItems: {
      nodes: [
        {
          id: "gid://shopify/LineItem/1",
          sku: "PKM-065",
          title: "Pikachu",
          quantity: 2,
          variant: { id: "gid://shopify/ProductVariant/1" },
          originalUnitPriceSet: {
            shopMoney: { amount: "10.00", currencyCode: "USD" },
          },
        },
      ],
    },
    refunds: [],
    ...overrides,
  };
}

function refund(
  id: string,
  lines: Array<{
    quantity: number;
    restockType?: string | null;
    lineItem?: { id?: string; sku?: string | null } | null;
  }>
) {
  return {
    id,
    refundLineItems: { nodes: lines },
  };
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function installStockMock() {
  mocks.applyStockEvent.mockImplementation(
    async (
      _supabase: unknown,
      params: {
        eventType: string;
        eventKey?: string;
        marketplace: string;
        externalOrderId: string;
        items: Array<{ inventory_item_id: string; quantity: number }>;
      }
    ) => {
      const eventKey =
        params.eventKey ??
        `${params.marketplace}:order:${params.externalOrderId}:${params.eventType}`;
      if (mocks.failNextStockEvent) {
        mocks.failNextStockEvent = false;
        return {
          ok: false,
          status: "failed",
          eventKey,
          lines: [],
          oversoldQuantity: 0,
          error: "simulated stock failure",
        };
      }
      if (mocks.eventKeys.has(eventKey)) {
        return {
          ok: true,
          status: "duplicate",
          eventKey,
          lines: [],
          oversoldQuantity: 0,
        };
      }
      mocks.eventKeys.add(eventKey);
      const fake = mocks.fake!;
      const quantity = params.items.reduce((sum, item) => sum + item.quantity, 0);
      for (const item of params.items) {
        const inv = fake.tables.inventory_items.find(
          (row) => row.id === item.inventory_item_id
        );
        if (!inv) continue;
        const delta =
          params.eventType === "sale" ? -item.quantity : item.quantity;
        inv.quantity = Number(inv.quantity) + delta;
      }
      mocks.stockCalls.push({ eventType: params.eventType, eventKey, quantity });
      return {
        ok: true,
        status: "processed",
        eventKey,
        lines: [],
        oversoldQuantity: 0,
      };
    }
  );
}

function makeFake(overrides: Record<string, Array<Record<string, unknown>>> = {}) {
  const fake = createFakeSupabase({
    tables: {
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "PKM-065",
          quantity: 5,
          reserved_quantity: 0,
          sold_quantity: 0,
        },
      ],
      marketplace_listings: [],
      inventory_sync_queue: [],
      inventory_conflicts: [],
      orders: [],
      order_items: [],
      ...overrides,
    },
  });
  mocks.fake = fake;
  return fake;
}

function existingOrderState(
  quantity: number,
  overrides: Record<string, unknown> = {}
) {
  return {
    orders: [
      {
        id: "order-1",
        business_id: "biz-1",
        marketplace: "shopify",
        external_order_id: "#5001",
        order_status: "awaiting_fulfillment",
        fulfillment_status: "unfulfilled",
        stock_deducted: true,
        stock_restored: false,
        ...overrides,
      },
    ],
    order_items: [
      {
        id: "oi-1",
        business_id: "biz-1",
        order_id: "order-1",
        inventory_item_id: "inv-1",
        external_line_id: "gid://shopify/LineItem/1",
        sku: "PKM-065",
        card_name: "Pikachu",
        quantity,
        quantity_restored: 0,
      },
    ],
  };
}

beforeEach(() => {
  mocks.fake = null;
  mocks.eventKeys.clear();
  mocks.stockCalls = [];
  mocks.failNextStockEvent = false;
  mocks.applyStockEvent.mockReset();
  mocks.recordConflict.mockReset();
  mocks.queueSync.mockReset();
  mocks.recordConflict.mockResolvedValue({ ok: true });
  mocks.queueSync.mockImplementation(
    async (_supabase: unknown, params: { inventoryItemId: string }) => ({
      ok: true,
      availableQuantity: 0,
      queued: [{ inventoryItemId: params.inventoryItemId }],
      skipped: [],
    })
  );
  installStockMock();
});

describe("Shopify order query uses supported refund structure (API 2026-10)", () => {
  it("requests refunds as a plain list and refund line items via nodes", async () => {
    let requestedUrl = "";
    let requestedQuery = "";
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requestedUrl = String(input);
      requestedQuery = JSON.parse(String(init?.body)).query;
      return jsonResponse({
        data: {
          orders: {
            nodes: [
              graphqlOrder({
                refunds: [
                  refund("gid://shopify/Refund/1", [
                    {
                      quantity: 1,
                      restockType: "RETURN",
                      lineItem: {
                        id: "gid://shopify/LineItem/1",
                        sku: "PKM-065",
                      },
                    },
                  ]),
                ],
              }),
            ],
          },
        },
      });
    }) as typeof fetch;

    const result = await fetchShopifyOrders(
      "test.myshopify.com",
      "token",
      30,
      undefined,
      fetchImpl
    );

    expect(result.ok).toBe(true);
    expect(requestedUrl).toContain("/admin/api/2026-10/graphql.json");
    expect(requestedQuery).toMatch(
      /refunds\(first: 20\)\s*\{\s*id\s+refundLineItems\(first: 50\)\s*\{\s*nodes\s*\{/
    );
    expect(requestedQuery).not.toMatch(/refunds\([^)]*\)\s*\{\s*nodes\b/);
    expect(Array.isArray(result.data?.[0]?.refunds)).toBe(true);
    expect(result.data?.[0]?.refunds?.[0]?.refundLineItems?.nodes).toHaveLength(1);
  });

  it("handles missing refunds and error responses safely", async () => {
    const noRefunds = (async () =>
      jsonResponse({
        data: { orders: { nodes: [graphqlOrder({ refunds: null })] } },
      })) as typeof fetch;
    const noRefundResult = await fetchShopifyOrders(
      "test.myshopify.com",
      "token",
      30,
      undefined,
      noRefunds
    );
    expect(noRefundResult.ok).toBe(true);
    expect(noRefundResult.data?.[0]?.refunds).toBeNull();

    let calls = 0;
    const unauthorized = (async () => {
      calls += 1;
      return new Response("Unauthorized", { status: 401 });
    }) as typeof fetch;
    const failed = await fetchShopifyOrders(
      "test.myshopify.com",
      "token",
      30,
      undefined,
      unauthorized
    );
    expect(failed.ok).toBe(false);
    expect(failed.error?.code).toBe("SHOPIFY_UNAUTHORIZED");
    expect(calls).toBe(1);
  });
});

describe("Shopify order normalization for refunds, cancellations, and missing data", () => {
  it("handles orders without refunds", () => {
    for (const refunds of [[], null, undefined]) {
      const order = normalizeShopifyOrder(graphqlOrder({ refunds }));
      expect(order.refundLines).toEqual([]);
      expect(order.isCanceled).toBe(false);
      expect(order.isEligibleForStockDeduction).toBe(true);
    }
  });

  it("handles full refunds as a canceled order with refund lines parsed", () => {
    const order = normalizeShopifyOrder(
      graphqlOrder({
        displayFinancialStatus: "REFUNDED",
        refunds: [
          refund("gid://shopify/Refund/1", [
            {
              quantity: 2,
              restockType: "RETURN",
              lineItem: { id: "gid://shopify/LineItem/1", sku: "PKM-065" },
            },
          ]),
        ],
      })
    );
    expect(order.isCanceled).toBe(true);
    expect(order.orderStatus).toBe("canceled");
    expect(order.isEligibleForStockDeduction).toBe(false);
    expect(order.refundLines).toHaveLength(1);
    expect(order.refundLines[0]).toMatchObject({
      refundId: "gid://shopify/Refund/1",
      lineId: "gid://shopify/LineItem/1",
      quantity: 2,
      restock: true,
    });
  });

  it("handles partial refunds and restock types", () => {
    const order = normalizeShopifyOrder(
      graphqlOrder({
        displayFinancialStatus: "PARTIALLY_REFUNDED",
        refunds: [
          refund("gid://shopify/Refund/1", [
            {
              quantity: 1,
              restockType: "RETURN",
              lineItem: { id: "gid://shopify/LineItem/1", sku: "PKM-065" },
            },
            {
              quantity: 1,
              restockType: "NO_RESTOCK",
              lineItem: { id: "gid://shopify/LineItem/1", sku: "PKM-065" },
            },
          ]),
        ],
      })
    );
    expect(order.isCanceled).toBe(false);
    expect(order.isEligibleForStockDeduction).toBe(true);
    expect(order.refundLines.filter((line) => line.restock)).toHaveLength(1);
    expect(order.refundLines.filter((line) => !line.restock)).toHaveLength(1);
  });

  it("handles multiple refunds on the same line with distinct refund IDs", () => {
    const order = normalizeShopifyOrder(
      graphqlOrder({
        displayFinancialStatus: "PARTIALLY_REFUNDED",
        refunds: [
          refund("gid://shopify/Refund/1", [
            {
              quantity: 1,
              restockType: "RETURN",
              lineItem: { id: "gid://shopify/LineItem/1", sku: "PKM-065" },
            },
          ]),
          refund("gid://shopify/Refund/2", [
            {
              quantity: 1,
              restockType: "RETURN",
              lineItem: { id: "gid://shopify/LineItem/1", sku: "PKM-065" },
            },
          ]),
        ],
      })
    );
    expect(order.refundLines).toHaveLength(2);
    expect(order.refundLines.map((line) => line.refundId)).toEqual([
      "gid://shopify/Refund/1",
      "gid://shopify/Refund/2",
    ]);
  });

  it("handles cancellations with and without refund lines", () => {
    const canceled = normalizeShopifyOrder(
      graphqlOrder({ cancelledAt: "2026-12-01T11:00:00Z" })
    );
    expect(canceled.isCanceled).toBe(true);
    expect(canceled.isEligibleForStockDeduction).toBe(false);
    expect(canceled.orderStatus).toBe("canceled");
    expect(canceled.refundLines).toEqual([]);
  });

  it("handles missing or incomplete refund details without throwing", () => {
    const order = normalizeShopifyOrder(
      graphqlOrder({
        displayFinancialStatus: "PARTIALLY_REFUNDED",
        refunds: [
          { id: "r-empty", refundLineItems: null },
          { id: "r-no-nodes", refundLineItems: { nodes: [] } },
          refund("r-no-line", [
            { quantity: 1, restockType: "RETURN", lineItem: null },
          ]),
          refund("r-zero-qty", [
            {
              quantity: 0,
              restockType: "RETURN",
              lineItem: { id: "gid://shopify/LineItem/1", sku: "PKM-065" },
            },
          ]),
        ],
      })
    );
    expect(order.refundLines).toHaveLength(1);
    expect(order.refundLines[0]).toMatchObject({
      refundId: "r-no-line",
      lineId: "refund-line-0",
      sku: null,
      restock: true,
    });
  });
});

describe("Shopify order processing inventory safety", () => {
  it("deducts a sale exactly once across repeated sync requests", async () => {
    const fake = makeFake();
    const order = normalizeShopifyOrder(graphqlOrder());

    const first = await processMarketplaceOrder(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-shop",
      order,
    });
    expect(first.ok).toBe(true);
    expect(first.created).toBe(true);
    expect(first.stockDeducted).toBe(2);
    expect(fake.tables.inventory_items[0].quantity).toBe(3);

    const second = await processMarketplaceOrder(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-shop",
      order,
    });
    expect(second.ok).toBe(true);
    expect(second.stockDeducted).toBe(0);
    expect(fake.tables.inventory_items[0].quantity).toBe(3);
    expect(mocks.stockCalls.filter((c) => c.eventType === "sale")).toHaveLength(1);
  });

  it("restores a full refund as a single cancellation restore, never twice", async () => {
    const fake = makeFake({
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "PKM-065",
          quantity: 3,
          reserved_quantity: 0,
          sold_quantity: 0,
        },
      ],
      ...existingOrderState(2),
    });
    const order = normalizeShopifyOrder(
      graphqlOrder({
        displayFinancialStatus: "REFUNDED",
        refunds: [
          refund("gid://shopify/Refund/1", [
            {
              quantity: 2,
              restockType: "RETURN",
              lineItem: { id: "gid://shopify/LineItem/1", sku: "PKM-065" },
            },
          ]),
        ],
      })
    );

    const first = await processMarketplaceOrder(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-shop",
      order,
    });
    expect(first.ok).toBe(true);
    expect(first.stockRestored).toBe(2);
    expect(fake.tables.inventory_items[0].quantity).toBe(5);
    expect(mocks.stockCalls.map((c) => c.eventType)).toEqual(["cancellation"]);
    expect(fake.tables.orders[0].stock_restored).toBe(true);

    const second = await processMarketplaceOrder(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-shop",
      order,
    });
    expect(second.ok).toBe(true);
    expect(second.stockRestored).toBe(0);
    expect(fake.tables.inventory_items[0].quantity).toBe(5);
    expect(mocks.stockCalls).toHaveLength(1);
  });

  it("processes multiple partial refunds on one line once each and caps at ordered quantity", async () => {
    const fake = makeFake({
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "PKM-065",
          quantity: 3,
          reserved_quantity: 0,
          sold_quantity: 0,
        },
      ],
      ...existingOrderState(2),
    });
    const order = normalizeShopifyOrder(
      graphqlOrder({
        displayFinancialStatus: "PARTIALLY_REFUNDED",
        refunds: [
          refund("gid://shopify/Refund/1", [
            {
              quantity: 1,
              restockType: "RETURN",
              lineItem: { id: "gid://shopify/LineItem/1", sku: "PKM-065" },
            },
          ]),
          refund("gid://shopify/Refund/2", [
            {
              quantity: 5,
              restockType: "RETURN",
              lineItem: { id: "gid://shopify/LineItem/1", sku: "PKM-065" },
            },
          ]),
        ],
      })
    );

    const first = await processMarketplaceOrder(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-shop",
      order,
    });
    expect(first.ok).toBe(true);
    // First refund restores 1; second is capped at the remaining 1.
    expect(first.stockRestored).toBe(2);
    expect(fake.tables.inventory_items[0].quantity).toBe(5);
    expect(fake.tables.order_items[0].quantity_restored).toBe(2);
    expect(mocks.stockCalls).toHaveLength(2);
    expect(new Set(mocks.stockCalls.map((c) => c.eventKey)).size).toBe(2);

    const second = await processMarketplaceOrder(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-shop",
      order,
    });
    expect(second.ok).toBe(true);
    expect(second.stockRestored).toBe(0);
    expect(fake.tables.inventory_items[0].quantity).toBe(5);
    expect(mocks.stockCalls).toHaveLength(2);
  });

  it("does not restore stock twice for cancellation that also carries refund lines", async () => {
    const fake = makeFake({
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "PKM-065",
          quantity: 3,
          reserved_quantity: 0,
          sold_quantity: 0,
        },
      ],
      ...existingOrderState(2),
    });
    const order = normalizeShopifyOrder(
      graphqlOrder({
        cancelledAt: "2026-12-01T11:00:00Z",
        displayFinancialStatus: "REFUNDED",
        refunds: [
          refund("gid://shopify/Refund/1", [
            {
              quantity: 2,
              restockType: "RETURN",
              lineItem: { id: "gid://shopify/LineItem/1", sku: "PKM-065" },
            },
          ]),
        ],
      })
    );

    const result = await processMarketplaceOrder(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-shop",
      order,
    });
    expect(result.ok).toBe(true);
    expect(result.stockRestored).toBe(2);
    expect(fake.tables.inventory_items[0].quantity).toBe(5);
    expect(mocks.stockCalls.map((c) => c.eventType)).toEqual(["cancellation"]);
  });

  it("skips refund lines with missing line details without changing stock", async () => {
    const fake = makeFake({
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "PKM-065",
          quantity: 3,
          reserved_quantity: 0,
          sold_quantity: 0,
        },
      ],
      ...existingOrderState(2),
    });
    const order = normalizeShopifyOrder(
      graphqlOrder({
        displayFinancialStatus: "PARTIALLY_REFUNDED",
        refunds: [
          { id: "r-empty", refundLineItems: null },
          refund("r-no-line", [
            { quantity: 1, restockType: "RETURN", lineItem: null },
          ]),
        ],
      })
    );

    const result = await processMarketplaceOrder(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-shop",
      order,
    });
    expect(result.ok).toBe(true);
    expect(result.stockRestored).toBe(0);
    expect(fake.tables.inventory_items[0].quantity).toBe(3);
    expect(mocks.stockCalls).toHaveLength(0);
  });

  it("keeps stock unchanged when the stock engine fails and completes the retry once", async () => {
    const fake = makeFake({
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "PKM-065",
          quantity: 3,
          reserved_quantity: 0,
          sold_quantity: 0,
        },
      ],
      ...existingOrderState(2),
    });
    const order = normalizeShopifyOrder(
      graphqlOrder({
        displayFinancialStatus: "REFUNDED",
        refunds: [
          refund("gid://shopify/Refund/1", [
            {
              quantity: 2,
              restockType: "RETURN",
              lineItem: { id: "gid://shopify/LineItem/1", sku: "PKM-065" },
            },
          ]),
        ],
      })
    );

    mocks.failNextStockEvent = true;
    const failed = await processMarketplaceOrder(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-shop",
      order,
    });
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain("simulated stock failure");
    expect(failed.stockRestored).toBe(0);
    expect(fake.tables.inventory_items[0].quantity).toBe(3);
    expect(fake.tables.orders[0].stock_restored).toBe(false);
    expect(mocks.recordConflict).toHaveBeenCalledTimes(1);

    const retried = await processMarketplaceOrder(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-shop",
      order,
    });
    expect(retried.ok).toBe(true);
    expect(retried.stockRestored).toBe(2);
    expect(fake.tables.inventory_items[0].quantity).toBe(5);
    expect(fake.tables.orders[0].stock_restored).toBe(true);
  });

  it("treats a duplicate stock event as already applied without double deduction", async () => {
    const fake = makeFake({
      orders: [
        {
          id: "order-1",
          business_id: "biz-1",
          marketplace: "shopify",
          external_order_id: "#5001",
          order_status: "awaiting_fulfillment",
          fulfillment_status: "unfulfilled",
          stock_deducted: false,
          stock_restored: false,
        },
      ],
      order_items: [
        {
          id: "oi-1",
          business_id: "biz-1",
          order_id: "order-1",
          inventory_item_id: "inv-1",
          external_line_id: "gid://shopify/LineItem/1",
          sku: "PKM-065",
          card_name: "Pikachu",
          quantity: 2,
          quantity_restored: 0,
        },
      ],
    });
    // Simulate a previous run that recorded the stock event but crashed before
    // updating the order flag.
    mocks.eventKeys.add("shopify:order:#5001:sale");

    const result = await processMarketplaceOrder(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-shop",
      order: normalizeShopifyOrder(graphqlOrder()),
    });
    expect(result.ok).toBe(true);
    expect(fake.tables.inventory_items[0].quantity).toBe(5);
    expect(mocks.stockCalls).toHaveLength(0);
    expect(fake.tables.orders[0].stock_deducted).toBe(true);
  });
});

describe("Shopify GraphQL retry behavior", () => {
  it("retries rate-limited requests and succeeds", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("rate limited", {
          status: 429,
          headers: { "retry-after": "0.001" },
        });
      }
      return jsonResponse({ data: { ok: true } });
    }) as typeof fetch;

    const result = await shopifyGraphql<{ ok: boolean }>(
      "test.myshopify.com",
      "token",
      "query Test { ok }",
      {},
      fetchImpl
    );
    expect(result.ok).toBe(true);
    expect(result.data?.ok).toBe(true);
    expect(calls).toBe(2);
  });

  it("retries throttled GraphQL responses and gives up after repeated 5xx errors", async () => {
    let throttleCalls = 0;
    const throttleFetch = (async () => {
      throttleCalls += 1;
      if (throttleCalls === 1) {
        return jsonResponse({
          errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }],
        });
      }
      return jsonResponse({ data: { orders: { nodes: [] } } });
    }) as typeof fetch;
    const throttled = await shopifyGraphql<{ orders: { nodes: [] } }>(
      "test.myshopify.com",
      "token",
      "query Test { orders { nodes { id } } }",
      {},
      throttleFetch
    );
    expect(throttled.ok).toBe(true);
    expect(throttleCalls).toBe(2);

    let serverCalls = 0;
    const serverErrorFetch = (async () => {
      serverCalls += 1;
      return new Response("unavailable", { status: 503 });
    }) as typeof fetch;
    const failed = await shopifyGraphql(
      "test.myshopify.com",
      "token",
      "query Test { ok }",
      {},
      serverErrorFetch
    );
    expect(failed.ok).toBe(false);
    expect(failed.error?.status).toBe(503);
    expect(serverCalls).toBe(3);
  });

  it("retries network errors and returns a safe error after retries exhaust", async () => {
    let networkCalls = 0;
    const networkFetch = (async () => {
      networkCalls += 1;
      if (networkCalls === 1) throw new Error("socket hang up");
      return jsonResponse({ data: { ok: true } });
    }) as typeof fetch;
    const recovered = await shopifyGraphql<{ ok: boolean }>(
      "test.myshopify.com",
      "token",
      "query Test { ok }",
      {},
      networkFetch
    );
    expect(recovered.ok).toBe(true);
    expect(networkCalls).toBe(2);

    let failCalls = 0;
    const alwaysFail = (async () => {
      failCalls += 1;
      throw new Error("network down");
    }) as typeof fetch;
    const failed = await shopifyGraphql(
      "test.myshopify.com",
      "token",
      "query Test { ok }",
      {},
      alwaysFail
    );
    expect(failed.ok).toBe(false);
    expect(failed.error?.code).toBe("SHOPIFY_NETWORK_ERROR");
    expect(failed.error?.retryable).toBe(true);
    expect(failCalls).toBe(3);
  });
});
