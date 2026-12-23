import { describe, expect, it } from "vitest";
import {
  computeDashboardOverview,
  resolveDashboardDateRange,
} from "@/lib/dashboard/overview";
import { summarizeInventory } from "@/lib/inventory/selectors";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

const CAPS: MarketplaceConnectionRecord["capabilities"] = {
  catalogMatching: true,
  productListing: true,
  inventorySynchronization: true,
  orderRetrieval: true,
  priceUpdates: true,
  listingUpdates: true,
  listingDeletion: true,
  csvExportFallback: true,
  authentication: "oauth",
};

function makeConn(
  overrides: Partial<MarketplaceConnectionRecord>
): MarketplaceConnectionRecord {
  return {
    id: "conn-1",
    business_id: "biz-1",
    provider: "shopify",
    region: "US",
    status: "connected",
    account_identifier: "Store One",
    shop_domain: "store-one.myshopify.com",
    currency: "USD",
    capabilities: CAPS,
    policies: {},
    settings: { defaultLocationId: "gid://shopify/Location/1" },
    last_synced_at: "2026-12-22T10:00:00Z",
    last_error: null,
    auth_error: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-22T10:00:00Z",
    ...overrides,
  };
}

describe("Dashboard date range resolution", () => {
  const now = new Date("2026-12-22T15:00:00Z");

  it("resolves Today, 7d, 30d, 90d, and Custom ranges accurately", () => {
    expect(resolveDashboardDateRange({ preset: "today", now }).label).toBe(
      "Today"
    );
    expect(resolveDashboardDateRange({ preset: "7d", now }).label).toBe(
      "Last 7 Days"
    );
    expect(resolveDashboardDateRange({ preset: "30d", now }).label).toBe(
      "Last 30 Days"
    );
    expect(resolveDashboardDateRange({ preset: "90d", now }).label).toBe(
      "Last 90 Days"
    );
    const custom = resolveDashboardDateRange({
      preset: "custom",
      from: "2026-12-01",
      to: "2026-12-15",
      now,
    });
    expect(custom.preset).toBe("custom");
    expect(Date.parse(custom.fromIso)).toBeLessThan(Date.parse(custom.toIso));
  });
});

describe("Dashboard overview aggregation", () => {
  it("computes market value separately from cost basis, deduplicates active listings and accounts, and orders activity chronologically", () => {
    const now = new Date("2026-12-22T12:00:00Z");
    const range = resolveDashboardDateRange({ preset: "30d", now });

    const overview = computeDashboardOverview({
      businessId: "biz-1",
      currency: "USD",
      range,
      nowIso: now.toISOString(),
      inventoryItems: [
        {
          id: "inv-1",
          sku: "DL-1",
          card_name: "Charizard ex",
          game_slug: "pokemon",
          set_name: "Obsidian Flames",
          card_number: "125/197",
          rarity: "Double Rare",
          finish: "holofoil",
          condition: "near_mint",
          language: "en",
          card_catalog_id: "cat-1",
          quantity: 3,
          reserved_quantity: 1, // 2 available
          acquisition_cost: 5, // cost basis = 3 * 5 = 15
          estimated_market_value: 20, // market value = 2 * 20 = 40
          currency: "USD",
          location_id: "loc-1",
        },
        {
          id: "inv-2",
          sku: "DL-2",
          card_name: "Pikachu",
          game_slug: "pokemon",
          set_name: "Obsidian Flames",
          card_number: "10/197",
          rarity: "Common",
          finish: "non_foil",
          condition: "near_mint",
          language: "en",
          card_catalog_id: "cat-2",
          quantity: 4,
          reserved_quantity: 0,
          acquisition_cost: null, // missing cost
          estimated_market_value: 2.5, // market value = 4 * 2.5 = 10
          currency: "USD",
          location_id: null, // unassigned location
        },
        {
          id: "inv-archived",
          sku: "DL-OLD",
          card_name: "Archived Card",
          game_slug: "pokemon",
          set_name: "Base",
          card_number: "1/102",
          rarity: "Rare",
          finish: "holofoil",
          condition: "near_mint",
          language: "en",
          card_catalog_id: "cat-3",
          quantity: 10,
          reserved_quantity: 0,
          acquisition_cost: 100,
          estimated_market_value: 500,
          currency: "USD",
          location_id: "loc-1",
          archived_at: "2026-12-01T00:00:00Z",
        },
      ],
      connections: [
        makeConn({ id: "conn-shopify-1", account_identifier: "Main Shop" }),
        // Redundant disconnected placeholder for same provider -> should be deduplicated
        makeConn({
          id: "conn-shopify-dup",
          status: "disconnected",
          account_identifier: null,
          shop_domain: null,
        }),
        makeConn({
          id: "conn-ebay-1",
          provider: "ebay",
          region: "CA",
          account_identifier: "ebay-ca-seller",
          shop_domain: null,
          policies: {}, // missing policies -> Configuration Required
        }),
      ],
      listings: [
        // Two DB rows pointing to the SAME external Shopify product -> must count as 1 active listing!
        {
          id: "l-1",
          connection_id: "conn-shopify-1",
          inventory_item_id: "inv-1",
          title: "Charizard ex",
          status: "active",
          quantity: 2,
          external_listing_id: "gid://shopify/Product/100",
          last_error: null,
          last_synced_at: "2026-12-22T10:00:00Z",
          created_at: "2026-12-20T10:00:00Z",
        },
        {
          id: "l-1-dup",
          connection_id: "conn-shopify-1",
          inventory_item_id: "inv-1",
          title: "Charizard ex",
          status: "active",
          quantity: 2,
          external_listing_id: "gid://shopify/Product/100",
          last_error: null,
          last_synced_at: "2026-12-22T10:00:00Z",
          created_at: "2026-12-20T10:00:00Z",
        },
        {
          id: "l-2-err",
          connection_id: "conn-ebay-1",
          inventory_item_id: "inv-2",
          title: "Pikachu",
          status: "error",
          quantity: 4,
          external_listing_id: null,
          last_error: "Configure eBay policies for EBAY_CA",
          last_synced_at: null,
          created_at: "2026-12-21T10:00:00Z",
        },
      ],
      orders: [
        {
          id: "ord-1",
          marketplace: "shopify",
          external_order_id: "1001",
          order_status: "awaiting_fulfillment",
          total_value: 25,
          currency: "USD",
          order_date: "2026-12-21T18:00:00Z",
        },
        {
          id: "ord-2",
          marketplace: "ebay",
          external_order_id: "1002",
          order_status: "shipped",
          total_value: 35,
          currency: "USD",
          order_date: "2026-12-22T09:00:00Z",
        },
        {
          id: "ord-canceled",
          marketplace: "ebay",
          external_order_id: "1003",
          order_status: "canceled",
          total_value: 99,
          currency: "USD",
          order_date: "2026-12-22T08:00:00Z",
        },
      ],
      scanSessions: [
        {
          id: "sess-1",
          name: "Morning Box",
          status: "active",
          total_items: 12,
          needs_review_items: 4,
          created_at: "2026-12-22T11:00:00Z",
          updated_at: "2026-12-22T11:30:00Z",
        },
        {
          id: "sess-empty",
          name: "Empty Batch",
          status: "active",
          total_items: 0,
          needs_review_items: 0,
          created_at: "2026-12-22T11:45:00Z",
          updated_at: "2026-12-22T11:45:00Z",
        },
      ],
      scanReviewCount: 4,
    });

    // KPIs: market value (40 + 10 = 50) vs cost basis (15)
    expect(overview.kpis.inventoryValue).toBe(50);
    expect(overview.kpis.costBasis).toBe(15);
    expect(overview.kpis.totalCards).toBe(7);
    expect(overview.kpis.uniqueItems).toBe(2);
    // Deduplicated active listings: 1, not 2!
    expect(overview.kpis.activeListings).toBe(1);
    // Completed revenue counts realized (shipped/completed) orders only: 35.
    // Awaiting fulfillment stays an open order and canceled orders always excluded.
    expect(overview.kpis.salesRevenue).toBe(35);
    expect(overview.kpis.openOrders).toBe(1);
    expect(overview.kpis.ordersAwaitingFulfillment).toBe(1);
    expect(overview.performance.averageSellingPrice).toBe(35);
    expect(overview.performance.completedOrders).toBe(1);
    // Only active published listings count; failed publications and duplicate rows do not.
    expect(overview.performance.cardsListed).toBe(1);

    // Marketplace health deduplicated to 2 real accounts; eBay flagged as configuration_required
    expect(overview.marketplaceHealth).toHaveLength(2);
    const ebayHealth = overview.marketplaceHealth.find(
      (m) => m.connectionId === "conn-ebay-1"
    );
    expect(ebayHealth?.healthStatus).toBe("configuration_required");

    // Unified Action Center counts
    expect(overview.actionCenter.criticalCount).toBe(1); // 1 failed publication (not double counted)
    expect(overview.actionCenter.needsReview.some((i) => i.id === "unidentified_scans" && i.count === 4)).toBe(true);
    expect(overview.actionCenter.cleanup.some((i) => i.id === "missing_locations" && i.count === 1)).toBe(true);
    expect(overview.actionCenter.cleanup.some((i) => i.id === "missing_costs" && i.count === 1)).toBe(true);

    // Recent activity sorted newest-first (scan at 11:30 > order at 09:00 > published at 10:00)
    expect(overview.recentActivity.length).toBeGreaterThanOrEqual(3);
    expect(overview.recentActivity[0].kind).toBe("scan");
    // Duplicate DB rows for one external listing make one publish event, timed by creation.
    const published = overview.recentActivity.filter(
      (event) => event.kind === "listing_published"
    );
    expect(published).toHaveLength(1);
    expect(published[0].timestamp).toBe("2026-12-20T10:00:00Z");
    // Empty scan sessions do not create "0 cards scanned" events.
    expect(
      overview.recentActivity.some((event) => event.id === "scan:sess-empty")
    ).toBe(false);
    for (let i = 1; i < overview.recentActivity.length; i += 1) {
      expect(
        Date.parse(overview.recentActivity[i - 1].timestamp)
      ).toBeGreaterThanOrEqual(Date.parse(overview.recentActivity[i].timestamp));
    }
  });

  it("maps duplicate connection rows onto one account so listings are not counted twice", () => {
    const now = new Date("2026-12-22T12:00:00Z");
    const range = resolveDashboardDateRange({ preset: "30d", now });
    const baseListing = {
      inventory_item_id: "inv-1",
      title: "Charizard ex",
      status: "active",
      quantity: 1,
      external_listing_id: "gid://shopify/Product/100",
      last_error: null,
      last_synced_at: "2026-12-22T10:00:00Z",
      created_at: "2026-12-20T10:00:00Z",
    };
    const overview = computeDashboardOverview({
      businessId: "biz-1",
      currency: "USD",
      range,
      inventoryItems: [
        {
          id: "inv-1",
          sku: "DL-1",
          card_name: "Charizard ex",
          game_slug: "pokemon",
          set_name: "Obsidian Flames",
          card_number: "125/197",
          rarity: "Double Rare",
          finish: "holofoil",
          condition: "near_mint",
          language: "en",
          card_catalog_id: "cat-1",
          quantity: 1,
          reserved_quantity: 0,
          acquisition_cost: 5,
          estimated_market_value: 20,
          currency: "USD",
          location_id: "loc-1",
        },
      ],
      connections: [
        makeConn({ id: "conn-a", account_identifier: "Main Shop" }),
        makeConn({ id: "conn-b", account_identifier: "Main Shop" }),
      ],
      listings: [
        { ...baseListing, id: "l-a", connection_id: "conn-a" },
        { ...baseListing, id: "l-b", connection_id: "conn-b" },
      ],
      orders: [],
      scanSessions: [],
      scanReviewCount: 0,
    });

    expect(overview.marketplaceHealth).toHaveLength(1);
    expect(overview.kpis.activeListings).toBe(1);
    expect(overview.marketplaceHealth[0].activeListings).toBe(1);
    expect(
      overview.recentActivity.filter((event) => event.kind === "listing_published")
    ).toHaveLength(1);
  });

  it("groups repeated failures and same-day publishes with expandable details", () => {
    const now = new Date("2026-12-22T12:00:00Z");
    const range = resolveDashboardDateRange({ preset: "30d", now });
    const baseListing = {
      inventory_item_id: "inv-x",
      quantity: 1,
      last_error: null,
      last_synced_at: null,
      created_at: "2026-12-21T10:00:00Z",
      updated_at: "2026-12-21T10:00:00Z",
    };
    const errorText = "Configure eBay Shipping, Return, and Payment Policy IDs for EBAY_CA";
    const overview = computeDashboardOverview({
      businessId: "biz-1",
      currency: "USD",
      range,
      inventoryItems: [],
      connections: [
        makeConn({ id: "conn-shopify", account_identifier: "Shop" }),
        makeConn({
          id: "conn-ebay",
          provider: "ebay",
          region: "CA",
          account_identifier: "seller",
          shop_domain: null,
          settings: {},
        }),
      ],
      listings: [
        {
          ...baseListing,
          id: "err-1",
          connection_id: "conn-ebay",
          title: "Pikachu 65/202",
          status: "error",
          external_listing_id: null,
          last_error: errorText,
        },
        {
          ...baseListing,
          id: "err-2",
          connection_id: "conn-ebay",
          title: "Furret 168/159",
          status: "error",
          external_listing_id: null,
          last_error: errorText,
        },
        {
          ...baseListing,
          id: "err-3",
          connection_id: "conn-ebay",
          title: "Minccino SV093/122",
          status: "error",
          external_listing_id: null,
          last_error: errorText,
        },
        {
          ...baseListing,
          id: "pub-1",
          connection_id: "conn-shopify",
          title: "Alakazam ex 065/165",
          status: "active",
          external_listing_id: "ext-a",
        },
        {
          ...baseListing,
          id: "pub-1-dup",
          connection_id: "conn-shopify",
          title: "Alakazam ex 065/165",
          status: "active",
          external_listing_id: "ext-a",
        },
        {
          ...baseListing,
          id: "pub-2",
          connection_id: "conn-shopify",
          title: "Pikachu ex 057/191",
          status: "active",
          external_listing_id: "ext-b",
        },
      ],
      orders: [],
      scanSessions: [],
      scanReviewCount: 0,
    });

    const failed = overview.recentActivity.filter(
      (event) => event.kind === "listing_failed"
    );
    expect(failed).toHaveLength(1);
    expect(failed[0].groupCount).toBe(3);
    expect(failed[0].details).toHaveLength(3);
    expect(failed[0].title).toBe("3 listings failed on eBay");
    expect(failed[0].href).toBe("/listings?status=error");

    const published = overview.recentActivity.filter(
      (event) => event.kind === "listing_published"
    );
    expect(published).toHaveLength(1);
    expect(published[0].groupCount).toBe(2);
    expect(published[0].details).toHaveLength(2);
    expect(published[0].title).toBe("2 listings published on Shopify");
  });
});

describe("Shared inventory selectors", () => {
  it("keeps currencies separate and excludes archived rows", () => {
    const rows = [
      {
        quantity: 2,
        reserved_quantity: 1,
        acquisition_cost: 3,
        estimated_market_value: 10,
        currency: "USD",
      },
      {
        quantity: 1,
        reserved_quantity: 0,
        acquisition_cost: 50,
        estimated_market_value: 100,
        currency: "EUR",
      },
      {
        quantity: 9,
        reserved_quantity: 0,
        acquisition_cost: 5,
        estimated_market_value: 20,
        currency: "USD",
        archived_at: "2026-12-01T00:00:00Z",
        merged_into_item_id: "active-1",
      },
    ];
    const usdOnly = rows.filter((row) => row.currency === "USD");
    const summary = summarizeInventory(rows, "USD");
    expect(summary.totalCards).toBe(3);
    expect(summary.uniqueItems).toBe(2);
    expect(summary.otherCurrencyUnits).toBe(1);
    // Market value covers available USD units (1 * 10); cost covers on-hand USD units (2 * 3).
    expect(summary.marketValue).toBe(10);
    expect(summary.costBasis).toBe(6);

    // Analytics filters to one currency first, so USD totals show 2 units.
    const analyticsUsd = summarizeInventory(usdOnly, "USD");
    expect(analyticsUsd.totalCards).toBe(2);
    expect(analyticsUsd.costBasis).toBe(6);
    expect(analyticsUsd.uniqueItems).toBe(1);
  });
});
