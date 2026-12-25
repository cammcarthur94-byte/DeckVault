import { describe, expect, it } from "vitest";
import {
  buildMarketplacePricingSummaries,
  describeMarketplaceFeeRates,
  matchingRulesForConnection,
  repricingStrategySummary,
  type MarketplacePricingConnectionInput,
} from "@/lib/repricing/marketplace-pricing";
import type { RepricingRuleRecord } from "@/lib/repricing/engine";

function makeRule(overrides: Partial<RepricingRuleRecord>): RepricingRuleRecord {
  return {
    id: "rule-1",
    name: "Test rule",
    is_active: true,
    mode: "manual",
    strategy: "match_market",
    adjustment_value: 0,
    min_price: null,
    max_price: null,
    min_profit_margin: null,
    max_percent_change: 20,
    stale_price_hours: 48,
    game_slug: null,
    marketplace: null,
    priority: 100,
    connection_id: null,
    ...overrides,
  };
}

const ebayConnection: MarketplacePricingConnectionInput = {
  id: "conn-ebay",
  provider: "ebay",
  providerName: "eBay",
  label: "Main eBay",
  status: "connected",
  region: "US",
  currency: "USD",
};

describe("buildMarketplacePricingSummaries", () => {
  it("averages the Estimated Market price and cost basis of in-stock items", () => {
    const summaries = buildMarketplacePricingSummaries(
      [ebayConnection],
      [
        { quantity: 1, acquisition_cost: 10, market_price: null, estimated_market_value: 100 },
        { quantity: 2, acquisition_cost: 20, market_price: 50, estimated_market_value: 999 },
        // Out of stock items are ignored.
        { quantity: 0, acquisition_cost: 500, market_price: 500 },
        // Snapshot is used only as a fallback when no other price exists.
        { quantity: 1, acquisition_cost: null, market_price_snapshot: 25 },
      ],
      []
    );

    expect(summaries).toHaveLength(1);
    const summary = summaries[0];
    // Prices: 100, 50, 25 → avg 58.33; costs: 10, 20 → avg 15.
    expect(summary.referencePrice).toBe(58.33);
    expect(summary.costBasis).toBe(15);
    expect(summary.pricedItems).toBe(3);
    expect(summary.costedItems).toBe(2);
    expect(summary.feeStatus).toBe("estimated");
    expect(summary.estimatedFees).not.toBeNull();
    expect(summary.effectiveFeeRatePct).not.toBeNull();
    expect(summary.estimatedProfit).toBe(
      Number((58.33 - (summary.estimatedFees as number) - 15).toFixed(2))
    );
    expect(summary.feeRateSummary).toContain("13.25%");
  });

  it("prefers the stored market price over the estimated market value", () => {
    const [summary] = buildMarketplacePricingSummaries(
      [ebayConnection],
      [{ quantity: 1, acquisition_cost: 5, market_price: 80, estimated_market_value: 40 }],
      []
    );
    expect(summary.referencePrice).toBe(80);
  });

  it("reports unavailable fees but still shows fee rates when no market price exists", () => {
    const [summary] = buildMarketplacePricingSummaries(
      [{ ...ebayConnection, provider: "shopify", providerName: "Shopify", region: "GLOBAL" }],
      [{ quantity: 1, acquisition_cost: 5 }],
      []
    );
    expect(summary.referencePrice).toBeNull();
    expect(summary.estimatedFees).toBeNull();
    expect(summary.estimatedProfit).toBeNull();
    expect(summary.feeStatus).toBe("unavailable");
    expect(summary.feeRateSummary).toBeTruthy();
  });

  it("leaves profit empty when no cost basis exists", () => {
    const [summary] = buildMarketplacePricingSummaries(
      [ebayConnection],
      [{ quantity: 1, market_price: 60 }],
      []
    );
    expect(summary.referencePrice).toBe(60);
    expect(summary.costBasis).toBeNull();
    expect(summary.estimatedFees).not.toBeNull();
    expect(summary.estimatedProfit).toBeNull();
    expect(summary.estimatedMarginPct).toBeNull();
  });

  it("shows unavailable fees for a marketplace without a verified fee schedule", () => {
    const [summary] = buildMarketplacePricingSummaries(
      [
        {
          id: "conn-cm",
          provider: "cardmarket",
          providerName: "Cardmarket",
          label: "Cardmarket",
          status: "csv_only",
          region: "EU",
          currency: "EUR",
        },
      ],
      [{ quantity: 1, acquisition_cost: 10, market_price: 50 }],
      []
    );
    expect(summary.feeStatus).toBe("unavailable");
    expect(summary.feeRateSummary).toBeNull();
    expect(summary.feeUnavailableReason).toBeTruthy();
    expect(summary.currency).toBe("EUR");
  });

  it("attaches the first active matching rule to the marketplace", () => {
    const rules = [
      makeRule({ id: "inactive", name: "Inactive", is_active: false, min_price: 1 }),
      makeRule({ id: "generic", name: "All marketplaces", priority: 10, min_price: 2 }),
      makeRule({
        id: "ebay",
        name: "eBay rule",
        marketplace: "ebay",
        priority: 50,
        min_price: 5,
        strategy: "percent_below",
        adjustment_value: 10,
      }),
    ];
    const [summary] = buildMarketplacePricingSummaries([ebayConnection], [], rules);
    expect(summary.rule?.id).toBe("generic");
  });

  it("picks a connection-specific rule over a marketplace rule when priority is higher", () => {
    const rules = [
      makeRule({ id: "generic", name: "All", priority: 10 }),
      makeRule({ id: "market", name: "eBay", marketplace: "ebay", priority: 20 }),
      makeRule({ id: "conn", name: "Main eBay", connection_id: "conn-ebay", priority: 5 }),
      makeRule({ id: "other", name: "Other", connection_id: "conn-other", priority: 1 }),
    ];
    const matched = matchingRulesForConnection(rules, { id: "conn-ebay", provider: "ebay" });
    expect(matched.map((r) => r.id)).toEqual(["conn", "generic", "market"]);
  });
});

describe("describeMarketplaceFeeRates", () => {
  it("returns null for providers without a fee schedule", () => {
    expect(describeMarketplaceFeeRates({ provider: "cardmarket", region: "EU" })).toBeNull();
  });

  it("describes custom connection fee overrides", () => {
    const label = describeMarketplaceFeeRates({
      provider: "ebay",
      region: "US",
      connectionFeeOverride: { commissionRatePct: 5, fixedTransactionFee: 0.35 },
    });
    expect(label).toContain("5%");
  });
});

describe("repricingStrategySummary", () => {
  it("summarises each pricing strategy in plain language", () => {
    expect(repricingStrategySummary(makeRule({ strategy: "percent_below", adjustment_value: 10 }))).toBe(
      "Market − 10%"
    );
    expect(repricingStrategySummary(makeRule({ strategy: "percent_above", adjustment_value: 15 }))).toBe(
      "Market + 15%"
    );
    expect(repricingStrategySummary(makeRule({ strategy: "fixed_below", adjustment_value: 2.5 }))).toBe(
      "Market − $2.50"
    );
    expect(repricingStrategySummary(makeRule({ strategy: "fixed_above", adjustment_value: 3 }))).toBe(
      "Market + $3.00"
    );
    expect(
      repricingStrategySummary(makeRule({ strategy: "target_profit", target_margin_pct: 25 }))
    ).toBe("Target 25% margin after fees");
  });
});
