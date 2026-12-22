import { describe, expect, it } from "vitest";
import {
  buildMarketplaceProductGroups,
  getManagementActions,
  resolveManagementListingUrl,
  summarizeMarketplaceManagement,
  type ManagementInventoryItem,
  type ManagementListing,
  type ManagementSyncJob,
  type ManagementCapabilities,
} from "@/lib/marketplaces/management";

function inventory(
  id: string,
  overrides: Partial<ManagementInventoryItem> = {}
): ManagementInventoryItem {
  return {
    id,
    sku: `SKU-${id}`,
    card_name: "Lightning Bolt",
    set_name: "Alpha",
    card_number: "161",
    condition: "NM",
    finish: "Nonfoil",
    language: "EN",
    quantity: 1,
    reserved_quantity: 0,
    sold_quantity: 0,
    listing_price: 10,
    currency: "USD",
    created_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function listing(
  id: string,
  inventoryItemId: string,
  overrides: Partial<ManagementListing> = {}
): ManagementListing {
  return {
    id,
    connection_id: "conn-1",
    inventory_item_id: inventoryItemId,
    title: "Lightning Bolt NM Alpha",
    listing_price: 10,
    currency: "USD",
    quantity: 1,
    status: "active",
    external_listing_id: null,
    external_offer_id: null,
    external_product_id: null,
    external_variant_id: null,
    last_synced_at: "2026-01-02T00:00:00.000Z",
    last_error: null,
    metadata: null,
    ...overrides,
  };
}

function job(
  id: string,
  inventoryItemId: string,
  overrides: Partial<ManagementSyncJob> = {}
): ManagementSyncJob {
  return {
    id,
    listing_id: "listing-1",
    inventory_item_id: inventoryItemId,
    connection_id: "conn-1",
    action: "set_quantity",
    target_quantity: 0,
    status: "pending",
    attempts: 0,
    last_error: null,
    updated_at: "2026-01-02T00:00:00.000Z",
    created_at: "2026-01-02T00:00:00.000Z",
    ...overrides,
  };
}

const FULL_CAPS: ManagementCapabilities = {
  authentication: "oauth",
  productListing: true,
  inventorySynchronization: true,
  orderRetrieval: true,
  priceUpdates: true,
  listingUpdates: true,
  listingDeletion: true,
  csvExportFallback: true,
};

const SHOPIFY_CAPS: ManagementCapabilities = { ...FULL_CAPS };

const SQUARE_CAPS: ManagementCapabilities = {
  ...FULL_CAPS,
  listingDeletion: false,
};

const WHATNOT_CAPS: ManagementCapabilities = {
  ...FULL_CAPS,
  listingDeletion: false,
};

const WIX_CAPS: ManagementCapabilities = {
  ...FULL_CAPS,
  listingDeletion: false,
};

const WOO_CAPS: ManagementCapabilities = {
  ...FULL_CAPS,
  listingDeletion: false,
};

const CSV_CAPS: ManagementCapabilities = {
  authentication: "csv_only",
  productListing: false,
  inventorySynchronization: false,
  orderRetrieval: false,
  priceUpdates: false,
  listingUpdates: false,
  listingDeletion: false,
  csvExportFallback: true,
};

describe("marketplace management grouping", () => {
  it("shows one row per inventory item even with multiple listing records", () => {
    const groups = buildMarketplaceProductGroups({
      inventoryItems: [inventory("inv-1")],
      listings: [
        listing("l-1", "inv-1", { external_listing_id: "100" }),
        listing("l-2", "inv-1", {
          external_offer_id: "200",
          quantity: 2,
          status: "draft",
        }),
      ],
    });
    expect(groups).toHaveLength(1);
    expect(groups[0].listings).toHaveLength(2);
    expect(groups[0].hasDuplicateListings).toBe(true);
    expect(groups[0].publishedQuantity).toBe(1);
    expect(groups[0].activeListings).toHaveLength(1);
    expect(groups[0].draftListings).toHaveLength(1);
  });

  it("never merges separate inventory items with the same name and SKU", () => {
    const groups = buildMarketplaceProductGroups({
      inventoryItems: [
        inventory("inv-1"),
        inventory("inv-2", { sku: "SKU-inv-1" }),
      ],
      listings: [
        listing("l-1", "inv-1"),
        listing("l-2", "inv-2"),
      ],
    });
    expect(groups).toHaveLength(2);
    expect(groups.map((group) => group.inventoryItemId).sort()).toEqual([
      "inv-1",
      "inv-2",
    ]);
    expect(groups.every((group) => !group.hasDuplicateListings)).toBe(true);
  });

  it("keeps unlinked listings out of inventory groups", () => {
    const groups = buildMarketplaceProductGroups({
      inventoryItems: [inventory("inv-1")],
      listings: [listing("orphan", "missing-inv")],
    });
    expect(groups).toHaveLength(1);
    expect(groups[0].listings).toHaveLength(0);
    expect(groups[0].syncStatus).toBe("not_listed");
  });

  it("groups by connection so cross-listed items appear once per marketplace account", () => {
    const items = [inventory("inv-1", { quantity: 1 })];
    const ebayGroups = buildMarketplaceProductGroups({
      inventoryItems: items,
      listings: [listing("ebay-1", "inv-1", { connection_id: "ebay-conn" })],
    });
    const shopifyGroups = buildMarketplaceProductGroups({
      inventoryItems: items,
      listings: [listing("shop-1", "inv-1", { connection_id: "shop-conn" })],
    });
    expect(ebayGroups).toHaveLength(1);
    expect(shopifyGroups).toHaveLength(1);
    expect(ebayGroups[0].listings[0].connection_id).toBe("ebay-conn");
    expect(shopifyGroups[0].listings[0].connection_id).toBe("shop-conn");
  });
});

describe("marketplace management sync status", () => {
  it("classifies synced, syncing, out_of_sync, failed, and sold_out", () => {
    const groups = buildMarketplaceProductGroups({
      inventoryItems: [
        inventory("synced", { quantity: 2 }),
        inventory("syncing", { quantity: 2 }),
        inventory("mismatch", { quantity: 2 }),
        inventory("failed", { quantity: 2 }),
        inventory("sold-out", { quantity: 0 }),
      ],
      listings: [
        listing("l-synced", "synced", { quantity: 2 }),
        listing("l-syncing", "syncing", { quantity: 1 }),
        listing("l-mismatch", "mismatch", { quantity: 1 }),
        listing("l-failed", "failed", {
          quantity: 2,
          status: "error",
          last_error: "Marketplace rejected quantity",
        }),
        listing("l-sold-out", "sold-out", { quantity: 0 }),
      ],
      syncJobs: [
        job("j-syncing", "syncing", { status: "pending" }),
        job("j-failed", "failed", {
          status: "failed",
          last_error: "Remote timeout",
        }),
      ],
    });
    const byId = new Map(groups.map((group) => [group.inventoryItemId, group]));
    expect(byId.get("synced")?.syncStatus).toBe("synced");
    expect(byId.get("syncing")?.syncStatus).toBe("syncing");
    expect(byId.get("mismatch")?.syncStatus).toBe("out_of_sync");
    expect(byId.get("failed")?.syncStatus).toBe("failed");
    expect(byId.get("failed")?.hasError).toBe(true);
    expect(byId.get("sold-out")?.syncStatus).toBe("sold_out");
    expect(byId.get("sold-out")?.hasOversellRisk).toBe(false);
  });

  it("flags an active marketplace listing as oversell risk when DeckLedger stock hits zero", () => {
    const groups = buildMarketplaceProductGroups({
      inventoryItems: [inventory("inv-1", { quantity: 0, sold_quantity: 1 })],
      listings: [
        listing("ebay-1", "inv-1", { connection_id: "ebay", quantity: 1 }),
        listing("shop-1", "inv-1", { connection_id: "shop", quantity: 1 }),
      ],
    });
    expect(groups).toHaveLength(1);
    expect(groups[0].available).toBe(0);
    expect(groups[0].hasOversellRisk).toBe(true);
    expect(groups[0].publishedQuantity).toBe(1);
    expect(groups[0].syncStatus).toBe("out_of_sync");
  });

  it("reports pending and failed jobs per item", () => {
    const [group] = buildMarketplaceProductGroups({
      inventoryItems: [inventory("inv-1", { quantity: 0 })],
      listings: [listing("l-1", "inv-1", { quantity: 1 })],
      syncJobs: [
        job("j-1", "inv-1", { status: "pending", action: "end_listing" }),
        job("j-2", "inv-1", { status: "failed", last_error: "429 rate limit" }),
      ],
    });
    expect(group.pendingJobs).toHaveLength(1);
    expect(group.failedJobs).toHaveLength(1);
    expect(group.syncStatus).toBe("failed");
  });

  it("treats sold-out listings with zero quantity and zero stock as sold out, not risk", () => {
    const [group] = buildMarketplaceProductGroups({
      inventoryItems: [inventory("inv-1", { quantity: 0 })],
      listings: [listing("l-1", "inv-1", { quantity: 0 })],
    });
    expect(group.syncStatus).toBe("sold_out");
    expect(group.hasOversellRisk).toBe(false);
  });

  it("counts summary cards across items and listings", () => {
    const listings = [
      listing("l-1", "listed", { quantity: 1 }),
      listing("l-2", "listed", { quantity: 0, status: "ended" }),
      listing("l-3", "soldout", { quantity: 1 }),
      listing("l-4", "mismatch", { quantity: 5 }),
    ];
    const groups = buildMarketplaceProductGroups({
      inventoryItems: [
        inventory("listed", { quantity: 1 }),
        inventory("soldout", { quantity: 0 }),
        inventory("mismatch", { quantity: 2 }),
        inventory("available", { quantity: 3 }),
        inventory("listed-only-ended", { quantity: 4 }),
      ],
      listings: [
        ...listings,
        listing("l-5", "listed-only-ended", { status: "ended", quantity: 0 }),
      ],
    });
    const summary = summarizeMarketplaceManagement(groups, listings);
    expect(summary.activeListings).toBe(3);
    expect(summary.soldOut).toBe(1);
    expect(summary.outOfSync).toBe(2);
    expect(summary.availableToPublish).toBe(2);
  });
});

describe("marketplace management actions", () => {
  it("shows marketplace supported actions for live listings", () => {
    const [group] = buildMarketplaceProductGroups({
      inventoryItems: [inventory("inv-1")],
      listings: [listing("l-1", "inv-1")],
    });
    const full = getManagementActions({
      capabilities: FULL_CAPS,
      group,
      connectionStatus: "connected",
      hasViewableUrl: true,
    });
    expect(full).toEqual(
      expect.arrayContaining([
        "view_listing",
        "edit_listing",
        "update_price",
        "sync_inventory",
        "end_listing",
      ])
    );
    expect(full).not.toContain("publish_inventory");

    const square = getManagementActions({
      capabilities: SQUARE_CAPS,
      group,
      connectionStatus: "connected",
      hasViewableUrl: true,
    });
    expect(square).not.toContain("end_listing");
    expect(square).toContain("sync_inventory");

    for (const caps of [SHOPIFY_CAPS, WHATNOT_CAPS, WIX_CAPS, WOO_CAPS]) {
      const actions = getManagementActions({
        capabilities: caps,
        group,
        connectionStatus: "connected",
        hasViewableUrl: false,
      });
      expect(actions).not.toContain("view_listing");
      expect(actions).toContain("edit_listing");
    }
  });

  it("offers Publish Inventory only when unlisted and listing is supported", () => {
    const [group] = buildMarketplaceProductGroups({
      inventoryItems: [inventory("inv-1")],
      listings: [],
    });
    expect(
      getManagementActions({
        capabilities: FULL_CAPS,
        group,
        connectionStatus: "connected",
      })
    ).toContain("publish_inventory");
    expect(
      getManagementActions({
        capabilities: CSV_CAPS,
        group,
        connectionStatus: "csv_only",
      })
    ).not.toContain("publish_inventory");
  });

  it("exposes error and retry actions for failed groups", () => {
    const [group] = buildMarketplaceProductGroups({
      inventoryItems: [inventory("inv-1")],
      listings: [
        listing("l-1", "inv-1", {
          status: "error",
          last_error: "Title exceeds marketplace limit",
        }),
      ],
    });
    const actions = getManagementActions({
      capabilities: FULL_CAPS,
      group,
      connectionStatus: "connected",
    });
    expect(actions).toContain("view_sync_error");
    expect(actions).toContain("retry_failed_action");
    expect(actions).not.toContain("publish_inventory");
  });

  it("hides connected-only actions for disconnected accounts", () => {
    const [group] = buildMarketplaceProductGroups({
      inventoryItems: [inventory("inv-1")],
      listings: [listing("l-1", "inv-1")],
    });
    const actions = getManagementActions({
      capabilities: FULL_CAPS,
      group,
      connectionStatus: "disconnected",
      hasViewableUrl: true,
    });
    expect(actions).toContain("view_listing");
    expect(actions).not.toContain("sync_inventory");
    expect(actions).not.toContain("edit_listing");
    expect(actions).not.toContain("end_listing");
  });
});

describe("marketplace management listing URLs", () => {
  it("builds provider-specific external listing links", () => {
    const base = listing("l-1", "inv-1", {
      external_listing_id: "12345",
      metadata: { handle: "lightning-bolt" },
    });
    expect(
      resolveManagementListingUrl({
        provider: "ebay",
        listing: base,
        region: "CA",
      })
    ).toBe("https://www.ebay.ca/itm/12345");
    expect(
      resolveManagementListingUrl({
        provider: "shopify",
        listing: base,
        shopDomain: "https://visibly-test.myshopify.com",
      })
    ).toBe("https://visibly-test.myshopify.com/products/lightning-bolt");
    expect(
      resolveManagementListingUrl({ provider: "square", listing: base })
    ).toContain("squareup.com");
    expect(
      resolveManagementListingUrl({ provider: "whatnot", listing: base })
    ).toContain("whatnot.com");
    expect(
      resolveManagementListingUrl({
        provider: "wix",
        listing: base,
        shopDomain: "example.wixsite.com/store",
      })
    ).toContain("wixsite.com/store/product-page/12345");
    expect(
      resolveManagementListingUrl({
        provider: "woocommerce",
        listing: base,
        shopDomain: "shop.example.com",
      })
    ).toBe("https://shop.example.com/?p=12345");
    expect(
      resolveManagementListingUrl({
        provider: "tcgplayer",
        listing: base,
      })
    ).toBeNull();
  });
});
