import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  evaluateRepricingForItem,
  ruleMatchesItem,
  type RepricingRuleRecord,
  type RepricingTargetItem,
} from "@/lib/repricing/engine";
import { applyPendingRepricingLog } from "@/lib/repricing/service";
import { updateShopifyVariantPrice, type FetchLike } from "@/lib/marketplaces/shopify-api";
import { updateEbayOfferPrice } from "@/lib/marketplaces/ebay-api";

const NOW = new Date("2026-12-20T12:00:00.000Z");

function makeItem(overrides: Partial<RepricingTargetItem> = {}): RepricingTargetItem {
  return {
    inventoryItemId: "inv-1",
    listingId: "listing-1",
    connectionId: "conn-1",
    listingStatus: "active",
    sku: "DL-PKM-1",
    cardName: "Umbreon VMAX",
    gameSlug: "pokemon",
    cardCatalogId: "cat-1",
    setName: "Evolving Skies",
    rarity: "Secret Rare",
    finish: "holofoil",
    condition: "near_mint",
    language: "en",
    quantity: 5,
    ageDays: 45,
    confidenceScore: 100,
    currentListingPrice: 100,
    acquisitionCost: 40,
    marketValue: 100,
    priceSource: "Pokémon TCG API",
    priceRetrievedAt: "2026-12-20T06:00:00.000Z",
    currency: "USD",
    marketplace: "ebay",
    marketplaceRegion: "US",
    ambiguousListingMapping: false,
    listingIssue: null,
    ...overrides,
  };
}

function makeRule(overrides: Partial<RepricingRuleRecord> = {}): RepricingRuleRecord {
  return {
    id: "rule-1",
    name: "Test Rule",
    is_active: true,
    mode: "manual",
    strategy: "match_market",
    adjustment_value: 0,
    min_price: 5,
    max_price: 5000,
    min_profit_margin: 10,
    max_percent_change: 50,
    stale_price_hours: 48,
    game_slug: null,
    marketplace: null,
    priority: 100,
    min_confidence: 80,
    ...overrides,
  };
}

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    handler(String(input), init)
  ) as unknown as FetchLike & ReturnType<typeof vi.fn>;
}

describe("Repricing strategies", () => {
  it("calculates target profit after marketplace fees and costs", () => {
    const rule = makeRule({
      strategy: "target_profit",
      target_margin_pct: 20,
      // acquisition cost 40, target margin 20%; fees must be included
    });
    const res = evaluateRepricingForItem(makeItem(), [rule], NOW);
    expect(res.status).toBe("pending_approval");
    expect(res.proposedPrice).toBeGreaterThan(40);
    expect(res.estimatedFees).not.toBeNull();
    expect(res.estimatedProfit).not.toBeNull();
    expect(res.estimatedMarginPct!).toBeGreaterThanOrEqual(20);
  });

  it("handles inventory-based and age-based markdowns", () => {
    const inventoryRule = makeRule({
      strategy: "inventory_based",
      inventory_threshold: 4,
      inventory_discount_pct: 10,
    });
    expect(
      evaluateRepricingForItem(makeItem({ quantity: 5 }), [inventoryRule], NOW).proposedPrice
    ).toBe(90);
    expect(
      evaluateRepricingForItem(makeItem({ quantity: 4, currentListingPrice: 100 }), [inventoryRule], NOW)
        .status
    ).toBe("unchanged");

    const ageRule = makeRule({
      strategy: "age_based",
      age_step_days: 30,
      age_markdown_pct: 5,
      adjustment_value: 20, // max total markdown cap
    });
    expect(
      evaluateRepricingForItem(makeItem({ ageDays: 95 }), [ageRule], NOW).proposedPrice
    ).toBe(85);
    expect(
      evaluateRepricingForItem(makeItem({ ageDays: 125 }), [ageRule], NOW).proposedPrice
    ).toBe(80);
  });

  it("handles fixed price, lowest competitor, and competitive average strategies", () => {
    const fixed = makeRule({ strategy: "fixed_price", fixed_price: 77.5 });
    expect(evaluateRepricingForItem(makeItem(), [fixed], NOW).proposedPrice).toBe(77.5);

    const lowest = makeRule({ strategy: "lowest_competitor", adjustment_value: 5 });
    expect(
      evaluateRepricingForItem(makeItem({ competitorLowestPrice: 80 }), [lowest], NOW).proposedPrice
    ).toBe(76);
    expect(
      evaluateRepricingForItem(makeItem({ competitorLowestPrice: null }), [lowest], NOW).blockReason
    ).toContain("lowest-competitor");

    const avg = makeRule({ strategy: "competitive_average", adjustment_value: 10 });
    expect(
      evaluateRepricingForItem(makeItem({ competitorAveragePrice: 100 }), [avg], NOW).proposedPrice
    ).toBe(110);
    expect(
      evaluateRepricingForItem(makeItem({ competitorAveragePrice: null }), [avg], NOW).status
    ).toBe("blocked_safeguard");
  });

  it("supports marketplace-specific pricing for the same card", () => {
    const shopifyRule = makeRule({
      id: "shopify-rule",
      name: "Shopify -2%",
      marketplace: "shopify",
      strategy: "percent_below",
      adjustment_value: 2,
    });
    const ebayRule = makeRule({
      id: "ebay-rule",
      name: "eBay +5%",
      marketplace: "ebay",
      strategy: "percent_above",
      adjustment_value: 5,
    });
    const rules = [shopifyRule, ebayRule];
    const shopify = evaluateRepricingForItem(
      makeItem({ marketplace: "shopify", currentListingPrice: 50 }),
      rules,
      NOW
    );
    const ebay = evaluateRepricingForItem(
      makeItem({ marketplace: "ebay", currentListingPrice: 50 }),
      rules,
      NOW
    );
    expect(shopify.ruleId).toBe("shopify-rule");
    expect(shopify.proposedPrice).toBe(98);
    expect(ebay.ruleId).toBe("ebay-rule");
    expect(ebay.proposedPrice).toBe(105);
  });
});

describe("Advanced rule conditions", () => {
  const rule = makeRule({
    strategy: "percent_below",
    adjustment_value: 10,
    game_slug: "pokemon",
    marketplace: "ebay",
    connection_id: "conn-1",
    set_name: "Evolving Skies",
    rarity: "Secret Rare",
    finish: "holofoil",
    condition: "near_mint",
    language: "en",
    min_market_value: 50,
    max_market_value: 200,
    min_quantity: 3,
    max_quantity: 10,
    min_age_days: 30,
    max_age_days: 90,
    listing_status: "active",
  });

  it("matches exact variant and inventory conditions", () => {
    expect(ruleMatchesItem(rule, makeItem({ marketValue: 100, ageDays: 45 }))).toBe(true);
    const res = evaluateRepricingForItem(
      makeItem({ marketValue: 100, ageDays: 45, currentListingPrice: 120 }),
      [rule],
      NOW
    );
    expect(res.proposedPrice).toBe(90);
  });

  it("rejects different sets, finishes, conditions, languages, versions, game, account, quantity, age, value, or status", () => {
    expect(ruleMatchesItem(rule, makeItem({ setName: "Base Set" }))).toBe(false);
    expect(ruleMatchesItem(rule, makeItem({ finish: "reverse holofoil" }))).toBe(false);
    expect(ruleMatchesItem(rule, makeItem({ condition: "lightly_played" }))).toBe(false);
    expect(ruleMatchesItem(rule, makeItem({ language: "ja" }))).toBe(false);
    expect(ruleMatchesItem(rule, makeItem({ gameSlug: "magic" }))).toBe(false);
    expect(ruleMatchesItem(rule, makeItem({ connectionId: "other-conn" }))).toBe(false);
    expect(ruleMatchesItem(rule, makeItem({ quantity: 2 }))).toBe(false);
    expect(ruleMatchesItem(rule, makeItem({ ageDays: 10 }))).toBe(false);
    expect(ruleMatchesItem(rule, makeItem({ marketValue: 25 }))).toBe(false);
    expect(ruleMatchesItem(rule, makeItem({ listingStatus: "draft" }))).toBe(false);
  });
});

describe("Automation safeguards", () => {
  it("blocks missing/stale market data, low confidence, missing listing identity, and ambiguous mappings", () => {
    const rule = makeRule({ mode: "automatic" });
    expect(
      evaluateRepricingForItem(makeItem({ marketValue: null }), [rule], NOW).blockReason
    ).toContain("market price data is unavailable");
    expect(
      evaluateRepricingForItem(makeItem({ priceRetrievedAt: null }), [rule], NOW).blockReason
    ).toContain("timestamp is unavailable");
    expect(
      evaluateRepricingForItem(makeItem({ priceRetrievedAt: "2026-12-10T00:00:00.000Z" }), [rule], NOW)
        .blockReason
    ).toContain("outdated");
    expect(
      evaluateRepricingForItem(makeItem({ confidenceScore: 50 }), [rule], NOW).blockReason
    ).toContain("confidence");
    expect(
      evaluateRepricingForItem(makeItem({ listingIssue: "eBay offer ID is missing for this listing." }), [rule], NOW)
        .blockReason
    ).toContain("offer ID is missing");
    expect(
      evaluateRepricingForItem(makeItem({ ambiguousListingMapping: true }), [rule], NOW).blockReason
    ).toContain("ambiguous");
  });

  it("blocks when acquisition cost or verified fee schedule is unavailable for profit safeguards", () => {
    const profitRule = makeRule({ mode: "automatic", min_profit_margin: 20 });
    expect(
      evaluateRepricingForItem(makeItem({ acquisitionCost: null }), [profitRule], NOW).blockReason
    ).toContain("acquisition cost unavailable");
    expect(
      evaluateRepricingForItem(
        makeItem({ marketplace: "custom_csv", currentListingPrice: 100 }),
        [profitRule],
        NOW
      ).blockReason
    ).toContain("fee information unavailable");
  });

  it("respects emergency pause, approval thresholds, and max movement", () => {
    const auto = makeRule({ mode: "automatic" });
    expect(
      evaluateRepricingForItem(makeItem(), [auto], NOW, { emergencyPaused: true }).blockReason
    ).toContain("paused");

    const thresholdRule = makeRule({
      mode: "automatic",
      auto_approval_threshold_pct: 2,
    });
    const rec = evaluateRepricingForItem(
      makeItem({ currentListingPrice: 100, marketValue: 105 }),
      [thresholdRule],
      NOW
    );
    expect(rec.status).toBe("pending_approval");
    expect(rec.approvalReason).toContain("automatic approval threshold");

    const swingRule = makeRule({ mode: "automatic", max_percent_change: 3 });
    expect(
      evaluateRepricingForItem(
        makeItem({ currentListingPrice: 100, marketValue: 105 }),
        [swingRule],
        NOW
      ).blockReason
    ).toContain("max allowed change");
  });
});

describe("Marketplace price updates", () => {
  it("Shopify updates only the existing variant price and retries rate limits", async () => {
    const fetchMock = mockFetch((_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (fetchMock.mock.calls.length === 1) {
        return new Response("rate limited", { status: 429, headers: { "retry-after": "0.01" } });
      }
      expect(body.variables).toEqual({
        productId: "gid://shopify/Product/1",
        variants: [{ id: "gid://shopify/ProductVariant/2", price: "84.50" }],
      });
      expect(body.variables.variants[0]).not.toHaveProperty("inventoryItem");
      expect(body.query).not.toContain("productCreate");
      expect(body.query).not.toContain("inventory");
      return new Response(
        JSON.stringify({
          data: {
            productVariantsBulkUpdate: {
              productVariants: [{ id: "gid://shopify/ProductVariant/2", price: "84.50" }],
              userErrors: [],
            },
          },
        }),
        { status: 200 }
      );
    });

    const res = await updateShopifyVariantPrice(
      "test.myshopify.com",
      "token",
      {
        productId: "gid://shopify/Product/1",
        variantId: "gid://shopify/ProductVariant/2",
        price: 84.5,
      },
      fetchMock
    );
    expect(res.ok).toBe(true);
    expect(res.data?.price).toBe("84.50");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("Shopify rejects missing IDs and surfaces GraphQL user errors", async () => {
    const missing = await updateShopifyVariantPrice("test.myshopify.com", "token", {
      productId: "",
      variantId: "",
      price: 10,
    });
    expect(missing.ok).toBe(false);

    const fetchMock = mockFetch(
      () =>
        new Response(
          JSON.stringify({
            data: {
              productVariantsBulkUpdate: {
                productVariants: [],
                userErrors: [{ field: ["price"], message: "Price is invalid" }],
              },
            },
          }),
          { status: 200 }
        )
    );
    const res = await updateShopifyVariantPrice(
      "test.myshopify.com",
      "token",
      {
        productId: "gid://shopify/Product/1",
        variantId: "gid://shopify/ProductVariant/2",
        price: 84.5,
      },
      fetchMock
    );
    expect(res.ok).toBe(false);
    expect(res.error?.message).toContain("Price is invalid");
  });

  it("eBay updates only the offer price and preserves quantity and other offer fields", async () => {
    let putBody: Record<string, unknown> | null = null;
    const fetchMock = mockFetch((url, init) => {
      if ((init?.method ?? "GET") === "GET") {
        return new Response(
          JSON.stringify({
            offerId: "offer-1",
            sku: "DL-PKM-1",
            marketplaceId: "EBAY_US",
            format: "FIXED_PRICE",
            availableQuantity: 3,
            categoryId: "183050",
            listingDescription: "Card description",
            listingPolicies: { paymentPolicyId: "p1" },
            pricingSummary: {
              price: { value: "100.00", currency: "USD" },
              pricingVisibility: "PUBLIC",
            },
          }),
          { status: 200 }
        );
      }
      putBody = JSON.parse(String(init?.body ?? "{}"));
      expect(String(url)).toContain("/sell/inventory/v1/offer/offer-1");
      return new Response(null, { status: 204 });
    });

    const res = await updateEbayOfferPrice({
      accessToken: "token",
      marketplaceId: "EBAY_US",
      offerId: "offer-1",
      price: 84.5,
      currency: "USD",
      fetchImpl: fetchMock,
    });
    expect(res.ok).toBe(true);
    expect(res.data).toEqual({ offerId: "offer-1", price: 84.5, currency: "USD" });
    expect(putBody).not.toBeNull();
    expect(putBody!.availableQuantity).toBe(3);
    expect(putBody!.sku).toBe("DL-PKM-1");
    expect(putBody!.listingPolicies).toEqual({ paymentPolicyId: "p1" });
    expect(putBody!.pricingSummary).toMatchObject({
      price: { value: "84.50", currency: "USD" },
      pricingVisibility: "PUBLIC",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("eBay returns a failure result without creating a new offer when the PUT fails", async () => {
    const fetchMock = mockFetch((_url, init) => {
      if ((init?.method ?? "GET") === "GET") {
        return new Response(
          JSON.stringify({
            offerId: "offer-1",
            availableQuantity: 1,
            pricingSummary: { price: { value: "50.00", currency: "USD" } },
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({ errors: [{ errorId: 25002, message: "Offer price rejected" }] }),
        { status: 400 }
      );
    });
    const res = await updateEbayOfferPrice({
      accessToken: "token",
      marketplaceId: "EBAY_US",
      offerId: "offer-1",
      price: 45,
      fetchImpl: fetchMock,
    });
    expect(res.ok).toBe(false);
    expect(res.error?.message).toContain("Offer price rejected");
    const methods = fetchMock.mock.calls.map((c) => (c[1] as RequestInit | undefined)?.method ?? "GET");
    expect(methods).toEqual(["GET", "PUT"]);
  });
});

describe("Concurrent approval protection", () => {
  it("does not push a marketplace update when the pending log was already claimed", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const chain: Record<string, unknown> = {};
    chain.update = vi.fn(() => chain);
    chain.eq = vi.fn(() => chain);
    chain.select = vi.fn(() => chain);
    chain.maybeSingle = vi.fn(async () => ({ data: null, error: null }));
    const fakeSupabase = {
      from: vi.fn(() => chain),
    } as unknown as SupabaseClient;

    const result = await applyPendingRepricingLog(fakeSupabase, {
      businessId: "biz-1",
      userId: "user-1",
      log: {
        id: "log-1",
        listing_id: "listing-1",
        inventory_item_id: "inv-1",
        proposed_price: 120,
      },
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(409);
    expect(result.error).toContain("already approved");
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
