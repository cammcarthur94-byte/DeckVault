import { describe, expect, it } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";
import { encryptMarketplaceToken } from "@/lib/marketplaces/crypto";
import { publishInventoryItemsToWix } from "@/lib/marketplaces/wix-workflows";
import { publishInventoryItemsToSquare } from "@/lib/marketplaces/square-workflows";
import type { FetchLike } from "@/lib/marketplaces/ebay-api";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

process.env.MARKETPLACE_ENCRYPTION_KEY =
  "test-encryption-key-for-unit-tests-only";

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
  image_url: null,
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

const squareConnection = {
  id: "conn-square",
  business_id: "biz-1",
  provider: "square",
  status: "connected",
  region: "US",
  currency: "USD",
  settings: {},
} as unknown as MarketplaceConnectionRecord;

function baseTables(provider: "wix" | "square") {
  return {
    marketplace_credentials: [
      {
        id: "cred-1",
        business_id: "biz-1",
        connection_id: provider === "wix" ? "conn-wix" : "conn-square",
        provider,
        encrypted_access_token: encryptMarketplaceToken("test-token"),
        encrypted_refresh_token: null,
        token_type: "API_KEY",
        scopes: [],
        access_token_expires_at: new Date(Date.now() + 3600_000).toISOString(),
        key_version: 1,
      },
    ],
    marketplace_listings: [],
    inventory_items: [{ id: "inv-1", business_id: "biz-1", listing_status: "unlisted" }],
    marketplace_sync_logs: [],
    marketplace_connections: [],
  };
}

describe("Wix publish inventory reliability", () => {
  it("marks the listing as error when Wix inventory update fails", async () => {
    const fake = createFakeSupabase({ tables: baseTables("wix") });
    const fetchImpl: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.includes("/stores/v1/products") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            product: { id: "wix-prod-1", variants: [{ id: "wix-var-1" }] },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/stores/v2/inventoryItems/product/wix-prod-1")) {
        return new Response(
          JSON.stringify({ message: "Inventory update rejected" }),
          { status: 500 }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const result = await publishInventoryItemsToWix(fake.client, {
      businessId: "biz-1",
      connection: wixConnection,
      items: [item],
      fetchImpl,
    });

    expect(result.publishedCount).toBe(0);
    expect(result.failedCount).toBe(1);
    expect(result.results[0].status).toBe("error");
    expect(result.results[0].error).toContain("HTTP 500");

    const listing = fake.tables.marketplace_listings[0];
    expect(listing.status).toBe("error");
    expect(listing.external_listing_id).toBe("wix-prod-1");
    expect((listing.applied_policies as Record<string, unknown>).wixVariantId).toBe(
      "wix-var-1"
    );
    expect(String(listing.last_error)).toContain("HTTP 500");
    expect(fake.tables.inventory_items[0].listing_status).toBe("unlisted");

    const log = fake.tables.marketplace_sync_logs[0];
    expect(log.status).toBe("failed");
    expect(log.items_failed).toBe(1);
  });

  it("fails the listing when Wix does not return a variant ID", async () => {
    const fake = createFakeSupabase({ tables: baseTables("wix") });
    let inventoryCalled = false;
    const fetchImpl: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.includes("/stores/v1/products") && init?.method === "POST") {
        return new Response(JSON.stringify({ product: { id: "wix-prod-2" } }), {
          status: 200,
        });
      }
      if (url.includes("/inventoryItems/")) inventoryCalled = true;
      return new Response("Not found", { status: 404 });
    };

    const result = await publishInventoryItemsToWix(fake.client, {
      businessId: "biz-1",
      connection: wixConnection,
      items: [item],
      fetchImpl,
    });

    expect(inventoryCalled).toBe(false);
    expect(result.publishedCount).toBe(0);
    expect(result.failedCount).toBe(1);
    expect(result.results[0].error).toContain("variant");
    expect(fake.tables.marketplace_listings[0].status).toBe("error");
  });
});

describe("Square publish inventory reliability", () => {
  it("fails before catalog changes when no Square location is available", async () => {
    const fake = createFakeSupabase({ tables: baseTables("square") });
    let called = false;
    const fetchImpl: FetchLike = async () => {
      called = true;
      return new Response("{}", { status: 200 });
    };

    const result = await publishInventoryItemsToSquare(fake.client, {
      businessId: "biz-1",
      connection: squareConnection,
      items: [item],
      fetchImpl,
    });

    expect(called).toBe(false);
    expect(result.publishedCount).toBe(0);
    expect(result.failedCount).toBe(1);
    expect(result.results[0].status).toBe("error");
    expect(result.results[0].error).toContain("location");
  });

  it("marks the listing as error when Square inventory count update fails", async () => {
    const fake = createFakeSupabase({ tables: baseTables("square") });
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes("/v2/catalog/object")) {
        return new Response(
          JSON.stringify({
            catalog_object: {
              id: "SQ_ITEM_1",
              version: 1,
              item_data: { variations: [{ id: "SQ_VAR_1", version: 1 }] },
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/v2/inventory/changes/batch-create")) {
        return new Response(
          JSON.stringify({ errors: [{ detail: "Inventory write denied" }] }),
          { status: 500 }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const result = await publishInventoryItemsToSquare(fake.client, {
      businessId: "biz-1",
      connection: {
        ...squareConnection,
        settings: { defaultLocationId: "LOC_1" },
      } as MarketplaceConnectionRecord,
      items: [item],
      fetchImpl,
    });

    expect(result.publishedCount).toBe(0);
    expect(result.failedCount).toBe(1);
    expect(result.results[0].status).toBe("error");
    expect(result.results[0].error).toContain("HTTP 500");

    const listing = fake.tables.marketplace_listings[0];
    expect(listing.status).toBe("error");
    expect(listing.external_listing_id).toBe("SQ_ITEM_1");
    expect(listing.external_offer_id).toBe("SQ_VAR_1");
    expect(
      (listing.applied_policies as Record<string, unknown>).squareLocationId
    ).toBe("LOC_1");
    expect(fake.tables.inventory_items[0].listing_status).toBe("unlisted");

    const log = fake.tables.marketplace_sync_logs[0];
    expect(log.status).toBe("failed");
    expect(log.items_failed).toBe(1);
  });
});
