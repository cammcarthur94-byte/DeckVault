import { describe, expect, it } from "vitest";
import {
  buildInventoryGroups,
  countInventoryGroupsByTab,
  summarizeInventoryGroups,
  type InventoryItemSnapshot,
  type InventoryListingSnapshot,
} from "@/lib/listings/inventory-groups";

function makeItem(
  id: string,
  overrides: Partial<InventoryItemSnapshot> = {}
): InventoryItemSnapshot {
  return {
    id,
    sku: `SKU-${id}`,
    card_name: "Pikachu",
    game_slug: "pokemon",
    set_name: "Scarlet & Violet 151",
    card_number: "025",
    condition: "near_mint",
    finish: "non_foil",
    quantity: 3,
    reserved_quantity: 0,
    sold_quantity: 0,
    listing_status: "listed",
    ...overrides,
  };
}

function makeListing(
  id: string,
  itemId: string,
  connectionId: string,
  provider: string,
  overrides: Partial<InventoryListingSnapshot> = {}
): InventoryListingSnapshot {
  return {
    id,
    connection_id: connectionId,
    inventory_item_id: itemId,
    sku: `SKU-${itemId}`,
    title: "Pikachu #025",
    listing_price: 12.99,
    currency: "USD",
    quantity: 2,
    status: "active",
    connection: {
      id: connectionId,
      provider,
      shop_domain: provider === "shopify" ? `${connectionId}.myshopify.com` : null,
      account_identifier: provider === "ebay" ? `seller_${connectionId}` : null,
    },
    ...overrides,
  };
}

describe("listings marketplace account deduplication & status consistency", () => {
  it("groups multiple listings on the SAME Shopify store under one account badge without deleting them", () => {
    const groups = buildInventoryGroups({
      inventoryItems: [makeItem("item-1")],
      listings: [
        makeListing("l-1", "item-1", "shop-a", "shopify", { status: "active" }),
        makeListing("l-2", "item-1", "shop-a", "shopify", {
          status: "draft",
          title: "Pikachu #025 (Variant)",
        }),
      ],
      connections: [
        { id: "shop-a", provider: "shopify", shop_domain: "store-a.myshopify.com" },
      ],
    });

    expect(groups).toHaveLength(1);
    expect(groups[0].accountGroups).toHaveLength(1);
    expect(groups[0].accountGroups[0].connectionId).toBe("shop-a");
    expect(groups[0].accountGroups[0].listingCount).toBe(2);
    expect(groups[0].accountGroups[0].publications).toHaveLength(2);
    expect(groups[0].accountGroups[0].displayLabel).toBe("Shopify");
    expect(groups[0].accountGroups[0].status).toBe("active");
  });

  it("displays separate badges with store names when two DIFFERENT Shopify stores + one eBay account are connected", () => {
    const groups = buildInventoryGroups({
      inventoryItems: [makeItem("item-1")],
      listings: [
        makeListing("l-1", "item-1", "shop-a", "shopify", {
          connection: { id: "shop-a", provider: "shopify", shop_domain: "store-a.myshopify.com" },
        }),
        makeListing("l-2", "item-1", "shop-b", "shopify", {
          connection: { id: "shop-b", provider: "shopify", shop_domain: "store-b.myshopify.com" },
        }),
        makeListing("l-3", "item-1", "ebay-1", "ebay", {
          connection: { id: "ebay-1", provider: "ebay", account_identifier: "seller_a" },
        }),
      ],
      connections: [
        { id: "shop-a", provider: "shopify", shop_domain: "store-a.myshopify.com" },
        { id: "shop-b", provider: "shopify", shop_domain: "store-b.myshopify.com" },
        { id: "ebay-1", provider: "ebay", account_identifier: "seller_a" },
      ],
    });

    expect(groups[0].accountGroups).toHaveLength(3);
    const labels = groups[0].accountGroups
      .map((a) => a.displayLabel)
      .sort((a, b) => a.localeCompare(b));
    expect(labels).toEqual(["eBay", "Shopify: store-a", "Shopify: store-b"]);
  });

  it("excludes archived/merged inventory items so counts are never inflated", () => {
    const groups = buildInventoryGroups({
      inventoryItems: [
        makeItem("active-1"),
        makeItem("archived-1", { archived_at: "2026-12-01T00:00:00Z" }),
        makeItem("merged-1", { merged_into_item_id: "active-1" }),
      ],
      listings: [
        makeListing("l-1", "active-1", "shop-a", "shopify"),
      ],
    });

    expect(groups).toHaveLength(1);
    expect(groups[0].inventoryItemId).toBe("active-1");
  });

  it("keeps summary metrics and tab counts 100% consistent and separates item counts from listing counts", () => {
    const groups = buildInventoryGroups({
      inventoryItems: [
        makeItem("i-active", { quantity: 5 }),
        makeItem("i-draft", { quantity: 2 }),
        makeItem("i-error", { quantity: 1 }),
        makeItem("i-sold", { quantity: 0, sold_quantity: 2, listing_status: "sold_out" }),
      ],
      listings: [
        makeListing("l-1", "i-active", "shop-a", "shopify", { status: "active", quantity: 3 }),
        makeListing("l-2", "i-active", "ebay-1", "ebay", { status: "active", quantity: 3 }),
        makeListing("l-3", "i-draft", "shop-a", "shopify", { status: "draft", quantity: 2 }),
        makeListing("l-4", "i-error", "ebay-1", "ebay", {
          status: "error",
          last_error: "Missing fulfillment policy",
        }),
        makeListing("l-5", "i-sold", "shop-a", "shopify", { status: "ended", quantity: 0 }),
      ],
    });

    const tabs = countInventoryGroupsByTab(groups);
    const summary = summarizeInventoryGroups(groups);

    expect(summary.totalInventoryItems).toBe(4);
    expect(summary.totalListings).toBe(5);
    expect(summary.activeItems).toBe(tabs.active);
    expect(summary.activeItems).toBe(1);
    expect(summary.activeListings).toBe(2);
    expect(summary.draftItems).toBe(tabs.draft);
    expect(summary.draftItems).toBe(1);
    expect(summary.soldOutItems).toBe(tabs.sold_out);
    expect(summary.soldOutItems).toBe(1);
    expect(summary.needsAttentionItems).toBe(tabs.needs_attention);
    expect(summary.needsAttentionItems).toBe(1);
  });

  it("collapses duplicate internal rows with the same external product ID into one verified account listing", () => {
    const groups = buildInventoryGroups({
      inventoryItems: [makeItem("item-1")],
      listings: [
        makeListing("stub", "item-1", "shop-a", "shopify", {
          status: "active",
          external_listing_id: "gid://shopify/Product/42",
          external_product_id: null,
          external_variant_id: null,
          metadata: { listingTemplateName: "Shopify" },
        }),
        makeListing("canonical", "item-1", "shop-a", "shopify", {
          status: "active",
          external_listing_id: "gid://shopify/Product/42",
          external_product_id: "gid://shopify/Product/42",
          external_variant_id: "gid://shopify/ProductVariant/43",
          metadata: { shopifyInventoryItemId: "gid://shopify/InventoryItem/44" },
        }),
      ],
      connections: [
        { id: "shop-a", provider: "shopify", shop_domain: "store-a.myshopify.com" },
      ],
    });

    expect(groups[0].accountGroups).toHaveLength(1);
    expect(groups[0].accountGroups[0].listingCount).toBe(1);
    expect(groups[0].accountGroups[0].publications).toHaveLength(1);
    expect(groups[0].accountGroups[0].primaryPublication.listingId).toBe("canonical");
  });

  it("preserves distinct external listings and separate Shopify stores as legitimate listings", () => {
    const groups = buildInventoryGroups({
      inventoryItems: [makeItem("item-1")],
      listings: [
        makeListing("a-1", "item-1", "shop-a", "shopify", {
          external_product_id: "gid://shopify/Product/100",
        }),
        makeListing("a-2", "item-1", "shop-a", "shopify", {
          external_product_id: "gid://shopify/Product/101",
          status: "draft",
        }),
        makeListing("b-1", "item-1", "shop-b", "shopify", {
          external_product_id: "gid://shopify/Product/100",
        }),
      ],
      connections: [
        { id: "shop-a", provider: "shopify", shop_domain: "store-a.myshopify.com" },
        { id: "shop-b", provider: "shopify", shop_domain: "store-b.myshopify.com" },
      ],
    });

    const storeA = groups[0].accountGroups.find((g) => g.connectionId === "shop-a");
    const storeB = groups[0].accountGroups.find((g) => g.connectionId === "shop-b");
    expect(storeA?.listingCount).toBe(2);
    expect(storeB?.listingCount).toBe(1);
    expect(groups[0].accountGroups).toHaveLength(2);
    expect(storeA?.hasDuplicateListings).toBe(false);
    expect(groups[0].status).toBe("active");
  });

  it("flags two active listings on the same account as duplicates needing resolution", () => {
    const groups = buildInventoryGroups({
      inventoryItems: [makeItem("item-1")],
      listings: [
        makeListing("dup-1", "item-1", "shop-a", "shopify", {
          status: "active",
          external_product_id: "gid://shopify/Product/100",
        }),
        makeListing("dup-2", "item-1", "shop-a", "shopify", {
          status: "active",
          external_product_id: "gid://shopify/Product/101",
        }),
      ],
      connections: [
        { id: "shop-a", provider: "shopify", shop_domain: "store-a.myshopify.com" },
      ],
    });

    expect(groups[0].hasDuplicateListings).toBe(true);
    expect(groups[0].accountGroups[0].hasDuplicateListings).toBe(true);
    expect(groups[0].accountGroups[0].status).toBe("needs_attention");
    expect(groups[0].status).toBe("needs_attention");
    expect(countInventoryGroupsByTab(groups).needs_attention).toBe(1);
  });
});
