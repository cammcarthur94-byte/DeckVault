import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";
import { encryptMarketplaceToken } from "@/lib/marketplaces/crypto";
import type { FetchLike } from "@/lib/marketplaces/ebay-api";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

process.env.MARKETPLACE_ENCRYPTION_KEY =
  "phase2-order-sync-test-encryption-key";

const mocks = vi.hoisted(() => ({
  getValidEbayAccessToken: vi.fn(),
}));

vi.mock("@/lib/marketplaces/credentials", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/marketplaces/credentials")>();
  return {
    ...actual,
    getValidEbayAccessToken: mocks.getValidEbayAccessToken,
  };
});

import { fetchShopifyOrders } from "@/lib/marketplaces/shopify-api";
import { syncShopifyOrdersToDb } from "@/lib/marketplaces/shopify-workflows";
import { fetchEbayOrders } from "@/lib/marketplaces/ebay-api";
import { syncEbayOrdersToDb } from "@/lib/marketplaces/ebay-workflows";
import { processMarketplaceOrder } from "@/lib/inventory/order-processing";
import { normalizeShopifyOrder } from "@/lib/inventory/order-events";

const BIZ = "biz-1";
const SHOP_CONN = "conn-shop";
const EBAY_CONN = "conn-ebay";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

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

function makeFake(overrides: Record<string, Array<Record<string, unknown>>> = {}) {
  return createFakeSupabase({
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
    },
    rpc: stockRpc(),
  });
}

function graphqlOrderNode(
  orderId: string,
  options: { sku?: string; quantity?: number; name?: string } = {}
) {
  return {
    id: orderId ? `gid://shopify/Order/${orderId}` : "",
    name: orderId ? options.name ?? `#${orderId}` : "",
    createdAt: "2026-12-20T10:00:00.000Z",
    displayFinancialStatus: "PAID",
    displayFulfillmentStatus: "UNFULFILLED",
    cancelledAt: null,
    totalPriceSet: { shopMoney: { amount: "10.00", currencyCode: "USD" } },
    lineItems: {
      nodes: [
        {
          id: `gid://shopify/LineItem/${orderId || "missing"}`,
          sku: options.sku ?? "PKM-1",
          title: "Pikachu",
          quantity: options.quantity ?? 1,
          variant: { id: `gid://shopify/ProductVariant/${orderId || "missing"}` },
          originalUnitPriceSet: {
            shopMoney: { amount: "10.00", currencyCode: "USD" },
          },
        },
      ],
    },
    refunds: [],
  };
}

function ebayOrder(
  orderId: string,
  options: { sku?: string; quantity?: number } = {}
) {
  return {
    orderId,
    creationDate: "2026-12-20T10:00:00.000Z",
    orderFulfillmentStatus: "NOT_STARTED",
    orderPaymentStatus: "PAID",
    pricingSummary: { total: { value: "10.00", currency: "USD" } },
    buyer: { username: "buyer" },
    lineItems: [
      {
        lineItemId: `${orderId}-line-1`,
        sku: options.sku ?? "PKM-1",
        title: "Pikachu",
        quantity: options.quantity ?? 1,
        lineItemCost: { value: "10.00", currency: "USD" },
      },
    ],
  };
}

function shopifyConnection(settings: Record<string, unknown> = {}) {
  return {
    id: SHOP_CONN,
    business_id: BIZ,
    provider: "shopify",
    region: "US",
    status: "connected",
    shop_domain: "test-store.myshopify.com",
    currency: "USD",
    settings,
    last_synced_at: null,
    last_error: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
}

function shopifyCredential() {
  return {
    id: "cred-shop",
    business_id: BIZ,
    connection_id: SHOP_CONN,
    provider: "shopify",
    encrypted_access_token: encryptMarketplaceToken("shpat_test_token"),
    access_token_expires_at: null,
    encrypted_refresh_token: null,
  };
}

function ebayConnection(
  settings: Record<string, unknown> = {}
): MarketplaceConnectionRecord {
  return {
    id: EBAY_CONN,
    business_id: BIZ,
    provider: "ebay",
    region: "US",
    status: "connected",
    account_identifier: "seller",
    capabilities: {
      authentication: "oauth",
      catalogMatching: true,
      productListing: true,
      inventorySynchronization: true,
      orderRetrieval: true,
      priceUpdates: true,
      listingUpdates: true,
      listingDeletion: true,
      csvExportFallback: true,
    },
    policies: {},
    settings,
    last_synced_at: null,
    last_error: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
}

function inventoryItem(sku = "PKM-1", quantity = 5) {
  return {
    id: "inv-1",
    business_id: BIZ,
    sku,
    quantity,
    reserved_quantity: 0,
    sold_quantity: 0,
  };
}

beforeEach(() => {
  mocks.getValidEbayAccessToken.mockReset();
  mocks.getValidEbayAccessToken.mockResolvedValue({
    ok: true,
    accessToken: "ebay-token",
  });
});

describe("Shopify order pagination and missed-order recovery", () => {
  it("pages through all Shopify orders with after cursor and pageInfo", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        query: string;
        variables: Record<string, unknown>;
      };
      bodies.push(body);
      if (!body.variables.after) {
        return jsonResponse({
          data: {
            orders: {
              nodes: [graphqlOrderNode("1001")],
              pageInfo: { hasNextPage: true, endCursor: "cursor-2" },
            },
          },
        });
      }
      return jsonResponse({
        data: {
          orders: {
            nodes: [graphqlOrderNode("1002")],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      });
    }) as typeof fetch;

    const result = await fetchShopifyOrders(
      "test-store.myshopify.com",
      "token",
      50,
      "updated_at:>=2026-12-01T00:00:00.000Z",
      fetchImpl
    );

    expect(result.ok).toBe(true);
    expect(result.data?.map((o) => o.name)).toEqual(["#1001", "#1002"]);
    expect(result.pages).toBe(2);
    expect(bodies).toHaveLength(2);
    expect(bodies[0].variables).toMatchObject({
      first: 50,
      after: null,
      query: "updated_at:>=2026-12-01T00:00:00.000Z",
    });
    expect(bodies[1].variables).toMatchObject({ after: "cursor-2" });
    expect(bodies[0].query).toContain("pageInfo");
    expect(bodies[0].query).toContain("$after: String");
  });

  it("synchronizes every Shopify page, advances the cursor only on success, and dedupes stock", async () => {
    const oldCursor = "2026-12-01T00:00:00.000Z";
    const fake = makeFake({
      inventory_items: [inventoryItem("PKM-1", 5)],
      marketplace_connections: [
        shopifyConnection({ ordersSyncSince: oldCursor }),
      ],
      marketplace_credentials: [shopifyCredential()],
      marketplace_sync_logs: [],
    });
    const requestedFilters: string[] = [];
    let pages = 0;
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        variables: { after?: string | null; query?: string };
      };
      pages += 1;
      if (body.variables.query) requestedFilters.push(body.variables.query);
      if (!body.variables.after) {
        return jsonResponse({
          data: {
            orders: {
              nodes: [graphqlOrderNode("1001", { quantity: 1 })],
              pageInfo: { hasNextPage: true, endCursor: "cursor-2" },
            },
          },
        });
      }
      return jsonResponse({
        data: {
          orders: {
            nodes: [graphqlOrderNode("1002", { quantity: 2 })],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      });
    }) as typeof fetch;

    const result = await syncShopifyOrdersToDb(
      fake.client,
      BIZ,
      SHOP_CONN,
      fetchImpl
    );

    expect(result.ok).toBe(true);
    expect(result.imported).toBe(2);
    expect(result.failed).toBe(0);
    expect(result.partial).toBe(false);
    expect(result.pages).toBe(2);
    expect(result.stockDeducted).toBe(3);
    expect(pages).toBe(2);
    // Stored cursor is overlapped by 5 minutes so late updates are recovered.
    expect(requestedFilters[0]).toContain("updated_at:>=2026-11-30T23:55:00.000Z");
    expect(fake.tables.orders).toHaveLength(2);
    expect(fake.tables.inventory_items[0].quantity).toBe(2);
    const connection = fake.tables.marketplace_connections[0];
    expect(
      (connection.settings as Record<string, unknown>).ordersSyncSince
    ).not.toBe(oldCursor);
    expect(typeof (connection.settings as Record<string, unknown>).ordersSyncSince).toBe(
      "string"
    );
    const log = fake.tables.marketplace_sync_logs[0];
    expect(log.status).toBe("completed");
    expect(log.items_processed).toBe(2);
    expect(log.items_failed).toBe(0);
    expect(log.details).toMatchObject({
      imported: 2,
      updated: 0,
      failed: 0,
      pages: 2,
    });

    // Re-syncing the same orders does not duplicate rows or deduct stock twice.
    pages = 0;
    let replayPage = 0;
    const replayFetch = (async () => {
      replayPage += 1;
      return jsonResponse({
        data: {
          orders: {
            nodes: [
              graphqlOrderNode(replayPage === 1 ? "1001" : "1002", {
                quantity: replayPage === 1 ? 1 : 2,
              }),
            ],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      });
    }) as typeof fetch;
    const replay = await syncShopifyOrdersToDb(
      fake.client,
      BIZ,
      SHOP_CONN,
      replayFetch
    );
    expect(replay.ok).toBe(true);
    expect(replay.stockDeducted).toBe(0);
    expect(fake.tables.orders).toHaveLength(2);
    expect(fake.tables.inventory_items[0].quantity).toBe(2);
  });

  it("returns partial status and does not advance the Shopify cursor when an order fails", async () => {
    const oldCursor = "2026-12-01T00:00:00.000Z";
    const fake = makeFake({
      inventory_items: [inventoryItem("PKM-1", 5)],
      marketplace_connections: [
        shopifyConnection({ ordersSyncSince: oldCursor }),
      ],
      marketplace_credentials: [shopifyCredential()],
      marketplace_sync_logs: [],
    });
    const fetchImpl = (async () =>
      jsonResponse({
        data: {
          orders: {
            nodes: [
              graphqlOrderNode("1001"),
              graphqlOrderNode("", { name: "" }),
            ],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      })) as typeof fetch;

    const result = await syncShopifyOrdersToDb(
      fake.client,
      BIZ,
      SHOP_CONN,
      fetchImpl
    );

    expect(result.ok).toBe(false);
    expect(result.partial).toBe(true);
    expect(result.failed).toBe(1);
    expect(result.imported).toBe(1);
    expect(result.error).toContain("1 Shopify order(s) failed");
    const connection = fake.tables.marketplace_connections[0];
    expect((connection.settings as Record<string, unknown>).ordersSyncSince).toBe(
      oldCursor
    );
    expect(String(connection.last_error)).toContain("failed");
    const log = fake.tables.marketplace_sync_logs[0];
    expect(log.status).toBe("partial");
    expect(log.items_failed).toBe(1);
  });
});

describe("eBay order pagination and missed-order recovery", () => {
  it("paginates eBay orders with offset and limit and returns all pages", async () => {
    const urls: URL[] = [];
    const fetchImpl: FetchLike = async (input) => {
      const url = new URL(String(input));
      urls.push(url);
      const offset = Number(url.searchParams.get("offset") ?? "0");
      if (offset === 0) {
        return jsonResponse({
          orders: [
            ebayOrder("E-1", { quantity: 1 }),
            ebayOrder("E-2", { quantity: 2 }),
          ],
          total: 3,
        });
      }
      return jsonResponse({
        orders: [ebayOrder("E-3", { quantity: 1 })],
        total: 3,
      });
    };

    const result = await fetchEbayOrders({
      accessToken: "token",
      sinceIso: "2026-12-01T00:00:00.000Z",
      limit: 2,
      fetchImpl,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.orders.map((o) => o.orderId)).toEqual(["E-1", "E-2", "E-3"]);
    expect(result.data?.total).toBe(3);
    expect(result.pageInfo).toMatchObject({ pages: 2, hasMore: false });
    expect(urls).toHaveLength(2);
    expect(urls[0].searchParams.get("limit")).toBe("2");
    expect(urls[0].searchParams.get("offset")).toBe("0");
    expect(urls[0].searchParams.get("filter")).toContain(
      "lastmodifieddate:[2026-12-01T00:00:00.000Z..]"
    );
    expect(urls[1].searchParams.get("offset")).toBe("2");
  });

  it("uses the stored eBay cursor, imports safely, and does not double deduct", async () => {
    const oldCursor = "2026-12-01T00:00:00.000Z";
    const connection = ebayConnection({ ordersSyncSince: oldCursor });
    const fake = makeFake({
      inventory_items: [inventoryItem("PKM-1", 5)],
      marketplace_connections: [{ ...connection }],
      marketplace_sync_logs: [],
    });
    const requestedUrls: URL[] = [];
    const fetchImpl: FetchLike = async (input) => {
      requestedUrls.push(new URL(String(input)));
      return jsonResponse({
        orders: [
          ebayOrder("E-1", { quantity: 1 }),
          ebayOrder("E-2", { quantity: 2 }),
        ],
        total: 2,
      });
    };

    const first = await syncEbayOrdersToDb(fake.client, {
      businessId: BIZ,
      connection,
      fetchImpl,
    });

    expect(first.ok).toBe(true);
    expect(first.imported).toBe(2);
    expect(first.failed).toBe(0);
    expect(first.stockDeducted).toBe(3);
    const filter = requestedUrls[0].searchParams.get("filter") ?? "";
    expect(filter).toContain("2026-11-30T23:55:00.000Z");
    // No hard-coded 24-hour cron cutoff narrows the stored recovery cursor.
    expect(filter).not.toContain(
      new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    );
    expect(fake.tables.orders).toHaveLength(2);
    expect(fake.tables.inventory_items[0].quantity).toBe(2);
    const updated = fake.tables.marketplace_connections[0];
    expect(
      (updated.settings as Record<string, unknown>).ordersSyncSince
    ).not.toBe(oldCursor);
    expect(fake.tables.marketplace_sync_logs[0]).toMatchObject({
      status: "completed",
      items_processed: 2,
      items_failed: 0,
    });

    // Replaying the same orders never duplicates or deducts stock again.
    const replay = await syncEbayOrdersToDb(fake.client, {
      businessId: BIZ,
      connection: updated as unknown as MarketplaceConnectionRecord,
      fetchImpl,
    });
    expect(replay.ok).toBe(true);
    expect(replay.imported).toBe(0);
    expect(replay.stockDeducted).toBe(0);
    expect(fake.tables.orders).toHaveLength(2);
    expect(fake.tables.inventory_items[0].quantity).toBe(2);
  });

  it("returns partial status and keeps the eBay cursor when an order fails", async () => {
    const oldCursor = "2026-12-01T00:00:00.000Z";
    const connection = ebayConnection({ ordersSyncSince: oldCursor });
    const fake = makeFake({
      inventory_items: [inventoryItem("PKM-1", 5)],
      marketplace_connections: [{ ...connection }],
      marketplace_sync_logs: [],
    });
    const fetchImpl: FetchLike = async () =>
      jsonResponse({
        orders: [ebayOrder("E-1", { quantity: 1 }), ebayOrder("")],
        total: 2,
      });

    const result = await syncEbayOrdersToDb(fake.client, {
      businessId: BIZ,
      connection,
      fetchImpl,
    });

    expect(result.ok).toBe(false);
    expect(result.partial).toBe(true);
    expect(result.failed).toBe(1);
    expect(result.imported).toBe(1);
    expect(result.error).toContain("1 eBay order(s) failed");
    const updated = fake.tables.marketplace_connections[0];
    expect((updated.settings as Record<string, unknown>).ordersSyncSince).toBe(
      oldCursor
    );
    expect(fake.tables.marketplace_sync_logs[0]).toMatchObject({
      status: "partial",
      items_failed: 1,
    });
  });
});

describe("shared order processing idempotency and failure handling", () => {
  it("treats a concurrent duplicate order insert as idempotent and deducts stock once", async () => {
    const fake = makeFake({
      inventory_items: [inventoryItem("PKM-1", 5)],
      marketplace_connections: [{ ...ebayConnection() }],
    });
    const realFrom = fake.client.from.bind(fake.client);
    let intercepted = false;
    (fake.client as unknown as { from: typeof fake.client.from }).from = ((table: string) => {
      const builder = realFrom(table);
      if (table !== "orders") return builder;
      const originalInsert = builder.insert.bind(builder);
      builder.insert = ((rows: Record<string, unknown>) => {
        if (!intercepted) {
          intercepted = true;
          // Simulate another worker inserting the same order between our
          // lookup and insert.
          fake.tables.orders.push({
            id: "order-raced",
            ...rows,
            connection_id: rows.connection_id,
          });
          return {
            select: () => ({
              single: async () => ({
                data: null,
                error: {
                  code: "23505",
                  message:
                    'duplicate key value violates unique constraint "idx_orders_connection_external_unique"',
                },
              }),
            }),
          };
        }
        return originalInsert(rows);
      }) as typeof builder.insert;
      return builder;
    }) as typeof fake.client.from;

    const order = normalizeShopifyOrder({ ...graphqlOrderNode("9001"), id: "gid://shopify/Order/9001" });
    // Use eBay's order shape through the shared processor; the connection row
    // matches the supplied marketplace.
    const result = await processMarketplaceOrder(fake.client, {
      businessId: BIZ,
      connectionId: EBAY_CONN,
      order: { ...order, marketplace: "ebay" },
    });

    expect(intercepted).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.created).toBe(false);
    expect(result.orderId).toBe("order-raced");
    expect(result.stockDeducted).toBe(1);
    expect(fake.tables.orders).toHaveLength(1);
    expect(fake.tables.inventory_items[0].quantity).toBe(4);
    expect(
      fake.tables.inventory_order_events.filter((e) => e.event_type === "sale")
    ).toHaveLength(1);
  });
});
