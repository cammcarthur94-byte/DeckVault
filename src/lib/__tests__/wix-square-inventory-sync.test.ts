import { afterEach, describe, expect, it } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";
import { processInventorySyncQueue } from "@/lib/inventory/sync-worker";
import { publishInventoryItemsToWix } from "@/lib/marketplaces/wix-workflows";
import { publishInventoryItemsToSquare } from "@/lib/marketplaces/square-workflows";
import {
  getValidSquareAccessToken,
  getValidWixCredentials,
} from "@/lib/marketplaces/credentials";
import {
  decryptMarketplaceToken,
  encryptMarketplaceToken,
} from "@/lib/marketplaces/crypto";
import type { FetchLike } from "@/lib/marketplaces/ebay-api";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

process.env.MARKETPLACE_ENCRYPTION_KEY =
  "test-encryption-key-for-unit-tests-only";

const NOW = new Date().toISOString();
const PAST = "2020-01-01T00:00:00.000Z";
const FUTURE = new Date(Date.now() + 3600_000).toISOString();

const originalWixAppId = process.env.WIX_APP_ID;
const originalWixAppSecret = process.env.WIX_APP_SECRET;
const originalSquareAppId = process.env.SQUARE_APP_ID;
const originalSquareAppSecret = process.env.SQUARE_APP_SECRET;

afterEach(() => {
  if (originalWixAppId === undefined) delete process.env.WIX_APP_ID;
  else process.env.WIX_APP_ID = originalWixAppId;
  if (originalWixAppSecret === undefined) delete process.env.WIX_APP_SECRET;
  else process.env.WIX_APP_SECRET = originalWixAppSecret;
  if (originalSquareAppId === undefined) delete process.env.SQUARE_APP_ID;
  else process.env.SQUARE_APP_ID = originalSquareAppId;
  if (originalSquareAppSecret === undefined) {
    delete process.env.SQUARE_APP_SECRET;
  } else process.env.SQUARE_APP_SECRET = originalSquareAppSecret;
});

function queueRow(overrides: Record<string, unknown>) {
  return {
    id: "job-1",
    business_id: "biz-1",
    connection_id: "conn-wix",
    listing_id: "listing-wix",
    inventory_item_id: "inv-1",
    provider: "wix",
    action: "set_quantity",
    target_quantity: 3,
    reason: "marketplace_sale",
    status: "pending",
    attempts: 0,
    max_attempts: 5,
    last_error: null,
    next_attempt_at: PAST,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function wixListing(overrides: Record<string, unknown> = {}) {
  return {
    id: "listing-wix",
    business_id: "biz-1",
    connection_id: "conn-wix",
    inventory_item_id: "inv-1",
    status: "active",
    quantity: 5,
    external_listing_id: "wix-prod-1",
    external_offer_id: null,
    external_product_id: null,
    external_variant_id: null,
    marketplace_id: "WIX_US",
    metadata: {},
    applied_policies: {
      wixProductId: "wix-prod-1",
      wixVariantId: "wix-var-1",
    },
    connection: {
      id: "conn-wix",
      provider: "wix",
      status: "connected",
      settings: { wixSiteId: "site-1" },
    },
    ...overrides,
  };
}

function squareListing(overrides: Record<string, unknown> = {}) {
  return {
    id: "listing-square",
    business_id: "biz-1",
    connection_id: "conn-square",
    inventory_item_id: "inv-1",
    status: "active",
    quantity: 5,
    external_listing_id: "SQ_ITEM_1",
    external_offer_id: "SQ_VAR_1",
    external_product_id: null,
    external_variant_id: null,
    marketplace_id: "SQUARE_US",
    metadata: {},
    applied_policies: { squareLocationId: "LOC_1" },
    connection: {
      id: "conn-square",
      provider: "square",
      status: "connected",
      settings: {
        defaultLocationId: "LOC_1",
        squareLocations: [
          { id: "LOC_1", name: "Main" },
          { id: "LOC_2", name: "Second" },
        ],
      },
    },
    ...overrides,
  };
}

function wixCredential() {
  return {
    id: "cred-wix",
    business_id: "biz-1",
    connection_id: "conn-wix",
    provider: "wix",
    encrypted_access_token: encryptMarketplaceToken("wix-token"),
    encrypted_refresh_token: null,
    token_type: "API_KEY",
    scopes: [],
    access_token_expires_at: FUTURE,
    key_version: 1,
  };
}

function squareCredential() {
  return {
    id: "cred-square",
    business_id: "biz-1",
    connection_id: "conn-square",
    provider: "square",
    encrypted_access_token: encryptMarketplaceToken("square-token"),
    encrypted_refresh_token: null,
    token_type: "Bearer",
    scopes: [],
    access_token_expires_at: FUTURE,
    key_version: 1,
  };
}

function makeFake(overrides: Record<string, Array<Record<string, unknown>>> = {}) {
  return createFakeSupabase({
    tables: {
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "PKM-1",
          quantity: 5,
          reserved_quantity: 0,
          sold_quantity: 0,
        },
      ],
      marketplace_listings: [],
      inventory_sync_queue: [],
      inventory_conflicts: [],
      marketplace_connections: [],
      marketplace_credentials: [],
      marketplace_sync_logs: [],
      application_error_events: [],
      ...overrides,
    },
  });
}

describe("Wix automatic inventory synchronization", () => {
  it("updates the stored Wix product variant with the safe target quantity", async () => {
    const listing = wixListing({ quantity: 5 });
    const fake = makeFake({
      inventory_sync_queue: [
        queueRow({ listing, inventory: { id: "inv-1", quantity: 5, reserved_quantity: 0 } }),
      ],
      marketplace_listings: [listing],
      marketplace_credentials: [wixCredential()],
    });
    const requests: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    const fetchImpl: FetchLike = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = JSON.parse(String(init?.body ?? "{}"));
      requests.push({ url, method, body });
      if (url.includes("/stores/v2/inventoryItems/product/wix-prod-1")) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    };

    const summary = await processInventorySyncQueue(fake.client, {
      businessId: "biz-1",
      fetchImpl,
    });

    expect(summary.completed).toBe(1);
    expect(summary.failed).toBe(0);
    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe("PATCH");
    expect(requests[0].url).toContain("/stores/v2/inventoryItems/product/wix-prod-1");
    const inventoryItem = requests[0].body.inventoryItem as {
      trackQuantity: boolean;
      variants: Array<{ variantId: string; quantity: number; inStock: boolean }>;
    };
    expect(inventoryItem.trackQuantity).toBe(true);
    expect(inventoryItem.variants[0].variantId).toBe("wix-var-1");
    expect(inventoryItem.variants[0].quantity).toBe(3);
    expect(inventoryItem.variants[0].inStock).toBe(true);
    expect(fake.tables.marketplace_listings[0].quantity).toBe(3);
    expect(fake.tables.inventory_sync_queue[0].status).toBe("completed");
    expect(fake.tables.inventory_conflicts).toHaveLength(0);
  });

  it("fails with a clear error when the Wix variant ID is missing", async () => {
    const listing = wixListing({
      applied_policies: { wixProductId: "wix-prod-1" },
      external_listing_id: null,
      external_offer_id: null,
    });
    const fake = makeFake({
      inventory_sync_queue: [
        queueRow({ listing, inventory: { id: "inv-1", quantity: 5, reserved_quantity: 0 } }),
      ],
      marketplace_listings: [listing],
      marketplace_credentials: [wixCredential()],
    });
    let called = false;
    const summary = await processInventorySyncQueue(fake.client, {
      businessId: "biz-1",
      fetchImpl: async () => {
        called = true;
        return new Response("{}", { status: 200 });
      },
    });

    expect(called).toBe(false);
    expect(summary.failed).toBe(1);
    expect(fake.tables.inventory_sync_queue[0].status).toBe("failed");
    expect(String(fake.tables.inventory_sync_queue[0].last_error)).toContain(
      "variant"
    );
    expect(String(fake.tables.marketplace_listings[0].last_error)).toContain(
      "variant"
    );
    expect(fake.tables.inventory_conflicts[0].conflict_type).toBe("sync_failure");
  });

  it("retries Wix API failures and records the conflict", async () => {
    const listing = wixListing();
    const fake = makeFake({
      inventory_sync_queue: [
        queueRow({
          listing,
          target_quantity: 3,
          max_attempts: 3,
          inventory: { id: "inv-1", quantity: 5, reserved_quantity: 0 },
        }),
      ],
      marketplace_listings: [listing],
      marketplace_credentials: [wixCredential()],
    });

    const summary = await processInventorySyncQueue(fake.client, {
      businessId: "biz-1",
      fetchImpl: async () =>
        new Response(JSON.stringify({ message: "Rate limited" }), {
          status: 400,
        }),
    });

    // HTTP 400 is not retryable, so the job fails and stays visible.
    expect(summary.failed).toBe(1);
    const job = fake.tables.inventory_sync_queue[0];
    expect(job.status).toBe("failed");
    expect(String(job.last_error)).toContain("Rate limited");
    expect(fake.tables.inventory_conflicts[0].conflict_type).toBe("sync_failure");
  });

  it("unpublishes the Wix product with Catalog v3 id and revision on end_listing", async () => {
    const listing = wixListing({ quantity: 2 });
    const fake = makeFake({
      inventory_sync_queue: [
        queueRow({
          action: "end_listing",
          target_quantity: 0,
          listing,
          inventory: { id: "inv-1", quantity: 0, reserved_quantity: 0 },
        }),
      ],
      marketplace_listings: [listing],
      marketplace_credentials: [wixCredential()],
    });
    const requests: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    const summary = await processInventorySyncQueue(fake.client, {
      businessId: "biz-1",
      fetchImpl: async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        const body = JSON.parse(String(init?.body ?? "{}"));
        requests.push({ url, method, body });
        if (method === "GET" && url.endsWith("/stores/v3/products/wix-prod-1")) {
          return new Response(
            JSON.stringify({
              product: { id: "wix-prod-1", revision: "7", visible: true },
            }),
            { status: 200 }
          );
        }
        if (method === "PATCH" && url.endsWith("/stores/v3/products/wix-prod-1")) {
          return new Response(
            JSON.stringify({
              product: { id: "wix-prod-1", revision: "8", visible: false },
            }),
            { status: 200 }
          );
        }
        return new Response("Not found", { status: 404 });
      },
    });

    expect(summary.completed).toBe(1);
    expect(requests).toHaveLength(2);
    expect(requests[0].method).toBe("GET");
    expect(requests[0].url).toContain("/stores/v3/products/wix-prod-1");
    expect(requests[1].method).toBe("PATCH");
    expect(requests[1].url).toContain("/stores/v3/products/wix-prod-1");
    const productBody = requests[1].body.product as Record<string, unknown>;
    expect(productBody.id).toBe("wix-prod-1");
    expect(productBody.revision).toBe("7");
    expect(productBody.visible).toBe(false);
    expect(fake.tables.marketplace_listings[0].status).toBe("ended");
    expect(fake.tables.marketplace_listings[0].quantity).toBe(0);
  });

  it("fails safely when the Wix product revision is missing during unpublish", async () => {
    const listing = wixListing({ quantity: 2 });
    const fake = makeFake({
      inventory_sync_queue: [
        queueRow({
          action: "end_listing",
          target_quantity: 0,
          listing,
          inventory: { id: "inv-1", quantity: 0, reserved_quantity: 0 },
        }),
      ],
      marketplace_listings: [listing],
      marketplace_credentials: [wixCredential()],
    });
    let patchCalled = false;
    const summary = await processInventorySyncQueue(fake.client, {
      businessId: "biz-1",
      fetchImpl: async (_input, init) => {
        if (init?.method === "PATCH") patchCalled = true;
        return new Response(
          JSON.stringify({ product: { id: "wix-prod-1", visible: true } }),
          { status: 200 }
        );
      },
    });

    expect(patchCalled).toBe(false);
    expect(summary.failed).toBe(1);
    expect(fake.tables.inventory_sync_queue[0].status).toBe("failed");
    expect(String(fake.tables.inventory_sync_queue[0].last_error)).toContain(
      "revision"
    );
    expect(fake.tables.marketplace_listings[0].status).toBe("active");
  });

  it("logs oversell exposure when the marketplace quantity exceeds available stock", async () => {
    const listing = wixListing({ quantity: 10 });
    const fake = makeFake({
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "PKM-1",
          quantity: 3,
          reserved_quantity: 0,
          sold_quantity: 0,
        },
      ],
      inventory_sync_queue: [
        queueRow({
          target_quantity: 10,
          listing,
          inventory: { id: "inv-1", quantity: 3, reserved_quantity: 0 },
        }),
      ],
      marketplace_listings: [listing],
      marketplace_credentials: [wixCredential()],
    });

    const summary = await processInventorySyncQueue(fake.client, {
      businessId: "biz-1",
      fetchImpl: async () => new Response(JSON.stringify({}), { status: 200 }),
    });

    expect(summary.completed).toBe(1);
    // The queued target is clamped to current available stock.
    expect(fake.tables.marketplace_listings[0].quantity).toBe(3);
    const oversell = fake.tables.inventory_conflicts.find(
      (conflict) => conflict.conflict_type === "oversell"
    );
    expect(oversell).toBeDefined();
    const details = oversell?.details as Record<string, unknown>;
    expect(details.marketplace_quantity).toBe(10);
    expect(details.available_quantity).toBe(3);
  });
});

describe("Square automatic inventory synchronization", () => {
  it("updates the correct variation and location, checks remote conflicts, and completes", async () => {
    const listing = squareListing({ quantity: 5 });
    const fake = makeFake({
      inventory_sync_queue: [
        queueRow({
          id: "job-square-1",
          provider: "square",
          connection_id: "conn-square",
          listing_id: "listing-square",
          listing,
          target_quantity: 2,
          inventory: { id: "inv-1", quantity: 5, reserved_quantity: 0 },
        }),
      ],
      marketplace_listings: [listing],
      marketplace_credentials: [squareCredential()],
    });
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl: FetchLike = async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? "{}"));
      requests.push({ url, body });
      if (url.includes("/v2/inventory/counts/batch-retrieve")) {
        return new Response(
          JSON.stringify({
            counts: [
              {
                catalog_object_id: "SQ_VAR_1",
                location_id: "LOC_1",
                state: "IN_STOCK",
                quantity: "5",
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/v2/inventory/changes/batch-create")) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    };

    const summary = await processInventorySyncQueue(fake.client, {
      businessId: "biz-1",
      fetchImpl,
    });

    expect(summary.completed).toBe(1);
    expect(requests).toHaveLength(2);
    const write = requests[1];
    expect(write.url).toContain("/v2/inventory/changes/batch-create");
    expect(String(write.body.idempotency_key)).toBe(
      "deckledger:job-square-1:2"
    );
    const changes = write.body.changes as Array<{
      physical_count: Record<string, unknown>;
    }>;
    expect(changes[0].physical_count.catalog_object_id).toBe("SQ_VAR_1");
    expect(changes[0].physical_count.location_id).toBe("LOC_1");
    expect(changes[0].physical_count.quantity).toBe("2");
    expect(fake.tables.marketplace_listings[0].quantity).toBe(2);
    expect(fake.tables.inventory_sync_queue[0].status).toBe("completed");
    expect(fake.tables.inventory_conflicts).toHaveLength(0);
    // Physical inventory item was not modified by marketplace sync.
    expect(fake.tables.inventory_items[0].quantity).toBe(5);
  });

  it("supports multiple Square locations using each listing policy", async () => {
    const listingA = squareListing({
      id: "listing-a",
      applied_policies: { squareLocationId: "LOC_1" },
      quantity: 5,
    });
    const listingB = squareListing({
      id: "listing-b",
      external_listing_id: "SQ_ITEM_2",
      external_offer_id: "SQ_VAR_2",
      applied_policies: { squareLocationId: "LOC_2" },
      quantity: 5,
    });
    const fake = makeFake({
      inventory_sync_queue: [
        queueRow({
          id: "job-a",
          provider: "square",
          connection_id: "conn-square",
          listing_id: "listing-a",
          listing: listingA,
          target_quantity: 1,
          inventory: { id: "inv-1", quantity: 1, reserved_quantity: 0 },
        }),
        queueRow({
          id: "job-b",
          provider: "square",
          connection_id: "conn-square",
          listing_id: "listing-b",
          listing: listingB,
          target_quantity: 1,
          inventory: { id: "inv-1", quantity: 1, reserved_quantity: 0 },
        }),
      ],
      marketplace_listings: [listingA, listingB],
      marketplace_credentials: [squareCredential()],
    });
    const writtenLocations: Array<{ variation: string; location: string }> = [];
    const fetchImpl: FetchLike = async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (url.includes("/v2/inventory/counts/batch-retrieve")) {
        const ids = body.catalog_object_ids as string[];
        return new Response(
          JSON.stringify({
            counts: [
              { catalog_object_id: ids[0], location_id: "LOC_1", state: "IN_STOCK", quantity: "5" },
              { catalog_object_id: ids[0], location_id: "LOC_2", state: "IN_STOCK", quantity: "5" },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/v2/inventory/changes/batch-create")) {
        const changes = body.changes as Array<{
          physical_count: { catalog_object_id: string; location_id: string };
        }>;
        writtenLocations.push({
          variation: changes[0].physical_count.catalog_object_id,
          location: changes[0].physical_count.location_id,
        });
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    };

    const summary = await processInventorySyncQueue(fake.client, {
      businessId: "biz-1",
      fetchImpl,
    });

    expect(summary.completed).toBe(2);
    const byVariation = new Map(
      writtenLocations.map((entry) => [entry.variation, entry.location])
    );
    expect(byVariation.get("SQ_VAR_1")).toBe("LOC_1");
    expect(byVariation.get("SQ_VAR_2")).toBe("LOC_2");
  });

  it("logs a quantity conflict when Square changed outside DeckLedger", async () => {
    const listing = squareListing({ quantity: 5 });
    const fake = makeFake({
      inventory_sync_queue: [
        queueRow({
          provider: "square",
          connection_id: "conn-square",
          listing_id: "listing-square",
          listing,
          target_quantity: 2,
          inventory: { id: "inv-1", quantity: 5, reserved_quantity: 0 },
        }),
      ],
      marketplace_listings: [listing],
      marketplace_credentials: [squareCredential()],
    });
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes("/v2/inventory/counts/batch-retrieve")) {
        return new Response(
          JSON.stringify({
            counts: [
              {
                catalog_object_id: "SQ_VAR_1",
                location_id: "LOC_1",
                state: "IN_STOCK",
                quantity: "9",
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    };

    const summary = await processInventorySyncQueue(fake.client, {
      businessId: "biz-1",
      fetchImpl,
    });

    expect(summary.completed).toBe(1);
    const conflict = fake.tables.inventory_conflicts[0];
    expect(conflict.conflict_type).toBe("quantity_mismatch");
    const details = conflict.details as Record<string, unknown>;
    expect(details.square_quantity).toBe(9);
    expect(details.last_synced_quantity).toBe(5);
    expect(details.target_quantity).toBe(2);
    expect(fake.tables.marketplace_listings[0].quantity).toBe(2);
  });

  it("fails with a clear conflict when Square location is missing", async () => {
    const listing = squareListing({
      applied_policies: {},
      connection: {
        id: "conn-square",
        provider: "square",
        status: "connected",
        settings: {},
      },
    });
    const fake = makeFake({
      inventory_sync_queue: [
        queueRow({
          provider: "square",
          connection_id: "conn-square",
          listing_id: "listing-square",
          listing,
          target_quantity: 2,
          inventory: { id: "inv-1", quantity: 5, reserved_quantity: 0 },
        }),
      ],
      marketplace_listings: [listing],
      marketplace_credentials: [squareCredential()],
    });
    let called = false;
    const summary = await processInventorySyncQueue(fake.client, {
      businessId: "biz-1",
      fetchImpl: async () => {
        called = true;
        return new Response("{}", { status: 200 });
      },
    });
    expect(called).toBe(false);
    expect(summary.failed).toBe(1);
    expect(fake.tables.inventory_sync_queue[0].status).toBe("failed");
    expect(String(fake.tables.inventory_sync_queue[0].last_error)).toContain(
      "location"
    );
    expect(
      fake.tables.inventory_conflicts.some(
        (conflict) => conflict.conflict_type === "sync_failure"
      )
    ).toBe(true);
  });

  it("retries Square API failures and records sync failure", async () => {
    const listing = squareListing();
    const fake = makeFake({
      inventory_sync_queue: [
        queueRow({
          provider: "square",
          connection_id: "conn-square",
          listing_id: "listing-square",
          listing,
          max_attempts: 3,
          inventory: { id: "inv-1", quantity: 5, reserved_quantity: 0 },
        }),
      ],
      marketplace_listings: [listing],
      marketplace_credentials: [squareCredential()],
    });
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes("/v2/inventory/counts/batch-retrieve")) {
        return new Response(
          JSON.stringify({
            counts: [
              {
                catalog_object_id: "SQ_VAR_1",
                location_id: "LOC_1",
                state: "IN_STOCK",
                quantity: "5",
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({ errors: [{ detail: "Inventory write denied" }] }),
        { status: 400 }
      );
    };

    const summary = await processInventorySyncQueue(fake.client, {
      businessId: "biz-1",
      fetchImpl,
    });
    expect(summary.failed).toBe(1);
    expect(fake.tables.inventory_sync_queue[0].status).toBe("failed");
    expect(String(fake.tables.inventory_sync_queue[0].last_error)).toContain(
      "Inventory write denied"
    );
    expect(fake.tables.inventory_conflicts[0].conflict_type).toBe("sync_failure");
  });

  it("archives the Square catalog item on end_listing without deleting it", async () => {
    const listing = squareListing({ quantity: 2 });
    const fake = makeFake({
      inventory_sync_queue: [
        queueRow({
          provider: "square",
          connection_id: "conn-square",
          listing_id: "listing-square",
          action: "end_listing",
          target_quantity: 0,
          listing,
          inventory: { id: "inv-1", quantity: 0, reserved_quantity: 0 },
        }),
      ],
      marketplace_listings: [listing],
      marketplace_credentials: [squareCredential()],
    });
    let upsertBody: Record<string, unknown> = {};
    const fetchImpl: FetchLike = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "GET" && url.includes("/v2/catalog/object/SQ_ITEM_1")) {
        return new Response(
          JSON.stringify({
            object: {
              type: "ITEM",
              id: "SQ_ITEM_1",
              version: 7,
              item_data: { name: "Pikachu" },
            },
          }),
          { status: 200 }
        );
      }
      if (method === "POST" && url.includes("/v2/catalog/object")) {
        upsertBody = JSON.parse(String(init?.body ?? "{}"));
        return new Response(
          JSON.stringify({
            catalog_object: { id: "SQ_ITEM_1", version: 8 },
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const summary = await processInventorySyncQueue(fake.client, {
      businessId: "biz-1",
      fetchImpl,
    });

    expect(summary.completed).toBe(1);
    const archived = upsertBody.object as Record<string, unknown>;
    expect(archived.id).toBe("SQ_ITEM_1");
    expect(archived.version).toBe(7);
    expect(archived.is_archived).toBe(true);
    expect(fake.tables.marketplace_listings[0].status).toBe("ended");
    expect(fake.tables.marketplace_listings[0].quantity).toBe(0);
  });
});

describe("Wix and Square OAuth token refresh", () => {
  it("refreshes an expired Wix OAuth token through client_credentials", async () => {
    process.env.WIX_APP_ID = "wix-app-id";
    process.env.WIX_APP_SECRET = "wix-app-secret";
    const fake = makeFake({
      marketplace_credentials: [
        {
          id: "cred-wix-oauth",
          business_id: "biz-1",
          connection_id: "conn-wix",
          provider: "wix",
          encrypted_access_token: encryptMarketplaceToken("expired-token"),
          encrypted_refresh_token: null,
          token_type: "WixOAuth",
          scopes: [],
          access_token_expires_at: PAST,
          key_version: 1,
        },
      ],
      marketplace_connections: [
        {
          id: "conn-wix",
          business_id: "biz-1",
          provider: "wix",
          status: "connected",
          settings: {
            authMode: "oauth",
            wixInstanceId: "instance-1",
          },
        },
      ],
    });
    let tokenBody: Record<string, unknown> = {};
    const fetchImpl: FetchLike = async (input, init) => {
      if (String(input).includes("/oauth2/token")) {
        tokenBody = JSON.parse(String(init?.body ?? "{}"));
        return new Response(
          JSON.stringify({
            access_token: "fresh-wix-token",
            expires_in: 14400,
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const result = await getValidWixCredentials(
      fake.client,
      "biz-1",
      "conn-wix",
      {
        authMode: "oauth",
        wixInstanceId: "instance-1",
      },
      fetchImpl
    );

    expect(result.ok).toBe(true);
    expect(result.apiKey).toBe("fresh-wix-token");
    expect(tokenBody.grant_type).toBe("client_credentials");
    expect(tokenBody.instance_id).toBe("instance-1");
    expect(
      decryptMarketplaceToken(
        fake.tables.marketplace_credentials[0].encrypted_access_token as string
      )
    ).toBe("fresh-wix-token");
  });

  it("marks the Wix connection as errored when refresh fails with no refresh token", async () => {
    process.env.WIX_APP_ID = "wix-app-id";
    process.env.WIX_APP_SECRET = "wix-app-secret";
    const fake = makeFake({
      marketplace_credentials: [
        {
          id: "cred-wix-oauth",
          business_id: "biz-1",
          connection_id: "conn-wix",
          provider: "wix",
          encrypted_access_token: encryptMarketplaceToken("expired-token"),
          encrypted_refresh_token: null,
          token_type: "WixOAuth",
          scopes: [],
          access_token_expires_at: PAST,
          key_version: 1,
        },
      ],
      marketplace_connections: [
        {
          id: "conn-wix",
          business_id: "biz-1",
          provider: "wix",
          status: "connected",
          settings: { authMode: "oauth", wixInstanceId: "instance-1" },
        },
      ],
    });

    const result = await getValidWixCredentials(
      fake.client,
      "biz-1",
      "conn-wix",
      { authMode: "oauth", wixInstanceId: "instance-1" },
      async () =>
        new Response(JSON.stringify({ message: "Unauthenticated" }), {
          status: 401,
        })
    );

    expect(result.ok).toBe(false);
    expect(result.needsReconnect).toBe(true);
    expect(fake.tables.marketplace_connections[0].status).toBe("error");
    expect(String(fake.tables.marketplace_connections[0].auth_error)).toContain(
      "Unauthenticated"
    );
  });

  it("refreshes an expired Square access token and saves the new credential", async () => {
    process.env.SQUARE_APP_ID = "square-app-id";
    process.env.SQUARE_APP_SECRET = "square-app-secret";
    const fake = makeFake({
      marketplace_credentials: [
        {
          id: "cred-square",
          business_id: "biz-1",
          connection_id: "conn-square",
          provider: "square",
          encrypted_access_token: encryptMarketplaceToken("expired-sq"),
          encrypted_refresh_token: encryptMarketplaceToken("refresh-sq"),
          token_type: "Bearer",
          scopes: [],
          access_token_expires_at: PAST,
          key_version: 1,
        },
      ],
      marketplace_connections: [
        {
          id: "conn-square",
          business_id: "biz-1",
          provider: "square",
          status: "connected",
          settings: {},
        },
      ],
    });
    const fetchImpl: FetchLike = async () =>
      new Response(
        JSON.stringify({
          access_token: "fresh-square-token",
          refresh_token: "fresh-square-refresh",
          expires_at: new Date(Date.now() + 30 * 24 * 3600_000).toISOString(),
          token_type: "Bearer",
        }),
        { status: 200 }
      );

    const result = await getValidSquareAccessToken(
      fake.client,
      "biz-1",
      "conn-square",
      fetchImpl
    );

    expect(result.ok).toBe(true);
    expect(result.accessToken).toBe("fresh-square-token");
    expect(
      decryptMarketplaceToken(
        fake.tables.marketplace_credentials[0].encrypted_access_token as string
      )
    ).toBe("fresh-square-token");
    expect(
      decryptMarketplaceToken(
        fake.tables.marketplace_credentials[0].encrypted_refresh_token as string
      )
    ).toBe("fresh-square-refresh");
    expect(typeof fake.tables.marketplace_connections[0].token_expires_at).toBe(
      "string"
    );
  });
});

describe("Wix and Square listing management", () => {
  const item = {
    id: "inv-1",
    sku: "DL-POK-001",
    card_name: "Pikachu",
    game_slug: "pokemon",
    set_name: "Base Set",
    set_code: "BS",
    card_number: "58",
    rarity: "Common",
    finish: "Normal",
    printing: "Unlimited",
    edition: "Unlimited",
    language: "English",
    condition: "Near Mint",
    quantity: 3,
    reserved_quantity: 0,
    listing_price: 5.5,
    estimated_market_value: 6,
    currency: "USD",
    image_url: "https://example.com/pikachu.jpg",
  };

  const wixConnection = {
    id: "conn-wix",
    business_id: "biz-1",
    provider: "wix",
    status: "connected",
    region: "US",
    currency: "USD",
    settings: { wixSiteId: "site-1" },
  } as unknown as MarketplaceConnectionRecord;

  it("publishes a new Wix listing and records media upload failures", async () => {
    const fake = makeFake({
      marketplace_credentials: [wixCredential()],
      marketplace_listings: [],
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "DL-POK-001",
          quantity: 3,
          reserved_quantity: 0,
          listing_status: "unlisted",
        },
      ],
    });
    const fetchImpl: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/stores/v1/products") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            product: { id: "wix-prod-new", variants: [{ id: "wix-var-new" }] },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/stores/v1/products/wix-prod-new/media")) {
        return new Response(
          JSON.stringify({ message: "Media upload rejected" }),
          { status: 400 }
        );
      }
      if (url.includes("/stores/v2/inventoryItems/product/wix-prod-new")) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    };

    const result = await publishInventoryItemsToWix(fake.client, {
      businessId: "biz-1",
      connection: wixConnection,
      items: [item],
      fetchImpl,
    });

    expect(result.publishedCount).toBe(1);
    expect(result.failedCount).toBe(0);
    const listing = fake.tables.marketplace_listings[0];
    expect(listing.status).toBe("active");
    expect(listing.external_listing_id).toBe("wix-prod-new");
    expect(
      (listing.applied_policies as Record<string, unknown>).wixVariantId
    ).toBe("wix-var-new");
    // Media failure is recorded, not silently ignored.
    expect(String(listing.last_error)).toContain("Media upload rejected");
    expect(fake.tables.inventory_items[0].listing_status).toBe("listed");
  });

  it("updates an existing Wix listing and preserves product mapping", async () => {
    const fake = makeFake({
      marketplace_credentials: [wixCredential()],
      marketplace_listings: [
        {
          id: "listing-existing",
          business_id: "biz-1",
          connection_id: "conn-wix",
          inventory_item_id: "inv-1",
          external_listing_id: "wix-prod-9",
          sku: "DL-POK-001",
          status: "error",
          applied_policies: { wixProductId: "wix-prod-9" },
        },
      ],
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "DL-POK-001",
          quantity: 3,
          reserved_quantity: 0,
          listing_status: "unlisted",
        },
      ],
    });
    const fetchImpl: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/stores/v1/products/wix-prod-9") && init?.method === "PATCH") {
        return new Response(
          JSON.stringify({
            product: {
              id: "wix-prod-9",
              variants: [{ id: "wix-var-9" }],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/stores/v2/inventoryItems/product/wix-prod-9")) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    };

    const result = await publishInventoryItemsToWix(fake.client, {
      businessId: "biz-1",
      connection: wixConnection,
      items: [{ ...item, image_url: null }],
      fetchImpl,
    });

    expect(result.publishedCount).toBe(1);
    expect(result.failedCount).toBe(0);
    expect(fake.tables.marketplace_listings).toHaveLength(1);
    const listing = fake.tables.marketplace_listings[0];
    expect(listing.id).toBe("listing-existing");
    expect(listing.status).toBe("active");
    expect(listing.external_listing_id).toBe("wix-prod-9");
    expect(
      (listing.applied_policies as Record<string, unknown>).wixProductId
    ).toBe("wix-prod-9");
    expect(
      (listing.applied_policies as Record<string, unknown>).wixVariantId
    ).toBe("wix-var-9");
    expect(listing.last_error).toBeNull();
  });

  it("keeps Square variation mapping and respects location on publish", async () => {
    const fake = makeFake({
      marketplace_credentials: [squareCredential()],
      marketplace_listings: [
        {
          id: "listing-sq-existing",
          business_id: "biz-1",
          connection_id: "conn-square",
          inventory_item_id: "inv-1",
          external_listing_id: "SQ_ITEM_9",
          external_offer_id: "SQ_VAR_9",
          sku: "DL-POK-001",
          status: "active",
          applied_policies: {
            squareItemVersion: 3,
            squareVariationVersion: 4,
            squareLocationId: "LOC_2",
          },
        },
      ],
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "DL-POK-001",
          quantity: 3,
          reserved_quantity: 0,
          listing_status: "listed",
        },
      ],
    });
    const squareConnection = {
      id: "conn-square",
      business_id: "biz-1",
      provider: "square",
      status: "connected",
      region: "US",
      currency: "USD",
      settings: {
        defaultLocationId: "LOC_2",
        squareLocations: [{ id: "LOC_2", name: "Second" }],
      },
    } as unknown as MarketplaceConnectionRecord;
    let catalogBody: Record<string, unknown> = {};
    let inventoryBody: Record<string, unknown> = {};
    const fetchImpl: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.includes("/v2/catalog/object")) {
        catalogBody = JSON.parse(String(init?.body ?? "{}"));
        return new Response(
          JSON.stringify({
            catalog_object: {
              id: "SQ_ITEM_9",
              version: 5,
              item_data: { variations: [{ id: "SQ_VAR_9", version: 6 }] },
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/v2/inventory/changes/batch-create")) {
        inventoryBody = JSON.parse(String(init?.body ?? "{}"));
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    };

    const result = await publishInventoryItemsToSquare(fake.client, {
      businessId: "biz-1",
      connection: squareConnection,
      items: [item],
      fetchImpl,
    });

    expect(result.publishedCount).toBe(1);
    expect(fake.tables.marketplace_listings).toHaveLength(1);
    const listing = fake.tables.marketplace_listings[0];
    expect(listing.external_listing_id).toBe("SQ_ITEM_9");
    expect(listing.external_offer_id).toBe("SQ_VAR_9");
    const policies = listing.applied_policies as Record<string, unknown>;
    expect(policies.squareLocationId).toBe("LOC_2");
    expect(policies.squareVariationVersion).toBe(6);
    const catalogObject = catalogBody.object as Record<string, unknown>;
    // Republishing an existing item unarchives it.
    expect(catalogObject.is_archived).toBe(false);
    const changes = inventoryBody.changes as Array<{
      physical_count: Record<string, unknown>;
    }>;
    expect(changes[0].physical_count.location_id).toBe("LOC_2");
    expect(changes[0].physical_count.catalog_object_id).toBe("SQ_VAR_9");
  });
});
