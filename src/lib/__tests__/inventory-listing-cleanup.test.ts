import { describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";

vi.mock("@/lib/marketplaces/shopify-workflows", () => ({
  getValidShopifyConnection: vi.fn(),
}));
vi.mock("@/lib/marketplaces/shopify-api", () => ({
  archiveShopifyProduct: vi.fn(),
}));
vi.mock("@/lib/marketplaces/ebay-workflows", () => ({
  withdrawSingleEbayListingRow: vi.fn(),
}));
vi.mock("@/lib/inventory/stock", () => ({
  queueInventorySyncForItem: vi.fn(async () => ({
    ok: true,
    availableQuantity: 5,
    queued: [],
    skipped: [],
  })),
}));
vi.mock("@/lib/inventory/sync-worker", () => ({
  processInventorySyncQueue: vi.fn(async () => ({
    processed: 0,
    completed: 0,
    failed: 0,
    retried: 0,
    errors: [],
  })),
}));

import { resolveDuplicateMarketplaceListings } from "@/lib/inventory/duplicate-listing-resolution";

describe("duplicate listing cleanup preserves physical stock", () => {
  it("ends duplicate listings without changing inventory quantity or reservations", async () => {
    const fake = createFakeSupabase({
      tables: {
        marketplace_connections: [
          {
            id: "conn-1",
            business_id: "biz-1",
            provider: "shopify",
            status: "connected",
            settings: {},
          },
        ],
        marketplace_listings: [
          {
            id: "listing-keep",
            business_id: "biz-1",
            connection_id: "conn-1",
            inventory_item_id: "inv-1",
            status: "active",
            quantity: 5,
            external_listing_id: null,
            external_product_id: null,
            external_variant_id: null,
            external_offer_id: null,
            metadata: {},
          },
          {
            id: "listing-extra",
            business_id: "biz-1",
            connection_id: "conn-1",
            inventory_item_id: "inv-1",
            status: "active",
            quantity: 5,
            external_listing_id: null,
            external_product_id: null,
            external_variant_id: null,
            external_offer_id: null,
            metadata: {},
          },
        ],
        inventory_items: [
          {
            id: "inv-1",
            business_id: "biz-1",
            quantity: 5,
            reserved_quantity: 1,
            sold_quantity: 2,
          },
        ],
        inventory_conflicts: [],
      },
    });

    const result = await resolveDuplicateMarketplaceListings(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-1",
      inventoryItemId: "inv-1",
      keepListingId: "listing-keep",
      archiveListingIds: ["listing-extra"],
    });

    expect(result.ok).toBe(true);
    expect(result.archivedListingIds).toEqual(["listing-extra"]);
    expect(fake.tables.inventory_items[0]).toMatchObject({
      quantity: 5,
      reserved_quantity: 1,
      sold_quantity: 2,
    });
    const archived = fake.tables.marketplace_listings.find((row) => row.id === "listing-extra");
    expect(archived).toMatchObject({ status: "ended", quantity: 0 });
  });
});
