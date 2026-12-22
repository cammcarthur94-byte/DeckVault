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
    expect(empty.profitSummary.totalEstimatedFees).toBeNull();
    expect(empty.profitSummary.grossProfit).toBeNull();
  });

  it("uses available units for breakdowns, buckets inventory aging, and computes fees/profit only from real cost data", () => {
    const report = computeBusinessAnalytics({
      inventory: [
        {
          game_slug: "pokemon",
          rarity: "Rare Holo",
          quantity: 3,
          reserved_quantity: 1,
          estimated_market_value: 100,
          acquisition_cost: 40,
          location_path: null,
          created_at: "2025-01-01T00:00:00Z",
        },
        {
          game_slug: "mtg",
          rarity: null,
          quantity: 1,
          reserved_quantity: 0,
          estimated_market_value: 5,
          acquisition_cost: null,
          location_path: null,
          created_at: null,
        },
      ],
      orders: [
        {
          marketplace: "ebay",
          order_status: "completed",
          total_value: 100,
          order_date: "2026-12-20T00:00:00Z",
          currency: "USD",
          items: [{ quantity: 1, unit_price: 100, acquisition_cost: 40 }],
        },
        {
          marketplace: "ebay",
          order_status: "completed",
          total_value: 50,
          order_date: "2026-12-20T00:00:00Z",
          currency: "USD",
          items: [{ quantity: 1, unit_price: 50, acquisition_cost: null }],
        },
      ],
      scans: [],
      valuationMode: "market",
      asOf: "2026-12-22T00:00:00Z",
    });

    // 3 on-hand minus 1 reserved = 2 available units valued at market.
    expect(report.inventoryByGame[0]).toMatchObject({ key: "POKEMON", units: 2, value: 200 });
    expect(report.inventoryAging.some((b) => b.key === "365+ days")).toBe(true);
    expect(report.inventoryAging.some((b) => b.key === "Unknown age")).toBe(true);
    expect(report.profitSummary.ordersWithFeeEstimate).toBeGreaterThan(0);
    expect(report.profitSummary.ordersWithCostData).toBe(1);
    expect(report.profitSummary.ordersMissingCostData).toBe(1);
    expect(report.profitSummary.totalEstimatedFees).not.toBeNull();
    expect(report.profitSummary.grossProfit).not.toBeNull();
    expect(report.inventoryByLocation[0]).toMatchObject({ key: "Unassigned", units: 3 });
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
