import { describe, expect, it } from "vitest";
import {
  buildPublishPayloads,
  buildRetryPayloads,
  calculateCreateListingTotals,
  compareCollectorNumbers,
  countActiveCreateFilters,
  deduplicateMarketplaceConnections,
  DEFAULT_CREATE_LISTINGS_FILTERS,
  extractCreateInventoryFacets,
  filterCreateInventoryItems,
  getActiveListingConnectionIds,
  getConnectionDisplayTitle,
  isItemAlreadyListed,
  matchesCreateSearch,
  resolveCreateItemImageUrls,
  sortCreateInventoryItems,
  suggestCreateListingPrice,
  summarizePublishOutcomes,
  validateMarketplaceConnectionForPublish,
} from "@/lib/listings/create-workflow";
import type {
  ExistingListingRef,
  StudioInventoryItem,
  StudioMarketplaceConnection,
} from "@/lib/listings/readiness";
import { BUILTIN_STUDIO_TEMPLATES } from "@/lib/listings/templates";
import { DEFAULT_SMART_PRICING_DEFAULTS } from "@/lib/listings/pricing-defaults";
import type { StudioPublishItemOutcome } from "@/app/api/listings/studio/publish/route";

function makeItem(
  overrides: Partial<StudioInventoryItem> = {}
): StudioInventoryItem {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    sku: "DL-POK-ABC123",
    card_catalog_id: "22222222-2222-4222-8222-222222222222",
    card_name: "Charizard ex",
    game_slug: "pokemon",
    set_name: "Obsidian Flames",
    card_number: "125/197",
    printing: "Standard",
    language: "en",
    rarity: "Double Rare",
    finish: "holofoil",
    condition: "near_mint",
    quantity: 2,
    reserved_quantity: 0,
    acquisition_cost: 6.5,
    estimated_market_value: 14,
    listing_price: null,
    currency: "USD",
    listing_status: "unlisted",
    image_url: null,
    scanned_image_url: null,
    catalog_image_url: "https://example.com/catalog.jpg",
    ...overrides,
  };
}

const EBAY: StudioMarketplaceConnection = {
  id: "33333333-3333-4333-8333-333333333333",
  provider: "ebay",
  region: "US",
  status: "connected",
  account_identifier: "seller-1",
};

const SHOPIFY: StudioMarketplaceConnection = {
  id: "44444444-4444-4444-8444-444444444444",
  provider: "shopify",
  region: "US",
  status: "connected",
  account_identifier: "shop-1",
};

describe("Create Listings image priority", () => {
  it("prefers scanned image, then inventory image, then catalog image", () => {
    expect(
      resolveCreateItemImageUrls(
        makeItem({
          scanned_image_url: "https://example.com/scan.jpg",
          image_url: "https://example.com/stored.jpg",
          catalog_image_url: "https://example.com/catalog.jpg",
        })
      )
    ).toEqual([
      "https://example.com/scan.jpg",
      "https://example.com/stored.jpg",
      "https://example.com/catalog.jpg",
    ]);

    expect(
      resolveCreateItemImageUrls(
        makeItem({
          scanned_image_url: null,
          image_url: null,
          catalog_image_url: "https://example.com/catalog.jpg",
        })
      )
    ).toEqual(["https://example.com/catalog.jpg"]);

    expect(
      resolveCreateItemImageUrls({
        scanned_image_url: " ",
        image_url: null,
        catalog_image_url: null,
        card_catalog: { image_url: "https://example.com/relation.jpg" },
      })
    ).toEqual(["https://example.com/relation.jpg"]);

    expect(
      resolveCreateItemImageUrls(
        makeItem({
          scanned_image_url: null,
          image_url: null,
          catalog_image_url: null,
        })
      )
    ).toEqual([]);
  });
});

describe("Create Listings suggested pricing", () => {
  it("keeps an explicit listing price and otherwise uses saved defaults", () => {
    const explicit = suggestCreateListingPrice({
      item: makeItem({ listing_price: 22.5 }),
      provider: "ebay",
      defaults: DEFAULT_SMART_PRICING_DEFAULTS,
    });
    expect(explicit).toBe(22.5);

    const suggested = suggestCreateListingPrice({
      item: makeItem({ listing_price: null, estimated_market_value: 14 }),
      provider: "ebay",
      defaults: {
        strategy: "percent_markup",
        adjustmentValue: 10,
        minPrice: 0.99,
        roundToCents: "99",
      },
    });
    expect(suggested).toBe(15.99);
  });

  it("falls back to market value when finish is unconfirmed", () => {
    const price = suggestCreateListingPrice({
      item: makeItem({ finish: "unknown", estimated_market_value: 14 }),
      provider: "ebay",
      defaults: DEFAULT_SMART_PRICING_DEFAULTS,
    });
    expect(price).toBe(14);
  });
});

describe("Create Listings payload building", () => {
  it("builds a single-card listing", () => {
    const item = makeItem();
    const result = buildPublishPayloads({
      items: [item],
      connections: [EBAY],
      existingListings: [],
      getPrice: () => 14,
      templates: [...BUILTIN_STUDIO_TEMPLATES],
      templateId: "auto",
    });
    expect(result.blockers).toHaveLength(0);
    expect(result.payloads).toHaveLength(1);
    expect(result.payloads[0]).toMatchObject({
      inventoryItemId: item.id,
      connectionId: EBAY.id,
      listingPrice: 14,
      quantity: 2,
    });
  });

  it("supports bulk cards across multiple marketplaces", () => {
    const items = [
      makeItem(),
      makeItem({
        id: "55555555-5555-4555-8555-555555555555",
        card_name: "Pikachu",
        sku: "DL-POK-SECOND",
      }),
    ];
    const result = buildPublishPayloads({
      items,
      connections: [EBAY, SHOPIFY],
      existingListings: [],
      getPrice: () => 10,
      templates: [...BUILTIN_STUDIO_TEMPLATES],
      templateId: "auto",
    });
    expect(result.blockers).toHaveLength(0);
    expect(result.payloads).toHaveLength(4);
    expect(
      result.payloads.filter((p) => p.connectionId === SHOPIFY.id)
    ).toHaveLength(2);
  });

  it("uses a custom price on every marketplace payload", () => {
    const result = buildPublishPayloads({
      items: [makeItem()],
      connections: [EBAY, SHOPIFY],
      existingListings: [],
      getPrice: () => 33.33,
      templates: [...BUILTIN_STUDIO_TEMPLATES],
      templateId: "auto",
    });
    expect(result.payloads.every((p) => p.listingPrice === 33.33)).toBe(true);
  });

  it("blocks missing prices and zero stock", () => {
    const noPrice = buildPublishPayloads({
      items: [makeItem({ listing_price: 0, estimated_market_value: null })],
      connections: [EBAY],
      existingListings: [],
      getPrice: () => 0,
      templates: [...BUILTIN_STUDIO_TEMPLATES],
      templateId: "auto",
    });
    expect(noPrice.payloads).toHaveLength(0);
    expect(noPrice.blockers.some((b) => /price/i.test(b.message))).toBe(true);

    const noStock = buildPublishPayloads({
      items: [makeItem({ quantity: 1, reserved_quantity: 1 })],
      connections: [EBAY],
      existingListings: [],
      getPrice: () => 14,
      templates: [...BUILTIN_STUDIO_TEMPLATES],
      templateId: "auto",
    });
    expect(noStock.payloads).toHaveLength(0);
    expect(noStock.blockers.some((b) => /stock|available|quantity/i.test(b.message))).toBe(true);
  });

  it("prevents duplicate publishing on an already-active marketplace but lists on other platforms", () => {
    const item = makeItem();
    const existing: ExistingListingRef[] = [
      {
        id: "listing-1",
        connection_id: EBAY.id,
        inventory_item_id: item.id,
        status: "active",
        external_listing_id: "ebay-1",
        listing_price: 14,
        quantity: 1,
      },
    ];

    expect(isItemAlreadyListed(item.id, existing)).toBe(true);
    expect(
      Array.from(getActiveListingConnectionIds(item.id, existing))
    ).toEqual([EBAY.id]);

    const partial = buildPublishPayloads({
      items: [item],
      connections: [EBAY, SHOPIFY],
      existingListings: existing,
      getPrice: () => 14,
      templates: [...BUILTIN_STUDIO_TEMPLATES],
      templateId: "auto",
    });
    expect(partial.payloads).toHaveLength(1);
    expect(partial.payloads[0].connectionId).toBe(SHOPIFY.id);
    expect(partial.notices.some((n) => /already listed/i.test(n.message))).toBe(true);
    expect(partial.duplicateComboCount).toBe(1);

    const allDuplicate = buildPublishPayloads({
      items: [item],
      connections: [EBAY],
      existingListings: existing,
      getPrice: () => 14,
      templates: [...BUILTIN_STUDIO_TEMPLATES],
      templateId: "auto",
    });
    expect(allDuplicate.payloads).toHaveLength(0);
    expect(allDuplicate.blockers.some((b) => /already listed/i.test(b.message))).toBe(true);
  });

  it("blocks when no marketplace is selected", () => {
    const result = buildPublishPayloads({
      items: [makeItem()],
      connections: [],
      existingListings: [],
      getPrice: () => 14,
      templates: [...BUILTIN_STUDIO_TEMPLATES],
      templateId: "auto",
    });
    expect(result.blockers.some((b) => /marketplace/i.test(b.message))).toBe(true);
  });
});

describe("Create Listings publish outcomes and retry", () => {
  const outcomes: StudioPublishItemOutcome[] = [
    {
      inventoryItemId: "item-1",
      connectionId: "conn-1",
      provider: "ebay",
      cardName: "Charizard ex",
      sku: "DL-1",
      status: "published",
      listingId: "l1",
    },
    {
      inventoryItemId: "item-2",
      connectionId: "conn-1",
      provider: "ebay",
      cardName: "Pikachu",
      sku: "DL-2",
      status: "failed",
      error: "Marketplace rejected listing.",
      retryable: true,
    },
    {
      inventoryItemId: "item-3",
      connectionId: "conn-2",
      provider: "shopify",
      cardName: "Bulbasaur",
      sku: "DL-3",
      status: "skipped_duplicate",
      error: "Already live",
    },
  ];

  it("summarizes partial success and failed outcomes", () => {
    const summary = summarizePublishOutcomes(outcomes);
    expect(summary.published).toBe(1);
    expect(summary.failed).toBe(1);
    expect(summary.skippedDuplicates).toBe(1);
    expect(summary.failedOutcomes[0].cardName).toBe("Pikachu");
  });

  it("retries only failed items", () => {
    const payloads = [
      {
        inventoryItemId: "item-1",
        connectionId: "conn-1",
        title: "Charizard ex",
        listingPrice: 14,
        quantity: 1,
      },
      {
        inventoryItemId: "item-2",
        connectionId: "conn-1",
        title: "Pikachu",
        listingPrice: 10,
        quantity: 1,
      },
    ];
    const retry = buildRetryPayloads(payloads, outcomes);
    expect(retry).toHaveLength(1);
    expect(retry[0].inventoryItemId).toBe("item-2");
  });
});

describe("Marketplace deduplication and multi-account support", () => {
  it("deduplicates identical marketplace connections while keeping distinct accounts", () => {
    const ebayStoreA: StudioMarketplaceConnection = {
      id: "conn-ebay-a",
      provider: "ebay",
      region: "US",
      status: "connected",
      account_identifier: "store-alpha",
      policies: {
        shippingPolicyId: "s1",
        returnPolicyId: "r1",
        paymentPolicyId: "p1",
      },
    };
    const ebayStoreADup: StudioMarketplaceConnection = {
      id: "conn-ebay-a-dup",
      provider: "ebay",
      region: "US",
      status: "disconnected",
      account_identifier: "STORE-ALPHA",
    };
    const ebayStoreB: StudioMarketplaceConnection = {
      id: "conn-ebay-b",
      provider: "ebay",
      region: "US",
      status: "connected",
      account_identifier: "store-beta",
    };
    const ebayPlaceholder: StudioMarketplaceConnection = {
      id: "conn-ebay-empty",
      provider: "ebay",
      region: "US",
      status: "disconnected",
      account_identifier: null,
    };

    const result = deduplicateMarketplaceConnections([
      ebayStoreADup,
      ebayStoreA,
      ebayStoreA, // exact ID dup
      ebayStoreB,
      ebayPlaceholder,
    ]);

    expect(result.map((c) => c.id)).toEqual(["conn-ebay-a", "conn-ebay-b"]);
    expect(getConnectionDisplayTitle(ebayStoreA, result)).toBe(
      "eBay (store-alpha)"
    );
    expect(getConnectionDisplayTitle(ebayStoreB, result)).toBe(
      "eBay (store-beta)"
    );
  });

  it("preserves legitimate listings across different accounts of the same marketplace", () => {
    const item = makeItem();
    const ebayA: StudioMarketplaceConnection = {
      id: "conn-ebay-a",
      provider: "ebay",
      region: "US",
      status: "connected",
      account_identifier: "store-alpha",
    };
    const ebayB: StudioMarketplaceConnection = {
      id: "conn-ebay-b",
      provider: "ebay",
      region: "US",
      status: "connected",
      account_identifier: "store-beta",
    };
    const existing: ExistingListingRef[] = [
      {
        id: "l-1",
        connection_id: ebayA.id,
        inventory_item_id: item.id,
        status: "active",
        external_listing_id: "ext-1",
        listing_price: 14,
        quantity: 1,
      },
    ];

    const result = buildPublishPayloads({
      items: [item],
      connections: [ebayA, ebayB],
      existingListings: existing,
      getPrice: () => 14,
      templates: [...BUILTIN_STUDIO_TEMPLATES],
      templateId: "auto",
    });

    expect(result.blockers).toHaveLength(0);
    expect(result.payloads).toHaveLength(1);
    expect(result.payloads[0].connectionId).toBe(ebayB.id);
    expect(result.notices[0].message).toContain("eBay (store-alpha)");
  });
});

describe("Advanced search, filtering, and sorting", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const catalogItems: StudioInventoryItem[] = [
    makeItem({
      id: "i-1",
      card_name: "Charizard ex",
      set_name: "Obsidian Flames",
      card_number: "125/197",
      sku: "DL-POK-125",
      game_slug: "pokemon",
      rarity: "Double Rare",
      finish: "holofoil",
      language: "en",
      condition: "near_mint",
      quantity: 3,
      reserved_quantity: 1,
      estimated_market_value: 25,
      location_id: "loc-1",
      location_name: "Binder A",
      created_at: "2026-12-22T08:00:00Z",
    }),
    makeItem({
      id: "i-2",
      card_name: "Black Lotus",
      set_name: "Alpha",
      card_number: "2/295",
      sku: "DL-MTG-002",
      game_slug: "mtg",
      rarity: "Rare",
      finish: "non_foil",
      language: "en",
      condition: "lightly_played",
      quantity: 1,
      reserved_quantity: 0,
      estimated_market_value: 500,
      location_id: "loc-2",
      location_name: "Vault",
      created_at: "2026-12-10T08:00:00Z",
    }),
    makeItem({
      id: "i-3",
      card_name: "Pikachu",
      set_name: "Obsidian Flames",
      card_number: "10/197",
      sku: "DL-POK-010",
      game_slug: "pokemon",
      rarity: "Common",
      finish: "reverse_holo",
      language: "ja",
      condition: "near_mint",
      quantity: 5,
      reserved_quantity: 0,
      estimated_market_value: 2.5,
      location_id: null,
      created_at: "2026-11-01T08:00:00Z",
    }),
  ];

  it("matches partial, case-insensitive, multi-token searches across all 8 fields", () => {
    expect(matchesCreateSearch(catalogItems[0], "charizard")).toBe(true);
    expect(matchesCreateSearch(catalogItems[0], "OBSIDIAN 125")).toBe(true);
    expect(matchesCreateSearch(catalogItems[0], "dl-pok-125")).toBe(true);
    expect(matchesCreateSearch(catalogItems[0], "holofoil")).toBe(true);
    expect(matchesCreateSearch(catalogItems[2], "pokemon ja reverse")).toBe(true);
    expect(matchesCreateSearch(catalogItems[1], "magic vault")).toBe(false);
    expect(matchesCreateSearch(catalogItems[1], "magic rare")).toBe(true);
  });

  it("combines multiple filters accurately and counts active filters", () => {
    const filters = {
      ...DEFAULT_CREATE_LISTINGS_FILTERS,
      games: ["pokemon"],
      sets: ["Obsidian Flames"],
      minPrice: "5",
      maxPrice: "50",
      locationIds: ["loc-1"],
      dateAdded: "7d" as const,
    };

    expect(countActiveCreateFilters(filters)).toBe(6);

    const filtered = filterCreateInventoryItems({
      items: catalogItems,
      filters,
      existingListings: [],
      selectedConnectionIds: [EBAY.id],
      getEffectivePrice: (item) => Number(item.estimated_market_value ?? 0),
      nowMs: now,
    });

    expect(filtered.map((i) => i.id)).toEqual(["i-1"]);

    const facets = extractCreateInventoryFacets(catalogItems);
    expect(facets.games).toEqual(["mtg", "pokemon"]);
    expect(facets.sets).toEqual(["Alpha", "Obsidian Flames"]);
    expect(facets.hasUnassignedLocation).toBe(true);
  });

  it("sorts accurately with numerical collector numbers and stable tie-breaks", () => {
    expect(compareCollectorNumbers("2/197", "10/197")).toBeLessThan(0);
    expect(compareCollectorNumbers("10/197", "125/197")).toBeLessThan(0);

    const byCollector = sortCreateInventoryItems(
      catalogItems,
      "collector_number",
      (i) => Number(i.estimated_market_value ?? 0)
    );
    expect(byCollector.map((i) => i.id)).toEqual(["i-2", "i-3", "i-1"]);

    const byPriceDesc = sortCreateInventoryItems(
      catalogItems,
      "price_desc",
      (i) => Number(i.estimated_market_value ?? 0)
    );
    expect(byPriceDesc.map((i) => i.id)).toEqual(["i-2", "i-1", "i-3"]);

    const byQtyDesc = sortCreateInventoryItems(
      catalogItems,
      "qty_desc",
      (i) => Number(i.estimated_market_value ?? 0)
    );
    expect(byQtyDesc.map((i) => i.id)).toEqual(["i-3", "i-1", "i-2"]);

    const byRarity = sortCreateInventoryItems(
      catalogItems,
      "rarity",
      (i) => Number(i.estimated_market_value ?? 0)
    );
    expect(byRarity.map((i) => i.id)).toEqual(["i-1", "i-2", "i-3"]);
  });
});

describe("Quantity validation, policy validation, and revenue vs profit totals", () => {
  it("validates custom quantities against available stock and supports per-marketplace pricing", () => {
    const item = makeItem({ quantity: 3, reserved_quantity: 1 }); // 2 available

    const overQty = buildPublishPayloads({
      items: [item],
      connections: [EBAY],
      existingListings: [],
      getPrice: () => 20,
      getQuantity: () => 3,
      templates: [...BUILTIN_STUDIO_TEMPLATES],
      templateId: "auto",
    });
    expect(overQty.payloads).toHaveLength(0);
    expect(overQty.blockers.some((b) => /exceeds available/i.test(b.message))).toBe(true);

    const validCustom = buildPublishPayloads({
      items: [item],
      connections: [EBAY, SHOPIFY],
      existingListings: [],
      getPrice: (_item, conn) => (conn?.id === SHOPIFY.id ? 18 : 20),
      getQuantity: () => 1,
      templates: [...BUILTIN_STUDIO_TEMPLATES],
      templateId: "auto",
    });
    expect(validCustom.blockers).toHaveLength(0);
    expect(validCustom.payloads).toHaveLength(2);
    expect(validCustom.payloads[0]).toMatchObject({
      connectionId: EBAY.id,
      listingPrice: 20,
      quantity: 1,
    });
    expect(validCustom.payloads[1]).toMatchObject({
      connectionId: SHOPIFY.id,
      listingPrice: 18,
      quantity: 1,
    });
  });

  it("blocks live publish when eBay policies are missing but allows drafts", () => {
    const ebayMissingPolicies: StudioMarketplaceConnection = {
      ...EBAY,
      policies: {},
    };
    expect(
      validateMarketplaceConnectionForPublish(ebayMissingPolicies, "publish").valid
    ).toBe(false);
    expect(
      validateMarketplaceConnectionForPublish(ebayMissingPolicies, "draft").valid
    ).toBe(true);
  });

  it("distinguishes revenue from profit and never assumes profit when cost is missing", () => {
    const withCost = makeItem({ id: "c-1", acquisition_cost: 5 });
    const withoutCost = makeItem({ id: "c-2", acquisition_cost: null });

    const totals = calculateCreateListingTotals({
      payloads: [
        {
          inventoryItemId: "c-1",
          connectionId: EBAY.id,
          title: "Card 1",
          listingPrice: 20,
          quantity: 1,
        },
        {
          inventoryItemId: "c-2",
          connectionId: EBAY.id,
          title: "Card 2",
          listingPrice: 30,
          quantity: 1,
        },
      ],
      connections: [EBAY],
      itemsById: new Map([
        ["c-1", withCost],
        ["c-2", withoutCost],
      ]),
      baseCurrency: "USD",
    });

    expect(totals).toHaveLength(1);
    expect(totals[0].revenue).toBe(50);
    expect(totals[0].fees).toBeGreaterThan(0);
    expect(totals[0].netProceeds).toBeCloseTo(50 - totals[0].fees, 2);
    expect(totals[0].costedCount).toBe(1);
    expect(totals[0].missingCostCount).toBe(1);
    // Profit only reflects c-1 (20 - fees_c1 - 5), NOT c-2!
    expect(totals[0].profit).toBeLessThan(15);
  });
});
