import { describe, expect, it } from "vitest";
import { allocateSharedListingStock } from "@/lib/inventory/listing-allocation";
import { findMarketplaceDuplicateListings } from "@/lib/inventory/marketplace-duplicates";
import { buildInventoryCleanupReport } from "@/lib/inventory/cleanup";
import type {
  MergeInventoryRecord,
  MergeMarketplaceListing,
} from "@/lib/inventory/merge";

function record(overrides: Partial<MergeInventoryRecord> = {}): MergeInventoryRecord {
  return {
    id: "item-pika",
    sku: "DL-POK-67FAD5",
    card_name: "Pikachu",
    game_slug: "pokemon",
    card_catalog_id: null,
    set_code: null,
    set_name: "Sword & Shield",
    card_number: "65/202",
    rarity: "Common",
    finish: "normal",
    printing: "standard",
    edition: null,
    language: "en",
    condition: "near_mint",
    grading_status: null,
    grading_company: null,
    grade_value: null,
    currency: "USD",
    quantity: 5,
    reserved_quantity: 0,
    sold_quantity: 0,
    acquisition_cost: 2,
    estimated_market_value: null,
    listing_price: 4.99,
    location_id: "loc-1",
    location: { id: "loc-1", name: "Binder A", code: "BINDER-A", path: "Binder A" },
    allocations: [],
    ...overrides,
  };
}

function listing(
  id: string,
  overrides: Partial<MergeMarketplaceListing> = {}
): MergeMarketplaceListing {
  return {
    id,
    inventory_item_id: "item-pika",
    connection_id: "conn-shopify",
    provider: "shopify",
    account_identifier: "visibly-test-store",
    shop_domain: "visibly-test-store.myshopify.com",
    title: "Pikachu 65/202",
    status: "active",
    quantity: 5,
    external_listing_id: `gid://shopify/Product/${id}`,
    external_product_id: `gid://shopify/Product/${id}`,
    external_variant_id: `gid://shopify/ProductVariant/${id}`,
    listing_price: 4.99,
    currency: "USD",
    last_error: null,
    ...overrides,
  };
}

describe("shared listing stock allocation", () => {
  it("gives duplicate active listings on one account zero stock instead of inflating it", () => {
    const targets = allocateSharedListingStock({
      availableQuantity: 5,
      listings: [
        listing("100", { last_synced_at: "2026-01-02T00:00:00Z" }),
        listing("200", { last_synced_at: "2026-01-01T00:00:00Z" }),
      ],
    });
    const keep = targets.find((t) => t.listingId === "100");
    const duplicate = targets.find((t) => t.listingId === "200");
    expect(keep).toMatchObject({
      targetQuantity: 5,
      action: "set_quantity",
      isDuplicate: false,
    });
    expect(duplicate).toMatchObject({
      targetQuantity: 0,
      action: "set_quantity",
      isDuplicate: true,
    });
  });

  it("splits available stock across connected marketplaces so the total never exceeds stock", () => {
    const targets = allocateSharedListingStock({
      availableQuantity: 5,
      listings: [
        listing("ebay-row", { connection_id: "conn-ebay", provider: "ebay" }),
        listing("shopify-row"),
      ],
    });
    expect(targets.map((t) => t.targetQuantity).sort()).toEqual([2, 3]);
    expect(targets.reduce((sum, t) => sum + t.targetQuantity, 0)).toBe(5);
    expect(targets.every((t) => t.action === "set_quantity")).toBe(true);
  });

  it("keeps sold-out end behavior for canonical listings", () => {
    const targets = allocateSharedListingStock({
      availableQuantity: 0,
      listings: [listing("100")],
    });
    expect(targets).toEqual([
      expect.objectContaining({
        listingId: "100",
        targetQuantity: 0,
        action: "end_listing",
      }),
    ]);
  });
});

describe("duplicate listing cleanup category", () => {
  it("detects two active Shopify products for the same inventory item and exposes snapshots", () => {
    const listings = [listing("100"), listing("200")];
    const findings = findMarketplaceDuplicateListings({
      listings,
      records: [record()],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].kind).toBe("same_connection_same_item");
    expect(findings[0].listings).toHaveLength(2);
    expect(findings[0].listings.map((l) => l.productId).sort()).toEqual([
      "gid://shopify/Product/100",
      "gid://shopify/Product/200",
    ]);
    expect(findings[0].suggestedKeepListingId).toBeTruthy();
  });

  it("reports duplicate marketplace listings in their own cleanup category", () => {
    const report = buildInventoryCleanupReport({
      records: [record()],
      listings: [listing("100"), listing("200")],
      conflicts: [],
    });
    const category = report.categories.find(
      (c) => c.id === "marketplace_duplicates"
    );
    expect(category).toMatchObject({ label: "Duplicate Listings", count: 1 });
    expect(report.duplicateFindings).toHaveLength(1);
    expect(report.health.find((h) => h.id === "duplicate_marketplace_listings")).toMatchObject({
      count: 1,
      href: "/inventory/cleanup?category=marketplace_duplicates",
    });
  });
});
