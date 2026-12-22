import { describe, expect, it } from "vitest";
import {
  buildPublishPayloads,
  buildRetryPayloads,
  getActiveListingConnectionIds,
  isItemAlreadyListed,
  resolveCreateItemImageUrls,
  suggestCreateListingPrice,
  summarizePublishOutcomes,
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
