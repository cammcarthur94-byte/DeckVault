import { describe, expect, it } from "vitest";
import {
  calculateRawProposedPrice,
  evaluateRepricingForItem,
  type RepricingRuleRecord,
  type RepricingTargetItem,
} from "@/lib/repricing/engine";

const NOW = new Date("2026-12-20T12:00:00.000Z");

function makeItem(
  overrides: Partial<RepricingTargetItem> = {}
): RepricingTargetItem {
  return {
    inventoryItemId: "inv-1",
    sku: "DL-PKM-1",
    cardName: "Umbreon VMAX",
    gameSlug: "pokemon",
    cardCatalogId: "cat-1",
    currentListingPrice: 100,
    acquisitionCost: 70,
    marketValue: 105,
    priceSource: "Pokémon TCG API",
    priceRetrievedAt: "2026-12-20T06:00:00.000Z", // 6 hours old
    currency: "USD",
    marketplace: "ebay",
    ambiguousListingMapping: false,
    ...overrides,
  };
}

function makeRule(
  overrides: Partial<RepricingRuleRecord> = {}
): RepricingRuleRecord {
  return {
    id: "rule-1",
    name: "Market Match",
    is_active: true,
    mode: "manual",
    strategy: "match_market",
    adjustment_value: 0,
    min_price: 10,
    max_price: 500,
    min_profit_margin: 15,
    max_percent_change: 25,
    stale_price_hours: 48,
    game_slug: null,
    marketplace: null,
    ...overrides,
  };
}

describe("Phase 7: Repricing Strategies & Safeguards", () => {
  it("calculates all 5 market-relative strategies accurately", () => {
    expect(calculateRawProposedPrice(100, "match_market", 0)).toBe(100);
    expect(calculateRawProposedPrice(100, "percent_above", 10)).toBe(110);
    expect(calculateRawProposedPrice(100, "percent_below", 5)).toBe(95);
    expect(calculateRawProposedPrice(100, "fixed_above", 2.5)).toBe(102.5);
    expect(calculateRawProposedPrice(100, "fixed_below", 3)).toBe(97);
  });

  it("requires manual approval by default and allows automatic only when opted in", () => {
    const manualRes = evaluateRepricingForItem(
      makeItem(),
      [makeRule({ mode: "manual" })],
      NOW
    );
    expect(manualRes.status).toBe("pending_approval");
    expect(manualRes.proposedPrice).toBe(105);

    const autoRes = evaluateRepricingForItem(
      makeItem(),
      [makeRule({ mode: "automatic" })],
      NOW
    );
    expect(autoRes.status).toBe("ready_auto_apply");
    expect(autoRes.proposedPrice).toBe(105);
  });

  it("blocks repricing when identity is unverified, market data missing, price stale, or mapping ambiguous", () => {
    const rule = makeRule({ mode: "automatic" });

    expect(
      evaluateRepricingForItem(makeItem({ cardCatalogId: null }), [rule], NOW)
        .status
    ).toBe("blocked_safeguard");

    expect(
      evaluateRepricingForItem(makeItem({ marketValue: null }), [rule], NOW)
        .status
    ).toBe("blocked_safeguard");

    expect(
      evaluateRepricingForItem(
        makeItem({ priceRetrievedAt: "2026-12-10T00:00:00.000Z" }),
        [rule],
        NOW
      ).status
    ).toBe("blocked_safeguard");

    expect(
      evaluateRepricingForItem(
        makeItem({ ambiguousListingMapping: true }),
        [rule],
        NOW
      ).status
    ).toBe("blocked_safeguard");
  });

  it("blocks repricing when floor, ceiling, min profit margin, or max % swing is violated", () => {
    const floorRule = makeRule({ mode: "automatic", min_price: 120 });
    expect(
      evaluateRepricingForItem(makeItem({ marketValue: 105 }), [floorRule], NOW)
        .blockReason
    ).toContain("price floor");

    const ceilingRule = makeRule({ mode: "automatic", max_price: 90 });
    expect(
      evaluateRepricingForItem(makeItem({ marketValue: 105 }), [ceilingRule], NOW)
        .blockReason
    ).toContain("price ceiling");

    const marginRule = makeRule({
      mode: "automatic",
      min_profit_margin: 60, // requires >= $112 on $70 cost
    });
    expect(
      evaluateRepricingForItem(makeItem({ marketValue: 105 }), [marginRule], NOW)
        .blockReason
    ).toContain("minimum profit margin");

    const swingRule = makeRule({ mode: "automatic", max_percent_change: 10 });
    expect(
      evaluateRepricingForItem(
        makeItem({ currentListingPrice: 100, marketValue: 140 }),
        [swingRule],
        NOW
      ).blockReason
    ).toContain("max allowed change");
  });
});
