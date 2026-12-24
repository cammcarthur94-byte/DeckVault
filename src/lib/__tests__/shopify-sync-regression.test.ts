import { describe, expect, it } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";
import { encryptMarketplaceToken } from "@/lib/marketplaces/crypto";
import {
  createShopifyCardProduct,
  refreshShopifyAccessToken,
  updateShopifyCardProduct,
} from "@/lib/marketplaces/shopify-api";
import { syncShopifyListingQuantity } from "@/lib/marketplaces/shopify-workflows";
import {
  evaluateShopifyWebhookRegistrations,
  SHOPIFY_COMPLIANCE_WEBHOOK_TOPICS,
  SHOPIFY_PRIVACY_WEBHOOK_TOPICS,
  SHOPIFY_REQUIRED_WEBHOOK_TOPICS,
} from "@/lib/marketplaces/shopify";

type GraphqlCall = { query: string; variables: Record<string, unknown> };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeFetch(
  handler: (call: GraphqlCall, index: number) => Response | Promise<Response>
) {
  const calls: GraphqlCall[] = [];
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as GraphqlCall;
    calls.push(body);
    return handler(body, calls.length - 1);
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function inventoryState(quantity: number) {
  return jsonResponse({
    data: {
      inventoryItem: {
        id: "gid://shopify/InventoryItem/1",
        tracked: true,
        inventoryLevels: {
          nodes: [
            {
              id: "gid://shopify/InventoryLevel/1",
              location: { id: "gid://shopify/Location/1" },
              quantities: [{ name: "available", quantity }],
            },
          ],
        },
      },
    },
  });
}

function inventorySetSuccess() {
  return jsonResponse({
    data: {
      inventorySetQuantities: {
        inventoryAdjustmentGroup: {
          createdAt: "2026-12-23T00:00:00Z",
          reason: "correction",
        },
        userErrors: [],
      },
    },
  });
}

function makeSyncFake() {
  return createFakeSupabase({
    tables: {
      marketplace_connections: [
        {
          id: "conn-1",
          business_id: "biz-1",
          provider: "shopify",
          shop_domain: "test.myshopify.com",
          status: "connected",
          settings: {
            defaultLocationId: "gid://shopify/Location/1",
            shopDomain: "test.myshopify.com",
          },
        },
      ],
      marketplace_credentials: [
        {
          id: "cred-1",
          business_id: "biz-1",
          connection_id: "conn-1",
          provider: "shopify",
          encrypted_access_token: encryptMarketplaceToken("access-token"),
          encrypted_refresh_token: null,
          scopes: ["read_inventory", "write_inventory"],
          access_token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        },
      ],
      marketplace_listings: [
        {
          id: "listing-1",
          business_id: "biz-1",
          connection_id: "conn-1",
          sku: "DL-1",
          inventory_item_id: "inv-uuid-1",
          status: "active",
          quantity: 5,
          last_synced_at: "2026-12-22T00:00:00.000Z",
          external_listing_id: "gid://shopify/Product/1",
          external_product_id: "gid://shopify/Product/1",
          external_variant_id: "gid://shopify/ProductVariant/1",
          metadata: {
            shopifyInventoryItemId: "gid://shopify/InventoryItem/1",
            shopifyLocationId: "gid://shopify/Location/1",
          },
        },
      ],
      inventory_conflicts: [],
    },
  });
}

describe("Shopify listing quantity sync regression", () => {
  it("pushes a new quantity with compare-and-swap and updates the listing", async () => {
    const fake = makeSyncFake();
    let remoteQuantity = 5;
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.query.includes("InventoryItemState")) return inventoryState(remoteQuantity);
      remoteQuantity = 3;
      return inventorySetSuccess();
    });

    const res = await syncShopifyListingQuantity(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-1",
      listingId: "listing-1",
      availableQuantity: 3,
      fetchImpl,
    });

    expect(res.ok).toBe(true);
    const listing = fake.tables.marketplace_listings[0];
    expect(listing.quantity).toBe(3);
    expect(listing.last_error).toBeNull();
    expect(listing.last_synced_at).not.toBe("2026-12-22T00:00:00.000Z");
    const setCall = calls.find((c) => c.query.includes("SetCardInventory"));
    expect(setCall).toBeTruthy();
    const quantities = (
      setCall!.variables.input as { quantities: Array<Record<string, unknown>> }
    ).quantities;
    expect(quantities[0].changeFromQuantity).toBe(5);
    expect(quantities[0].quantity).toBe(3);
    expect(quantities[0]).not.toHaveProperty("compareQuantity");
    expect(setCall!.query).toContain("@idempotent");
    expect(fake.tables.inventory_conflicts).toHaveLength(0);
  });

  it("does not send an inventory mutation when Shopify already matches", async () => {
    const fake = makeSyncFake();
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.query.includes("InventoryItemState")) return inventoryState(3);
      return inventorySetSuccess();
    });

    const res = await syncShopifyListingQuantity(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-1",
      listingId: "listing-1",
      availableQuantity: 3,
      fetchImpl,
    });

    expect(res.ok).toBe(true);
    expect(calls.filter((c) => c.query.includes("SetCardInventory"))).toHaveLength(0);
    expect(fake.tables.marketplace_listings[0].quantity).toBe(3);
  });

  it("records a conflict and keeps local quantity when Shopify changed externally", async () => {
    const fake = makeSyncFake();
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.query.includes("InventoryItemState")) return inventoryState(2);
      return inventorySetSuccess();
    });

    const res = await syncShopifyListingQuantity(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-1",
      listingId: "listing-1",
      availableQuantity: 3,
      fetchImpl,
    });

    expect(res.ok).toBe(false);
    expect(res.retryable).toBe(false);
    expect(res.error).toContain("did not overwrite");
    expect(calls.filter((c) => c.query.includes("SetCardInventory"))).toHaveLength(0);
    expect(fake.tables.marketplace_listings[0].quantity).toBe(5);
    expect(fake.tables.inventory_conflicts).toHaveLength(1);
    expect(fake.tables.inventory_conflicts[0].conflict_type).toBe("quantity_mismatch");
    expect(fake.tables.inventory_conflicts[0].status).toBe("open");
    const details = fake.tables.inventory_conflicts[0].details as Record<string, unknown>;
    expect(details.sku).toBe("DL-1");
    expect(details.targetQuantity).toBe(3);
    expect(details.expectedQuantity).toBe(2);
    expect(details.observedQuantity).toBe(2);
    expect(details.baselineQuantity).toBe(5);
    expect(typeof details.error).toBe("string");
  });

  it("records a conflict when Shopify reports a stale compare-and-swap", async () => {
    const fake = makeSyncFake();
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.query.includes("InventoryItemState")) {
        const stateCalls = calls.filter((c) => c.query.includes("InventoryItemState")).length;
        return inventoryState(stateCalls === 1 ? 5 : 2);
      }
      return jsonResponse({
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: null,
            userErrors: [
              { message: "stale", code: "CHANGE_FROM_QUANTITY_STALE" },
            ],
          },
        },
      });
    });

    const res = await syncShopifyListingQuantity(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-1",
      listingId: "listing-1",
      availableQuantity: 3,
      fetchImpl,
    });

    expect(res.ok).toBe(false);
    expect(res.retryable).toBe(false);
    expect(calls.filter((c) => c.query.includes("SetCardInventory"))).toHaveLength(1);
    expect(fake.tables.inventory_conflicts).toHaveLength(1);
    expect(fake.tables.inventory_conflicts[0].conflict_type).toBe("quantity_mismatch");
    const details = fake.tables.inventory_conflicts[0].details as Record<string, unknown>;
    expect(details.observedQuantity).toBe(2);
  });
});

describe("Shopify listing creation regression", () => {
  it("creates a product and sets its inventory through the 2026-10 mutation", async () => {
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.query.includes("CreateCardProduct")) {
        return jsonResponse({
          data: {
            productCreate: {
              product: {
                id: "gid://shopify/Product/10",
                title: "Pikachu ex",
                handle: "pikachu-ex",
                status: "ACTIVE",
                variants: {
                  nodes: [
                    {
                      id: "gid://shopify/ProductVariant/10",
                      sku: null,
                      price: "0.00",
                      inventoryItem: { id: "gid://shopify/InventoryItem/10" },
                    },
                  ],
                },
              },
              userErrors: [],
            },
          },
        });
      }
      if (call.query.includes("UpdateCardVariants")) {
        return jsonResponse({
          data: {
            productVariantsBulkUpdate: {
              productVariants: [
                {
                  id: "gid://shopify/ProductVariant/10",
                  sku: "DL-PKM-1",
                  price: "9.99",
                  inventoryItem: { id: "gid://shopify/InventoryItem/10" },
                },
              ],
              userErrors: [],
            },
          },
        });
      }
      if (call.query.includes("InventoryItemState")) return inventoryState(0);
      return inventorySetSuccess();
    });

    const res = await createShopifyCardProduct(
      "test.myshopify.com",
      "token",
      {
        title: "Pikachu ex",
        descriptionHtml: "<p>Card</p>",
        productType: "Pokémon TCG Singles",
        vendor: "DeckLedger",
        tags: ["Pokemon"],
        status: "ACTIVE",
        sku: "DL-PKM-1",
        price: "9.99",
        availableQuantity: 3,
        locationId: "gid://shopify/Location/1",
      },
      fetchImpl
    );

    expect(res.ok).toBe(true);
    expect(res.data?.productId).toBe("gid://shopify/Product/10");
    expect(res.data?.inventoryItemId).toBe("gid://shopify/InventoryItem/10");
    const setCall = calls.find((c) => c.query.includes("SetCardInventory"));
    expect(setCall).toBeTruthy();
    const quantities = (
      setCall!.variables.input as { quantities: Array<Record<string, unknown>> }
    ).quantities;
    expect(quantities[0]).toEqual({
      inventoryItemId: "gid://shopify/InventoryItem/10",
      locationId: "gid://shopify/Location/1",
      quantity: 3,
      changeFromQuantity: 0,
    });
    expect(calls.some((c) => c.query.includes("ignoreCompareQuantity"))).toBe(false);
    expect(calls.some((c) => c.query.includes("compareQuantity"))).toBe(false);
  });

  it("returns an error when inventory sync fails after creating a product", async () => {
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.query.includes("CreateCardProduct")) {
        return jsonResponse({
          data: {
            productCreate: {
              product: {
                id: "gid://shopify/Product/11",
                title: "Pikachu ex",
                handle: "pikachu-ex",
                status: "ACTIVE",
                variants: {
                  nodes: [
                    {
                      id: "gid://shopify/ProductVariant/11",
                      sku: null,
                      price: "0.00",
                      inventoryItem: { id: "gid://shopify/InventoryItem/11" },
                    },
                  ],
                },
              },
              userErrors: [],
            },
          },
        });
      }
      if (call.query.includes("UpdateCardVariants")) {
        return jsonResponse({
          data: {
            productVariantsBulkUpdate: {
              productVariants: [
                {
                  id: "gid://shopify/ProductVariant/11",
                  sku: "DL-PKM-11",
                  price: "9.99",
                  inventoryItem: { id: "gid://shopify/InventoryItem/11" },
                },
              ],
              userErrors: [],
            },
          },
        });
      }
      if (call.query.includes("InventoryItemState")) return inventoryState(0);
      return jsonResponse({
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: null,
            userErrors: [{ message: "Inventory mutation rejected." }],
          },
        },
      });
    });

    const res = await createShopifyCardProduct(
      "test.myshopify.com",
      "token",
      {
        title: "Pikachu ex",
        descriptionHtml: "<p>Card</p>",
        productType: "Pokémon TCG Singles",
        vendor: "DeckLedger",
        tags: ["Pokemon"],
        status: "ACTIVE",
        sku: "DL-PKM-11",
        price: "9.99",
        availableQuantity: 3,
        locationId: "gid://shopify/Location/1",
      },
      fetchImpl
    );

    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe("SHOPIFY_INVENTORY_SET_ERROR");
    expect(res.error?.message).toContain("inventory could not be set");
    expect(res.error?.message).toContain("Inventory mutation rejected.");
    expect(calls.some((c) => c.query.includes("CreateCardProduct"))).toBe(true);
  });
});

describe("Shopify listing update regression", () => {
  const updateInput = {
    productId: "gid://shopify/Product/10",
    variantId: "gid://shopify/ProductVariant/10",
    inventoryItemId: "gid://shopify/InventoryItem/10",
    locationId: "gid://shopify/Location/1",
    title: "Pikachu ex",
    descriptionHtml: "<p>Card</p>",
    productType: "Pokémon TCG Singles",
    vendor: "DeckLedger",
    tags: ["Pokemon"],
    status: "ACTIVE" as const,
    sku: "DL-PKM-10",
    price: "9.99",
    availableQuantity: 3,
  };

  function updateFetch(setResponse: () => Response) {
    let currentQuantity = 0;
    return makeFetch((call) => {
      if (call.query.includes("GetProductWithVariant")) {
        return jsonResponse({
          data: {
            product: {
              id: "gid://shopify/Product/10",
              handle: "pikachu-ex",
              status: "ACTIVE",
              media: { nodes: [{ id: "gid://shopify/MediaImage/1" }] },
              variants: {
                nodes: [
                  {
                    id: "gid://shopify/ProductVariant/10",
                    sku: "DL-PKM-10",
                    price: "9.99",
                    inventoryItem: { id: "gid://shopify/InventoryItem/10", tracked: true },
                  },
                ],
              },
            },
          },
        });
      }
      if (call.query.includes("UpdateCardProductWithMedia")) {
        return jsonResponse({
          data: {
            productUpdate: {
              product: {
                id: "gid://shopify/Product/10",
                title: "Pikachu ex",
                handle: "pikachu-ex",
                status: "ACTIVE",
              },
              userErrors: [],
            },
          },
        });
      }
      if (call.query.includes("UpdateCardVariants")) {
        return jsonResponse({
          data: {
            productVariantsBulkUpdate: {
              productVariants: [
                { id: "gid://shopify/ProductVariant/10", sku: "DL-PKM-10", price: "9.99" },
              ],
              userErrors: [],
            },
          },
        });
      }
      if (call.query.includes("InventoryItemState")) return inventoryState(currentQuantity);
      const response = setResponse();
      if (call.query.includes("SetCardInventory") && response.status === 200) {
        const input = call.variables.input as
          | { quantities?: Array<{ quantity?: number }> }
          | undefined;
        const next = input?.quantities?.[0]?.quantity;
        if (typeof next === "number") currentQuantity = next;
      }
      return response;
    });
  }

  it("returns an error when inventory sync fails after updating a product", async () => {
    const { fetchImpl, calls } = updateFetch(() =>
      jsonResponse({
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: null,
            userErrors: [{ message: "Inventory mutation rejected." }],
          },
        },
      })
    );

    const res = await updateShopifyCardProduct(
      "test.myshopify.com",
      "token",
      updateInput,
      fetchImpl
    );

    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe("SHOPIFY_INVENTORY_SET_ERROR");
    expect(res.error?.message).toContain("inventory could not be set");
    expect(res.error?.message).toContain("Inventory mutation rejected.");
    expect(calls.some((c) => c.query.includes("UpdateCardProductWithMedia"))).toBe(true);
  });

  it("returns product data when the inventory update succeeds", async () => {
    const { fetchImpl } = updateFetch(() => inventorySetSuccess());

    const res = await updateShopifyCardProduct(
      "test.myshopify.com",
      "token",
      updateInput,
      fetchImpl
    );

    expect(res.ok).toBe(true);
    expect(res.data?.productId).toBe("gid://shopify/Product/10");
    expect(res.data?.inventoryItemId).toBe("gid://shopify/InventoryItem/10");
  });
});

describe("Shopify OAuth token refresh regression", () => {
  it("exchanges a refresh token for a new access token", async () => {
    process.env.SHOPIFY_CLIENT_ID = "test-client-id";
    process.env.SHOPIFY_CLIENT_SECRET = "test-client-secret";
    let body: Record<string, unknown> = {};
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return jsonResponse({
        access_token: "fresh-access-token",
        scope: "read_orders,read_inventory,write_inventory",
        expires_in: 3600,
        refresh_token: "fresh-refresh-token",
        refresh_token_expires_in: 86400,
      });
    }) as unknown as typeof fetch;

    const res = await refreshShopifyAccessToken(
      "test.myshopify.com",
      "old-refresh-token",
      fetchImpl
    );

    expect(res.ok).toBe(true);
    expect(res.data?.access_token).toBe("fresh-access-token");
    expect(res.data?.refresh_token).toBe("fresh-refresh-token");
    expect(res.data?.expires_in).toBe(3600);
    expect(body.grant_type).toBe("refresh_token");
    expect(body.refresh_token).toBe("old-refresh-token");
    expect(body.client_id).toBe("test-client-id");
  });

  it("returns a safe error when Shopify rejects the refresh token", async () => {
    process.env.SHOPIFY_CLIENT_ID = "test-client-id";
    process.env.SHOPIFY_CLIENT_SECRET = "test-client-secret";
    const fetchImpl = (async () =>
      jsonResponse({ error: "invalid_grant" }, 400)) as unknown as typeof fetch;

    const res = await refreshShopifyAccessToken(
      "test.myshopify.com",
      "revoked-token",
      fetchImpl
    );

    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe("SHOPIFY_TOKEN_REFRESH_FAILED");
    expect(res.error?.retryable).toBe(false);
  });
});

describe("Shopify privacy webhook registration checks", () => {
  const callback = "https://deckvault-seven.vercel.app/api/marketplaces/shopify/webhooks";

  it("keeps privacy topics app-config managed instead of Admin API subscriptions", () => {
    const rest = SHOPIFY_REQUIRED_WEBHOOK_TOPICS.map((topic) => topic.restTopic);
    expect(rest).not.toContain("customers/data_request");
    expect(rest).not.toContain("customers/redact");
    expect(rest).not.toContain("shop/redact");
    expect(SHOPIFY_COMPLIANCE_WEBHOOK_TOPICS.map((topic) => topic.restTopic)).toEqual([
      "customers/data_request",
      "customers/redact",
      "shop/redact",
    ]);
    expect(SHOPIFY_PRIVACY_WEBHOOK_TOPICS.size).toBe(3);

    const subscriptions = SHOPIFY_REQUIRED_WEBHOOK_TOPICS.map((topic) => ({
      id: `gid://shopify/WebhookSubscription/${topic.graphqlTopic}`,
      topic: topic.graphqlTopic,
      callbackUrl: callback,
    }));
    const status = evaluateShopifyWebhookRegistrations(subscriptions, callback);
    expect(status.healthy).toBe(true);
    expect(status.requiredTopics).toEqual(rest);

    const missing = evaluateShopifyWebhookRegistrations(
      subscriptions.filter((s) => s.topic !== "ORDERS_UPDATED"),
      callback
    );
    expect(missing.healthy).toBe(false);
    expect(missing.missingTopics).toContain("orders/updated");

    const wrongCallback = subscriptions.map((s) => ({
      ...s,
      callbackUrl: "https://example.com/wrong",
    }));
    const mismatched = evaluateShopifyWebhookRegistrations(wrongCallback, callback);
    expect(mismatched.healthy).toBe(false);
    expect(mismatched.mismatchedTopics.map((t) => t.topic)).toContain("orders/create");
  });
});
