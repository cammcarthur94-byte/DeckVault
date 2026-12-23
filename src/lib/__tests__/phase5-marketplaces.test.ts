import { describe, expect, it } from "vitest";
import {
  getMarketplaceDefinition,
  MARKETPLACE_REGISTRY,
} from "@/lib/marketplaces/registry";
import {
  EBAY_MAX_TITLE_LENGTH,
  exportListingsToMarketplaceCsv,
  generateEbayListingDescription,
  generateEbayListingTitle,
  getEbayCategoryId,
} from "@/lib/marketplaces/ebay";

describe("Phase 5: Marketplace Adapter Registry & eBay Engine", () => {
  it("registers all 6 target marketplaces with explicit capability flags", () => {
    const providers = MARKETPLACE_REGISTRY.map((m) => m.provider);
    expect(providers).toEqual(
      expect.arrayContaining([
        "ebay",
        "tcgplayer",
        "shopify",
        "whatnot",
        "mana_pool",
        "misprint",
        "square",
        "wix",
        "woocommerce",
      ])
    );

    const square = getMarketplaceDefinition("square");
    expect(square?.capabilities.authentication).toBe("oauth");
    expect(square?.capabilities.csvExportFallback).toBe(true);
    expect(getMarketplaceDefinition("wix")?.name).toBe("Wix");
    expect(getMarketplaceDefinition("woocommerce")?.name).toBe("WooCommerce");

    const ebay = getMarketplaceDefinition("ebay");
    expect(ebay?.capabilities.authentication).toBe("oauth");
    expect(ebay?.capabilities.productListing).toBe(true);
    expect(ebay?.capabilities.csvExportFallback).toBe(true);

    const whatnot = getMarketplaceDefinition("whatnot");
    expect(whatnot?.capabilities.authentication).toBe("api_key");
    expect(whatnot?.capabilities.productListing).toBe(true);
    expect(whatnot?.capabilities.inventorySynchronization).toBe(true);
    expect(whatnot?.capabilities.csvExportFallback).toBe(true);
  });

  it("generates eBay titles strictly within 80 characters and maps categories accurately", () => {
    const shortTitle = generateEbayListingTitle({
      sku: "DL-PKM-1",
      cardName: "Charizard",
      gameSlug: "pokemon",
      setName: "Base Set",
      cardNumber: "4/102",
      finish: "Holo",
      condition: "near_mint",
      quantity: 1,
      listingPrice: 350,
      currency: "USD",
    });
    expect(shortTitle).toBe("Charizard #4/102 Base Set Holo NM");
    expect(shortTitle.length).toBeLessThanOrEqual(EBAY_MAX_TITLE_LENGTH);

    const longTitle = generateEbayListingTitle({
      sku: "DL-MTG-1",
      cardName: "Asmoranomardicadaistinaculdacar Extended Art Showcase Special Collector Edition",
      gameSlug: "mtg",
      setName: "Modern Horizons 2 Collector Booster",
      cardNumber: "386/303",
      finish: "Etched Foil",
      condition: "lightly_played",
      quantity: 1,
      listingPrice: 12,
      currency: "USD",
    });
    expect(longTitle.length).toBeLessThanOrEqual(EBAY_MAX_TITLE_LENGTH);

    expect(getEbayCategoryId("pokemon")).toBe("183454");
    expect(getEbayCategoryId("sports")).toBe("261328");
  });

  it("builds structured descriptions and Seller Hub CSV fallback", () => {
    const desc = generateEbayListingDescription({
      sku: "DL-MTG-42",
      cardName: "Black Lotus",
      gameSlug: "mtg",
      setName: "Alpha",
      cardNumber: "232",
      rarity: "Rare",
      finish: "non-foil",
      language: "en",
      condition: "lightly_played",
      quantity: 1,
      listingPrice: 25000,
      currency: "USD",
    });
    expect(desc).toContain("Card: Black Lotus");
    expect(desc).toContain("Condition: Lightly Played");
    expect(desc).toContain("SKU: DL-MTG-42");

    const csv = exportListingsToMarketplaceCsv([
      {
        sku: "DL-MTG-42",
        title: 'Urza, Lord High Artificer #75 MH1 NM',
        listing_price: 39.99,
        currency: "USD",
        quantity: 2,
        game_slug: "mtg",
        description: desc,
      },
    ]);
    expect(csv).toContain("CustomLabel,Category,Title");
    expect(csv).toContain('"Urza, Lord High Artificer #75 MH1 NM"');
    expect(csv).toContain("183454");
  });
});
