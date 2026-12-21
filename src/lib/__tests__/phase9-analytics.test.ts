import { describe, expect, it } from "vitest";
import { computeBusinessAnalytics } from "@/lib/analytics/reports";
import { withExponentialBackoff } from "@/lib/reliability/retry";

describe("Phase 9: Real-Data Business Analytics & Reliability", () => {
  it("computes inventory breakdowns, sales AOV (excluding canceled), and measured scan rate", () => {
    const report = computeBusinessAnalytics({
      inventory: [
        {
          game_slug: "pokemon",
          rarity: "Rare Holo",
          quantity: 2,
          estimated_market_value: 150,
          acquisition_cost: 90,
          location_path: "WH1 / Shelf A",
        },
        {
          game_slug: "mtg",
          rarity: "Common",
          quantity: 10,
          estimated_market_value: 0.25,
          acquisition_cost: null,
          location_path: null,
        },
        {
          game_slug: "mtg",
          rarity: null,
          quantity: 1,
          estimated_market_value: null,
          acquisition_cost: null,
          location_path: "WH1 / Shelf A",
        },
      ],
      orders: [
        {
          marketplace: "ebay",
          order_status: "shipped",
          total_value: 120,
          order_date: "2026-12-20T00:00:00Z",
        },
        {
          marketplace: "ebay",
          order_status: "completed",
          total_value: 80,
          order_date: "2026-12-20T01:00:00Z",
        },
        {
          marketplace: "tcgplayer",
          order_status: "canceled",
          total_value: 500,
          order_date: "2026-12-20T02:00:00Z",
        },
      ],
      scans: [
        { status: "matched" },
        { status: "added_to_inventory" },
        { status: "needs_review" },
        { status: "failed" },
      ],
    });

    // Default valuation uses Cost Basis (acquisition_cost: 2 * 90 = 180)
    expect(report.inventoryByGame[0]).toMatchObject({
      key: "POKEMON",
      units: 2,
      value: 180,
    });
    expect(
      report.inventoryByValueTier.some((t) => t.key === "No Cost Basis")
    ).toBe(true);

    // Optional market valuation mode uses estimated_market_value (2 * 150 = 300)
    const marketReport = computeBusinessAnalytics({
      inventory: [
        {
          game_slug: "pokemon",
          rarity: "Rare Holo",
          quantity: 2,
          estimated_market_value: 150,
          acquisition_cost: 90,
          location_path: "WH1 / Shelf A",
        },
        {
          game_slug: "mtg",
          rarity: null,
          quantity: 1,
          estimated_market_value: null,
          acquisition_cost: null,
          location_path: "WH1 / Shelf A",
        },
      ],
      orders: [],
      scans: [],
      valuationMode: "market",
    });
    expect(marketReport.inventoryByGame[0]).toMatchObject({
      key: "POKEMON",
      units: 2,
      value: 300,
    });
    expect(
      marketReport.inventoryByValueTier.some((t) => t.key === "Price Unavailable")
    ).toBe(true);
    expect(report.salesTotals).toEqual({
      completedOrders: 2,
      totalRevenue: 200,
      averageOrderValue: 100,
    });
    expect(report.scanningSummary.measuredMatchRatePercent).toBe(50);
  });

  it("returns null measured match rate and AOV when no scans or orders exist (never fabricated)", () => {
    const empty = computeBusinessAnalytics({
      inventory: [],
      orders: [],
      scans: [],
    });
    expect(empty.salesTotals.averageOrderValue).toBeNull();
    expect(empty.scanningSummary.measuredMatchRatePercent).toBeNull();
  });

  it("retries transient failures with exponential backoff and succeeds on recovery", async () => {
    let attempts = 0;
    const result = await withExponentialBackoff(
      async () => {
        attempts += 1;
        if (attempts < 3) throw new Error("Temporary outage");
        return "recovered";
      },
      { maxAttempts: 3, baseDelayMs: 10 }
    );
    expect(result).toBe("recovered");
    expect(attempts).toBe(3);
  });
});
