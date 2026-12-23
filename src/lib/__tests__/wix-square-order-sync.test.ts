import { describe, expect, it } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";
import {
  normalizeSquareOrder,
  normalizeWixOrder,
} from "@/lib/inventory/order-events";
import { syncWixOrdersToDb } from "@/lib/marketplaces/wix-workflows";
import { syncSquareOrdersToDb } from "@/lib/marketplaces/square-workflows";
import { searchWixOrders } from "@/lib/marketplaces/wix-api";
import { searchSquareOrders } from "@/lib/marketplaces/square-api";
import { encryptMarketplaceToken } from "@/lib/marketplaces/crypto";
import type { FetchLike } from "@/lib/marketplaces/ebay-api";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

process.env.MARKETPLACE_ENCRYPTION_KEY =
  "test-encryption-key-for-unit-tests-only";

const FUTURE = new Date(Date.now() + 3600_000).toISOString();

function stockRpc() {
  const processedKeys = new Set<string>();
  return (
    fn: string,
    args: Record<string, unknown>,
    tables: Record<string, Array<Record<string, unknown>>>
  ) => {
    if (fn !== "apply_inventory_stock_event") {
      return { data: null, error: { message: `RPC ${fn} is not stubbed` } };
    }
    const eventKey = String(args.p_event_key);
    const eventType = String(args.p_event_type);
    if (processedKeys.has(eventKey)) {
      return {
        data: {
          status: "duplicate",
          event_key: eventKey,
          lines: [],
          oversold_quantity: 0,
        },
        error: null,
      };
    }
    processedKeys.add(eventKey);
    const items = (args.p_items ?? []) as Array<{
      inventory_item_id: string;
      quantity: number;
    }>;
    const lines: Array<Record<string, unknown>> = [];
    for (const item of items) {
      const inv = (tables.inventory_items ?? []).find(
        (row) => row.id === item.inventory_item_id
      );
      if (!inv) continue;
      const before = Number(inv.quantity ?? 0);
      const delta = eventType === "sale" ? -item.quantity : item.quantity;
      inv.quantity = Math.max(0, before + delta);
      lines.push({
        inventory_item_id: inv.id,
        quantity: item.quantity,
        available_before: before,
        available_after: inv.quantity,
        status: "applied",
      });
    }
    (tables.inventory_order_events ??= []).push({
      id: `event-${processedKeys.size}`,
      event_key: eventKey,
      event_type: eventType,
      marketplace: args.p_marketplace,
      external_order_id: args.p_external_order_id,
      business_id: args.p_business_id,
      connection_id: args.p_connection_id,
      status: "processed",
    });
    return {
      data: {
        status: "processed",
        event_key: eventKey,
        lines,
        oversold_quantity: 0,
      },
      error: null,
    };
  };
}

function makeFake(overrides: Record<string, unknown[]> = {}) {
  const fake = createFakeSupabase({
    tables: {
      inventory_items: [],
      marketplace_listings: [],
      inventory_sync_queue: [],
      inventory_conflicts: [],
      inventory_order_events: [],
      orders: [],
      order_items: [],
      marketplace_connections: [],
      marketplace_credentials: [],
      marketplace_sync_logs: [],
      ...overrides,
    } as Record<string, Array<Record<string, unknown>>>,
    rpc: stockRpc(),
  });
  return fake;
}

function wixConnection(
  overrides: Partial<MarketplaceConnectionRecord> = {}
): MarketplaceConnectionRecord {
  return {
    id: "conn-wix",
    business_id: "biz-1",
    provider: "wix",
    region: "US",
    currency: "USD",
    account_identifier: "My Wix Store",
    status: "connected",
    capabilities: {
      authentication: "oauth",
      catalogMatching: true,
      productListing: true,
      inventorySynchronization: true,
      orderRetrieval: true,
      priceUpdates: false,
      listingUpdates: true,
      listingDeletion: true,
      csvExportFallback: false,
    },
    policies: {},
    settings: { wixSiteId: "site-1" },
    last_synced_at: null,
    last_error: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as MarketplaceConnectionRecord;
}

function squareConnection(
  overrides: Partial<MarketplaceConnectionRecord> = {}
): MarketplaceConnectionRecord {
  return {
    id: "conn-square",
    business_id: "biz-1",
    provider: "square",
    region: "US",
    currency: "USD",
    account_identifier: "My Square Shop",
    status: "connected",
    capabilities: {
      authentication: "oauth",
      catalogMatching: true,
      productListing: true,
      inventorySynchronization: true,
      orderRetrieval: true,
      priceUpdates: false,
      listingUpdates: true,
      listingDeletion: true,
      csvExportFallback: false,
    },
    policies: {},
    settings: {
      defaultLocationId: "LOC_1",
      squareLocations: [
        { id: "LOC_1", name: "Main" },
        { id: "LOC_2", name: "Second" },
      ],
    },
    last_synced_at: null,
    last_error: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as MarketplaceConnectionRecord;
}

function wixCredential(connectionId = "conn-wix") {
  return {
    id: "cred-wix",
    business_id: "biz-1",
    connection_id: connectionId,
    provider: "wix",
    encrypted_access_token: encryptMarketplaceToken("wix-token"),
    encrypted_refresh_token: null,
    token_type: "API_KEY",
    scopes: [],
    access_token_expires_at: FUTURE,
    key_version: 1,
  };
}

function squareCredential(connectionId = "conn-square") {
  return {
    id: "cred-square",
    business_id: "biz-1",
    connection_id: connectionId,
    provider: "square",
    encrypted_access_token: encryptMarketplaceToken("square-token"),
    encrypted_refresh_token: null,
    token_type: "Bearer",
    scopes: [],
    access_token_expires_at: FUTURE,
    key_version: 1,
  };
}

function wixOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: "wix-o1",
    number: "1001",
    createdDate: "2026-12-20T10:00:00.000Z",
    updatedDate: "2026-12-20T10:00:00.000Z",
    status: "APPROVED",
    paymentStatus: "PAID",
    fulfillmentStatus: "NOT_FULFILLED",
    currency: "USD",
    priceSummary: { total: { amount: "20.00", currency: "USD" } },
    buyerInfo: { email: "buyer@example.com" },
    lineItems: [
      {
        id: "line-1",
        productName: { original: "Pikachu" },
        physicalProperties: { sku: "PKM-1" },
        catalogReference: { catalogItemId: "wix-prod-1" },
        quantity: 1,
        price: { amount: "20.00" },
      },
    ],
    ...overrides,
  };
}

function squareOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: "sq-o1",
    location_id: "LOC_1",
    created_at: "2026-12-20T10:00:00.000Z",
    updated_at: "2026-12-20T10:00:00.000Z",
    state: "COMPLETED",
    total_money: { amount: 2000, currency: "USD" },
    fulfillments: [{ uid: "ful-1", type: "SHIPMENT", state: "COMPLETED" }],
    line_items: [
      {
        uid: "sq-line-1",
        name: "Pikachu",
        quantity: "1",
        catalog_object_id: "SQ_VAR_1",
        base_price_money: { amount: 2000, currency: "USD" },
      },
    ],
    ...overrides,
  };
}

describe("Wix order normalization", () => {
  it("maps multi-item orders, totals, currency, SKU, catalog ID, and statuses", () => {
    const order = normalizeWixOrder(
      wixOrder({
        priceSummary: { total: { amount: "35.50", currency: "CAD" } },
        currency: "CAD",
        lineItems: [
          {
            id: "l1",
            productName: { original: "Pikachu" },
            physicalProperties: { sku: "PKM-1" },
            catalogReference: { catalogItemId: "wix-prod-1" },
            quantity: 2,
            price: { amount: "10.00" },
          },
          {
            id: "l2",
            productName: { original: "Charizard" },
            physicalProperties: { sku: "PKM-2" },
            quantity: 1,
            price: { amount: "15.50" },
          },
        ],
      })
    );

    expect(order.marketplace).toBe("wix");
    expect(order.externalOrderId).toBe("wix-o1");
    expect(order.totalValue).toBe(35.5);
    expect(order.currency).toBe("CAD");
    expect(order.lines).toHaveLength(2);
    expect(order.lines[0].sku).toBe("PKM-1");
    expect(order.lines[0].quantity).toBe(2);
    expect(order.lines[0].unitPrice).toBe(10);
    expect(order.lines[0].lineId).toBe("l1");
    expect(order.lines[0].catalogItemId).toBe("wix-prod-1");
    expect(order.lines[1].sku).toBe("PKM-2");
    expect(order.orderStatus).toBe("awaiting_fulfillment");
    expect(order.fulfillmentStatus).toBe("unfulfilled");
    expect(order.isEligibleForStockDeduction).toBe(true);
    expect(order.customerReference).toBeNull();
  });

  it("uses REST order date fields and maps unit vs line-total price shapes", () => {
    const order = normalizeWixOrder(
      wixOrder({
        purchasedDate: "2026-11-15T09:00:00.000Z",
        createdDate: "2026-12-20T10:00:00.000Z",
        updatedDate: "2026-12-21T11:00:00.000Z",
        lineItems: [
          {
            id: "line-price",
            productName: { original: "Pikachu" },
            physicalProperties: { sku: "PKM-1" },
            catalogReference: {
              catalogItemId: "wix-prod-1",
              options: { variantId: "wix-var-1" },
            },
            quantity: 2,
            price: { amount: "10.00" },
          },
          {
            id: "line-total-only",
            productName: { original: "Charizard" },
            physicalProperties: { sku: "PKM-2" },
            quantity: 2,
            lineItemPrice: { amount: "30.00" },
          },
          {
            id: "line-full-price",
            productName: { original: "Blastoise" },
            physicalProperties: { sku: "PKM-3" },
            quantity: 1,
            fullPrice: { amount: "7.25" },
          },
        ],
      })
    );

    // purchasedDate is the real purchase time; createdDate is only a fallback.
    expect(order.orderDate).toBe("2026-11-15T09:00:00.000Z");
    const raw = order.raw as Record<string, unknown>;
    expect(raw.purchasedDate).toBe("2026-11-15T09:00:00.000Z");
    expect(raw.createdDate).toBe("2026-12-20T10:00:00.000Z");
    expect(raw.updatedDate).toBe("2026-12-21T11:00:00.000Z");
    expect(order.lines[0].unitPrice).toBe(10);
    expect(order.lines[0].catalogVariationId).toBe("wix-var-1");
    // lineItemPrice is a line total, so it is divided by quantity.
    expect(order.lines[1].unitPrice).toBe(15);
    expect(order.lines[2].unitPrice).toBe(7.25);

    const createdOnly = normalizeWixOrder(
      wixOrder({ purchasedDate: undefined })
    );
    expect(createdOnly.orderDate).toBe("2026-12-20T10:00:00.000Z");
  });

  it("maps Wix cumulative restock quantities and cancellations", () => {
    const refunded = normalizeWixOrder(
      wixOrder({
        paymentStatus: "PARTIALLY_REFUNDED",
        lineItems: [
          {
            id: "line-1",
            productName: { original: "Pikachu" },
            physicalProperties: { sku: "PKM-1" },
            quantity: 2,
            price: { amount: "10.00" },
            refundQuantity: 1,
            restockQuantity: 1,
          },
        ],
      })
    );
    expect(refunded.isCanceled).toBe(false);
    expect(refunded.refundLines).toHaveLength(1);
    expect(refunded.refundLines[0].refundId).toBe("wix-line-line-1");
    expect(refunded.refundLines[0].lineId).toBe("line-1");
    expect(refunded.refundLines[0].quantity).toBe(1);
    expect(refunded.refundLines[0].restock).toBe(true);
    expect(refunded.refundLines[0].cumulative).toBe(true);

    const canceled = normalizeWixOrder(
      wixOrder({ status: "CANCELED", paymentStatus: "CANCELED" })
    );
    expect(canceled.isCanceled).toBe(true);
    expect(canceled.orderStatus).toBe("canceled");
    expect(canceled.fulfillmentStatus).toBe("canceled");
    expect(canceled.isEligibleForStockDeduction).toBe(false);

    const fullyRefunded = normalizeWixOrder(
      wixOrder({ paymentStatus: "FULLY_REFUNDED" })
    );
    expect(fullyRefunded.isCanceled).toBe(true);
  });
});

describe("Square order normalization", () => {
  it("maps cents totals, variation IDs, fulfillment, and returns", () => {
    const order = normalizeSquareOrder(
      squareOrder({
        total_money: { amount: 2550, currency: "CAD" },
        line_items: [
          {
            uid: "u1",
            name: "Pikachu",
            quantity: "2",
            catalog_object_id: "VAR_1",
            base_price_money: { amount: 1000, currency: "CAD" },
          },
          {
            uid: "u2",
            name: "Charizard",
            quantity: "1",
            catalog_object_id: "VAR_2",
            base_price_money: { amount: 550, currency: "CAD" },
          },
        ],
        returns: [
          {
            id: "ret-1",
            return_line_items: [
              {
                uid: "rl-1",
                source_order_line_uid: "u1",
                catalog_object_id: "VAR_1",
                quantity: "1",
              },
            ],
          },
        ],
      })
    );

    expect(order.marketplace).toBe("square");
    expect(order.externalOrderId).toBe("sq-o1");
    expect(order.totalValue).toBe(25.5);
    expect(order.currency).toBe("CAD");
    expect(order.lines).toHaveLength(2);
    expect(order.lines[0].lineId).toBe("u1");
    expect(order.lines[0].quantity).toBe(2);
    expect(order.lines[0].unitPrice).toBe(10);
    expect(order.lines[0].catalogVariationId).toBe("VAR_1");
    expect(order.lines[1].unitPrice).toBe(5.5);
    expect(order.orderStatus).toBe("shipped");
    expect(order.fulfillmentStatus).toBe("shipped");
    expect(order.isEligibleForStockDeduction).toBe(true);
    expect(order.refundLines).toHaveLength(1);
    expect(order.refundLines[0].refundId).toBe("ret-1");
    expect(order.refundLines[0].lineId).toBe("u1");
    expect(order.refundLines[0].quantity).toBe(1);
    expect(order.refundLines[0].restock).toBe(true);

    const canceled = normalizeSquareOrder(
      squareOrder({ state: "CANCELED", fulfillments: [] })
    );
    expect(canceled.isCanceled).toBe(true);
    expect(canceled.orderStatus).toBe("canceled");
    expect(canceled.fulfillmentStatus).toBe("canceled");
    expect(canceled.isEligibleForStockDeduction).toBe(false);
  });
});

describe("Wix and Square order API pagination", () => {
  it("sends Wix cursor pagination and updated-date filter", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl: FetchLike = async (_input, init) => {
      bodies.push(JSON.parse(String(init?.body ?? "{}")));
      if (bodies.length === 1) {
        return new Response(
          JSON.stringify({
            orders: [wixOrder()],
            metadata: { hasNext: true, cursors: { next: "cursor-2" } },
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          orders: [wixOrder({ id: "wix-o2" })],
          metadata: { hasNext: false },
        }),
        { status: 200 }
      );
    };

    const first = await searchWixOrders({
      apiKey: "wix-token",
      siteId: "site-1",
      sinceIso: "2026-12-01T00:00:00.000Z",
      fetchImpl,
    });
    expect(first.ok).toBe(true);
    expect(first.pageInfo?.hasNext).toBe(true);
    expect(first.pageInfo?.nextCursor).toBe("cursor-2");
    expect((bodies[0].search as Record<string, unknown>).filter).toEqual({
      updatedDate: { $gte: "2026-12-01T00:00:00.000Z" },
    });

    const second = await searchWixOrders({
      apiKey: "wix-token",
      siteId: "site-1",
      cursor: first.pageInfo?.nextCursor ?? null,
      fetchImpl,
    });
    expect(second.data?.[0].id).toBe("wix-o2");
    expect(
      (
        (bodies[1].search as Record<string, unknown>).cursorPaging as Record<
          string,
          unknown
        >
      ).cursor
    ).toBe("cursor-2");
  });

  it("sends Square cursor pagination, updated filter, and all locations", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl: FetchLike = async (_input, init) => {
      bodies.push(JSON.parse(String(init?.body ?? "{}")));
      if (bodies.length === 1) {
        return new Response(
          JSON.stringify({ orders: [squareOrder()], cursor: "sq-cursor-2" }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({ orders: [squareOrder({ id: "sq-o2" })] }),
        { status: 200 }
      );
    };

    const first = await searchSquareOrders({
      accessToken: "square-token",
      locationIds: ["LOC_1", "LOC_2"],
      sinceIso: "2026-12-01T00:00:00.000Z",
      fetchImpl,
    });
    expect(first.ok).toBe(true);
    expect(first.pageInfo?.hasNext).toBe(true);
    expect(first.pageInfo?.nextCursor).toBe("sq-cursor-2");
    expect(bodies[0].location_ids).toEqual(["LOC_1", "LOC_2"]);
    const firstQuery = bodies[0].query as Record<string, unknown>;
    expect(firstQuery.filter).toEqual({
      date_time_filter: {
        updated_at: { start_at: "2026-12-01T00:00:00.000Z" },
      },
    });

    const second = await searchSquareOrders({
      accessToken: "square-token",
      locationIds: ["LOC_1", "LOC_2"],
      cursor: first.pageInfo?.nextCursor ?? null,
      fetchImpl,
    });
    expect(second.data?.[0].id).toBe("sq-o2");
    expect(bodies[1].cursor).toBe("sq-cursor-2");
  });
});

describe("Wix order sync through shared processing engine", () => {
  it("imports paginated orders, creates items, deducts stock once, and logs details", async () => {
    const fake = makeFake({
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "PKM-1",
          quantity: 5,
          reserved_quantity: 0,
          sold_quantity: 0,
        },
        {
          id: "inv-2",
          business_id: "biz-1",
          sku: "PKM-2",
          quantity: 4,
          reserved_quantity: 0,
          sold_quantity: 0,
        },
      ],
      marketplace_connections: [wixConnection()],
      marketplace_credentials: [wixCredential()],
      marketplace_sync_logs: [],
    });
    let pageCalls = 0;
    const fetchImpl: FetchLike = async (_input, init) => {
      pageCalls += 1;
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (pageCalls === 1) {
        return new Response(
          JSON.stringify({
            orders: [
              wixOrder({
                id: "wix-o1",
                priceSummary: { total: { amount: "30.00", currency: "USD" } },
                lineItems: [
                  {
                    id: "line-1",
                    productName: { original: "Pikachu" },
                    physicalProperties: { sku: "PKM-1" },
                    quantity: 2,
                    price: { amount: "10.00" },
                  },
                  {
                    id: "line-2",
                    productName: { original: "Charizard" },
                    physicalProperties: { sku: "PKM-2" },
                    quantity: 1,
                    price: { amount: "10.00" },
                  },
                ],
              }),
            ],
            metadata: { hasNext: true, cursors: { next: "page-2" } },
          }),
          { status: 200 }
        );
      }
      expect(body.search.cursorPaging.cursor).toBe("page-2");
      return new Response(
        JSON.stringify({
          orders: [wixOrder({ id: "wix-o2" })],
          metadata: { hasNext: false },
        }),
        { status: 200 }
      );
    };

    const first = await syncWixOrdersToDb(fake.client, {
      businessId: "biz-1",
      connection: wixConnection(),
      fetchImpl,
    });

    expect(first.ok).toBe(true);
    expect(first.imported).toBe(2);
    expect(first.failed).toBe(0);
    expect(first.stockDeducted).toBe(4);
    expect(fake.tables.orders).toHaveLength(2);
    expect(fake.tables.order_items).toHaveLength(3);
    expect(fake.tables.order_items[0].inventory_item_id).toBe("inv-1");
    expect(fake.tables.order_items[0].quantity).toBe(2);
    // order_items has no currency column; currency lives on the parent order.
    expect(fake.tables.order_items[0]).not.toHaveProperty("currency");
    // o1 sells 2 + 1, o2 sells 1 more from inv-1.
    expect(fake.tables.inventory_items[0].quantity).toBe(2);
    expect(fake.tables.inventory_items[1].quantity).toBe(3);
    const log = fake.tables.marketplace_sync_logs[0];
    expect(log.status).toBe("completed");
    expect(log.items_processed).toBe(2);
    expect(log.items_failed).toBe(0);
    const details = log.details as Record<string, unknown>;
    expect(details.imported).toBe(2);
    expect(details.pages).toBe(2);
    expect(details.stockDeducted).toBe(4);
    const connection = fake.tables.marketplace_connections[0];
    expect(typeof connection.last_synced_at).toBe("string");
    expect(
      (connection.settings as Record<string, unknown>).ordersSyncSince
    ).toBeDefined();
    expect(fake.tables.orders[0].customer_reference).toBeNull();

    // Second sync of the same orders must not duplicate records or stock.
    pageCalls = 0;
    const second = await syncWixOrdersToDb(fake.client, {
      businessId: "biz-1",
      connection: wixConnection(),
      fetchImpl,
    });
    expect(second.ok).toBe(true);
    expect(second.imported).toBe(0);
    expect(second.stockDeducted).toBe(0);
    expect(fake.tables.orders).toHaveLength(2);
    expect(fake.tables.order_items).toHaveLength(3);
    expect(fake.tables.inventory_items[0].quantity).toBe(2);
    expect(
      fake.tables.inventory_order_events.filter(
        (event) => event.event_type === "sale"
      )
    ).toHaveLength(2);
  });

  it("applies cumulative Wix restocks once and restores cancellations once", async () => {
    const fake = makeFake({
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "PKM-1",
          quantity: 3,
          reserved_quantity: 0,
          sold_quantity: 2,
        },
      ],
      marketplace_connections: [wixConnection()],
      marketplace_credentials: [wixCredential()],
      orders: [
        {
          id: "order-1",
          business_id: "biz-1",
          connection_id: "conn-wix",
          marketplace: "wix",
          external_order_id: "wix-o1",
          order_status: "awaiting_fulfillment",
          fulfillment_status: "unfulfilled",
          total_value: 20,
          currency: "USD",
          stock_deducted: true,
          stock_restored: false,
        },
      ],
      order_items: [
        {
          id: "oi-1",
          business_id: "biz-1",
          order_id: "order-1",
          inventory_item_id: "inv-1",
          external_line_id: "line-1",
          sku: "PKM-1",
          card_name: "Pikachu",
          quantity: 2,
          unit_price: 10,
          currency: "USD",
          quantity_restored: 0,
        },
      ],
    });
    const makeFetch = (restockQuantity: number): FetchLike => async () =>
      new Response(
        JSON.stringify({
          orders: [
            wixOrder({
              paymentStatus: "PARTIALLY_REFUNDED",
              lineItems: [
                {
                  id: "line-1",
                  productName: { original: "Pikachu" },
                  physicalProperties: { sku: "PKM-1" },
                  quantity: 2,
                  price: { amount: "10.00" },
                  refundQuantity: restockQuantity,
                  restockQuantity,
                },
              ],
            }),
          ],
          metadata: { hasNext: false },
        }),
        { status: 200 }
      );

    const first = await syncWixOrdersToDb(fake.client, {
      businessId: "biz-1",
      connection: wixConnection(),
      fetchImpl: makeFetch(1),
    });
    expect(first.stockRestored).toBe(1);
    expect(fake.tables.inventory_items[0].quantity).toBe(4);
    expect(fake.tables.order_items[0].quantity_restored).toBe(1);

    const repeat = await syncWixOrdersToDb(fake.client, {
      businessId: "biz-1",
      connection: wixConnection(),
      fetchImpl: makeFetch(1),
    });
    expect(repeat.stockRestored).toBe(0);
    expect(fake.tables.inventory_items[0].quantity).toBe(4);

    const more = await syncWixOrdersToDb(fake.client, {
      businessId: "biz-1",
      connection: wixConnection(),
      fetchImpl: makeFetch(2),
    });
    expect(more.stockRestored).toBe(1);
    expect(fake.tables.inventory_items[0].quantity).toBe(5);
    expect(fake.tables.order_items[0].quantity_restored).toBe(2);

    const canceled = await syncWixOrdersToDb(fake.client, {
      businessId: "biz-1",
      connection: wixConnection(),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            orders: [wixOrder({ status: "CANCELED" })],
            metadata: { hasNext: false },
          }),
          { status: 200 }
        ),
    });
    expect(canceled.ok).toBe(true);
    expect(fake.tables.orders[0].order_status).toBe("canceled");
    expect(fake.tables.orders[0].stock_restored).toBe(true);
    // Already fully restored by cumulative refunds, so no extra restore.
    expect(fake.tables.inventory_items[0].quantity).toBe(5);
  });

  it("marks the Wix connection as errored and writes a failed log on auth failure", async () => {
    const fake = makeFake({
      marketplace_connections: [wixConnection()],
      marketplace_credentials: [wixCredential()],
    });
    const result = await syncWixOrdersToDb(fake.client, {
      businessId: "biz-1",
      connection: wixConnection(),
      fetchImpl: async () =>
        new Response(JSON.stringify({ message: "Unauthenticated" }), {
          status: 401,
        }),
    });

    expect(result.ok).toBe(false);
    expect(result.error).toContain("Unauthenticated");
    expect(fake.tables.marketplace_connections[0].status).toBe("error");
    expect(String(fake.tables.marketplace_connections[0].auth_error)).toContain(
      "Unauthenticated"
    );
    const log = fake.tables.marketplace_sync_logs[0];
    expect(log.status).toBe("failed");
    expect(log.provider).toBe("wix");
  });
});

describe("Square order sync through shared processing engine", () => {
  it("matches SKUs through variation mappings, paginates, and dedupes", async () => {
    const fake = makeFake({
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "PKM-1",
          quantity: 5,
          reserved_quantity: 0,
          sold_quantity: 0,
        },
        {
          id: "inv-2",
          business_id: "biz-1",
          sku: "PKM-2",
          quantity: 4,
          reserved_quantity: 0,
          sold_quantity: 0,
        },
      ],
      marketplace_listings: [
        {
          id: "listing-1",
          business_id: "biz-1",
          connection_id: "conn-square",
          inventory_item_id: "inv-1",
          sku: "PKM-1",
          status: "active",
          quantity: 5,
          external_listing_id: "SQ_ITEM_1",
          external_offer_id: "SQ_VAR_1",
        },
        {
          id: "listing-2",
          business_id: "biz-1",
          connection_id: "conn-square",
          inventory_item_id: "inv-2",
          sku: "PKM-2",
          status: "active",
          quantity: 4,
          external_listing_id: "SQ_ITEM_2",
          external_offer_id: "SQ_VAR_2",
        },
      ],
      marketplace_connections: [squareConnection()],
      marketplace_credentials: [squareCredential()],
    });
    let calls = 0;
    const fetchImpl: FetchLike = async (_input, init) => {
      calls += 1;
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (calls === 1) {
        expect(body.cursor).toBeUndefined();
        return new Response(
          JSON.stringify({ orders: [squareOrder()], cursor: "next-page" }),
          { status: 200 }
        );
      }
      expect(body.cursor).toBe("next-page");
      return new Response(
        JSON.stringify({
          orders: [
            squareOrder({
              id: "sq-o2",
              total_money: { amount: 1500, currency: "USD" },
              line_items: [
                {
                  uid: "sq-line-2",
                  name: "Charizard",
                  quantity: "1",
                  catalog_object_id: "SQ_VAR_2",
                  base_price_money: { amount: 1500, currency: "USD" },
                },
              ],
            }),
          ],
        }),
        { status: 200 }
      );
    };

    const first = await syncSquareOrdersToDb(fake.client, {
      businessId: "biz-1",
      connection: squareConnection(),
      fetchImpl,
    });

    expect(first.ok).toBe(true);
    expect(first.imported).toBe(2);
    expect(first.failed).toBe(0);
    expect(first.stockDeducted).toBe(2);
    expect(fake.tables.orders).toHaveLength(2);
    expect(fake.tables.orders[0].total_value).toBe(20);
    expect(fake.tables.orders[1].total_value).toBe(15);
    expect(fake.tables.order_items[0].inventory_item_id).toBe("inv-1");
    expect(fake.tables.order_items[1].inventory_item_id).toBe("inv-2");
    expect(fake.tables.inventory_items[0].quantity).toBe(4);
    expect(fake.tables.inventory_items[1].quantity).toBe(3);
    expect(fake.tables.marketplace_sync_logs[0].status).toBe("completed");

    calls = 0;
    const second = await syncSquareOrdersToDb(fake.client, {
      businessId: "biz-1",
      connection: squareConnection(),
      fetchImpl,
    });
    expect(second.imported).toBe(0);
    expect(second.stockDeducted).toBe(0);
    expect(fake.tables.orders).toHaveLength(2);
    expect(fake.tables.inventory_items[0].quantity).toBe(4);
  });

  it("prevents duplicate orders per connection but keeps separate connections separate", async () => {
    const connectionA = squareConnection({ id: "conn-square-a" });
    const connectionB = squareConnection({ id: "conn-square-b" });
    const fake = makeFake({
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "PKM-1",
          quantity: 10,
          reserved_quantity: 0,
          sold_quantity: 0,
        },
      ],
      marketplace_connections: [connectionA, connectionB],
      marketplace_credentials: [
        squareCredential("conn-square-a"),
        squareCredential("conn-square-b"),
      ],
    });
    const fetchImpl: FetchLike = async () =>
      new Response(
        JSON.stringify({
          orders: [
            squareOrder({
              line_items: [
                {
                  uid: "sq-line-1",
                  name: "Pikachu",
                  sku: "PKM-1",
                  quantity: "2",
                  catalog_object_id: "SQ_VAR_1",
                  base_price_money: { amount: 2000, currency: "USD" },
                },
              ],
            }),
          ],
        }),
        { status: 200 }
      );

    const a1 = await syncSquareOrdersToDb(fake.client, {
      businessId: "biz-1",
      connection: connectionA,
      fetchImpl,
    });
    const a2 = await syncSquareOrdersToDb(fake.client, {
      businessId: "biz-1",
      connection: connectionA,
      fetchImpl,
    });
    const b1 = await syncSquareOrdersToDb(fake.client, {
      businessId: "biz-1",
      connection: connectionB,
      fetchImpl,
    });

    expect(a1.imported).toBe(1);
    expect(a2.imported).toBe(0);
    expect(b1.imported).toBe(1);
    expect(fake.tables.orders).toHaveLength(2);
    const connections = fake.tables.orders.map((order) => order.connection_id).sort();
    expect(connections).toEqual(["conn-square-a", "conn-square-b"]);
    // SKU mapping is matched by SKU when no catalog mapping exists.
    expect(fake.tables.order_items[0].inventory_item_id).toBe("inv-1");
    expect(fake.tables.inventory_items[0].quantity).toBe(6);
    expect(
      fake.tables.inventory_order_events.filter(
        (event) => event.event_type === "sale"
      ).length
    ).toBe(2);
  });

  it("processes Square partial returns once and restores cancellations once", async () => {
    const fake = makeFake({
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "PKM-1",
          quantity: 3,
          reserved_quantity: 0,
          sold_quantity: 2,
        },
      ],
      marketplace_connections: [squareConnection()],
      marketplace_credentials: [squareCredential()],
      orders: [
        {
          id: "order-1",
          business_id: "biz-1",
          connection_id: "conn-square",
          marketplace: "square",
          external_order_id: "sq-o1",
          order_status: "shipped",
          fulfillment_status: "shipped",
          total_value: 20,
          currency: "USD",
          stock_deducted: true,
          stock_restored: false,
        },
      ],
      order_items: [
        {
          id: "oi-1",
          business_id: "biz-1",
          order_id: "order-1",
          inventory_item_id: "inv-1",
          external_line_id: "sq-line-1",
          sku: "PKM-1",
          card_name: "Pikachu",
          quantity: 2,
          unit_price: 10,
          currency: "USD",
          quantity_restored: 0,
        },
      ],
    });
    const fetchWithReturn = async (): Promise<Response> =>
      new Response(
        JSON.stringify({
          orders: [
            squareOrder({
              returns: [
                {
                  id: "ret-1",
                  return_line_items: [
                    {
                      uid: "rl-1",
                      source_order_line_uid: "sq-line-1",
                      catalog_object_id: "SQ_VAR_1",
                      quantity: "1",
                    },
                  ],
                },
              ],
            }),
          ],
        }),
        { status: 200 }
      );

    const first = await syncSquareOrdersToDb(fake.client, {
      businessId: "biz-1",
      connection: squareConnection(),
      fetchImpl: fetchWithReturn,
    });
    expect(first.stockRestored).toBe(1);
    expect(fake.tables.inventory_items[0].quantity).toBe(4);
    expect(fake.tables.order_items[0].quantity_restored).toBe(1);

    const repeat = await syncSquareOrdersToDb(fake.client, {
      businessId: "biz-1",
      connection: squareConnection(),
      fetchImpl: fetchWithReturn,
    });
    expect(repeat.stockRestored).toBe(0);
    expect(fake.tables.inventory_items[0].quantity).toBe(4);

    const canceled = await syncSquareOrdersToDb(fake.client, {
      businessId: "biz-1",
      connection: squareConnection(),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            orders: [squareOrder({ state: "CANCELED", fulfillments: [] })],
          }),
          { status: 200 }
        ),
    });
    expect(canceled.ok).toBe(true);
    expect(fake.tables.orders[0].order_status).toBe("canceled");
    expect(fake.tables.orders[0].stock_restored).toBe(true);
    // Remaining 1 unit is restored; total restored equals ordered quantity 2.
    expect(fake.tables.inventory_items[0].quantity).toBe(5);
  });

  it("logs failed Square API requests and marks auth errors", async () => {
    const fake = makeFake({
      marketplace_connections: [squareConnection()],
      marketplace_credentials: [squareCredential()],
    });
    const result = await syncSquareOrdersToDb(fake.client, {
      businessId: "biz-1",
      connection: squareConnection(),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            errors: [{ category: "AUTHENTICATION_ERROR", detail: "Revoked" }],
          }),
          { status: 401 }
        ),
    });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Revoked");
    expect(fake.tables.marketplace_connections[0].status).toBe("error");
    const log = fake.tables.marketplace_sync_logs[0];
    expect(log.status).toBe("failed");
    expect(log.provider).toBe("square");
  });
});
