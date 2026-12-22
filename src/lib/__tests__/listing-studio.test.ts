import { describe, expect, it } from "vitest";
import {
  evaluateListingReadiness,
  type StudioInventoryItem,
  type StudioMarketplaceConnection,
} from "@/lib/listings/readiness";
import {
  calculateMarketplaceProfit,
  computeSmartListingPrice,
} from "@/lib/listings/pricing";
import {
  BUILTIN_STUDIO_TEMPLATES,
  generateListingFromTemplate,
  selectBestTemplateForCard,
  type SavedListingTemplate,
} from "@/lib/listings/templates";

function makeBaseItem(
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
    quantity: 3,
    reserved_quantity: 1,
    acquisition_cost: 6.5,
    estimated_market_value: 14.0,
    listing_price: 14.0,
    currency: "USD",
    listing_status: "unlisted",
    image_url: "https://example.com/scanned-charizard.jpg",
    catalog_image_url: "https://example.com/catalog-charizard.jpg",
    ...overrides,
  };
}

const EBAY_CONNECTED: StudioMarketplaceConnection = {
  id: "33333333-3333-4333-8333-333333333333",
  provider: "ebay",
  region: "US",
  status: "connected",
  policies: {
    shippingPolicyId: "ship-1",
    returnPolicyId: "ret-1",
    paymentPolicyId: "pay-1",
  },
};

describe("Listing Studio Readiness Engine (Phase 2)", () => {
  it("classifies a complete, verified card as ready", () => {
    const res = evaluateListingReadiness(makeBaseItem(), {
      targetConnections: [EBAY_CONNECTED],
    });
    expect(res.status).toBe("ready");
    expect(res.blockers).toHaveLength(0);
    expect(res.warnings).toHaveLength(0);
    expect(res.availableQuantity).toBe(2);
    expect(res.effectivePrice).toBe(14);
  });

  it("blocks unidentified cards, zero stock, or missing price as cannot_list", () => {
    const unid = evaluateListingReadiness(
      makeBaseItem({ card_name: "Unidentified Card" })
    );
    expect(unid.status).toBe("cannot_list");
    expect(unid.blockers.some((b) => b.field === "identity")).toBe(true);

    const noStock = evaluateListingReadiness(
      makeBaseItem({ quantity: 2, reserved_quantity: 2 })
    );
    expect(noStock.status).toBe("cannot_list");
    expect(noStock.blockers.some((b) => b.field === "quantity")).toBe(true);

    const noPrice = evaluateListingReadiness(
      makeBaseItem({ listing_price: 0, estimated_market_value: null })
    );
    expect(noPrice.status).toBe("cannot_list");
    expect(noPrice.blockers.some((b) => b.field === "price")).toBe(true);
  });

  it("flags missing rarity, uncertain finish, or duplicate active listing as needs_review", () => {
    const res = evaluateListingReadiness(
      makeBaseItem({ rarity: null, finish: "unknown" }),
      {
        targetConnections: [EBAY_CONNECTED],
        existingListings: [
          {
            id: "44444444-4444-4444-8444-444444444444",
            connection_id: EBAY_CONNECTED.id,
            inventory_item_id: "11111111-1111-4111-8111-111111111111",
            status: "active",
            external_listing_id: "ebay-999",
            listing_price: 14,
            quantity: 1,
          },
        ],
      }
    );

    expect(res.status).toBe("needs_review");
    expect(res.hasUncertainFinish).toBe(true);
    expect(res.warnings.some((w) => w.field === "rarity")).toBe(true);
    expect(res.warnings.some((w) => w.field === "finish")).toBe(true);
    expect(res.warnings.some((w) => w.field === "duplicate")).toBe(true);
  });

  it("rejects requested quantity exceeding authoritative available stock", () => {
    const res = evaluateListingReadiness(makeBaseItem(), {
      overrideQuantity: 5,
    });
    expect(res.status).toBe("cannot_list");
    expect(res.blockers.some((b) => b.field === "quantity")).toBe(true);
  });
});

describe("Listing Studio Smart Pricing & Fee Engine (Phase 6)", () => {
  it("computes market match, markup, discount, min floor, and .99 rounding", () => {
    const markup = computeSmartListingPrice({
      marketValue: 20,
      acquisitionCost: 10,
      provider: "ebay",
      rule: {
        strategy: "percent_markup",
        adjustmentValue: 10,
        minPrice: 0.99,
        roundToCents: "99",
      },
    });
    expect(markup.needsReview).toBe(false);
    expect(markup.price).toBe(22.99);
    expect(markup.profit?.estimatedFees).toBeGreaterThan(0);

    const floored = computeSmartListingPrice({
      marketValue: 0.25,
      acquisitionCost: 0.1,
      provider: "shopify",
      rule: {
        strategy: "match_market",
        adjustmentValue: 0,
        minPrice: 0.99,
      },
    });
    expect(floored.price).toBe(0.99);
  });

  it("computes profit-margin pricing accounting for marketplace fees", () => {
    const res = computeSmartListingPrice({
      marketValue: 10,
      acquisitionCost: 10,
      provider: "ebay",
      rule: {
        strategy: "profit_margin",
        adjustmentValue: 25, // target 25% net profit margin after ~13.25% + $0.30 eBay fees
        minPrice: null,
      },
    });
    expect(res.needsReview).toBe(false);
    expect(res.price).not.toBeNull();
    expect(res.profit?.marginPercent).toBeGreaterThanOrEqual(24.5);
  });

  it("requires manual review when finish is uncertain or market price is missing", () => {
    const uncertain = computeSmartListingPrice({
      marketValue: 25,
      acquisitionCost: 5,
      provider: "ebay",
      rule: { strategy: "match_market", adjustmentValue: 0, minPrice: null },
      hasUncertainFinish: true,
    });
    expect(uncertain.needsReview).toBe(true);
    expect(uncertain.price).toBeNull();

    const missingMarket = computeSmartListingPrice({
      marketValue: null,
      acquisitionCost: 5,
      provider: "ebay",
      rule: { strategy: "percent_markup", adjustmentValue: 10, minPrice: null },
    });
    expect(missingMarket.needsReview).toBe(true);
    expect(missingMarket.price).toBeNull();
  });

  it("calculates net proceeds and profit accurately for Shopify vs eBay", () => {
    const ebay = calculateMarketplaceProfit(50, "ebay", 20);
    const shopify = calculateMarketplaceProfit(50, "shopify", 20);
    expect(shopify.estimatedFees).toBeLessThan(ebay.estimatedFees);
    expect(shopify.netProfit!).toBeGreaterThan(ebay.netProfit!);
  });
});

describe("Listing Studio Templates & Automatic Generation (Phases 4 & 5)", () => {
  it("enforces eBay 80-character title limit and never invents missing attributes", () => {
    const generated = generateListingFromTemplate(
      {
        sku: "DL-POK-1",
        card_name: "Mega Rayquaza EX Full Art Ultra Premium Collector Edition",
        game_slug: "pokemon",
        set_name: "Roaring Skies Expansion",
        card_number: "105/108",
        rarity: null,
        finish: "holofoil",
        language: "en",
        condition: "near_mint",
        scannedImageUrl: "https://example.com/scan.jpg",
        catalogImageUrl: "https://example.com/cat.jpg",
      },
      "ebay",
      BUILTIN_STUDIO_TEMPLATES[0]
    );

    expect(generated.title.length).toBeLessThanOrEqual(80);
    expect(generated.title).not.toContain("null");
    expect(generated.title).not.toContain("undefined");
    expect(generated.imageUrls).toEqual(["https://example.com/scan.jpg"]);
  });

  it("prefers the most specific custom template for a game + marketplace + condition", () => {
    const custom: SavedListingTemplate = {
      ...BUILTIN_STUDIO_TEMPLATES[0],
      id: "tpl_pokemon_ebay_nm",
      name: "Pokemon eBay NM",
      gameSlug: "pokemon",
      marketplace: "ebay",
      condition: "near_mint",
      isDefault: false,
    };
    const picked = selectBestTemplateForCard(
      [custom, ...BUILTIN_STUDIO_TEMPLATES],
      { game_slug: "pokemon", condition: "near_mint" },
      "ebay"
    );
    expect(picked?.id).toBe("tpl_pokemon_ebay_nm");
  });
});
