import { describe, expect, it } from "vitest";
import {
  pickInventoryDisplayCurrency,
  summarizeInventory,
} from "@/lib/inventory/selectors";

describe("Inventory currency selection", () => {
  it("keeps the base currency when it has active stock", () => {
    expect(
      pickInventoryDisplayCurrency("CAD", [
        { currency: "CAD", quantity: 1 },
        { currency: "USD", quantity: 10 },
      ])
    ).toBe("CAD");
  });

  it("picks the currency with the most units when the base currency has none", () => {
    expect(
      pickInventoryDisplayCurrency("CAD", [
        { currency: "USD", quantity: 25 },
        { currency: "EUR", quantity: 1 },
      ])
    ).toBe("USD");
  });

  it("ignores an empty base-currency row and archived rows", () => {
    expect(
      pickInventoryDisplayCurrency("CAD", [
        { currency: "CAD", quantity: 0 },
        { currency: "CAD", quantity: 5, archived_at: "2026-01-01T00:00:00Z" },
        { currency: "USD", quantity: 4 },
      ])
    ).toBe("USD");
  });

  it("falls back to the base currency when there is no stock", () => {
    expect(pickInventoryDisplayCurrency("CAD", [])).toBe("CAD");
  });

  it("never blends currencies in inventory totals", () => {
    const summary = summarizeInventory(
      [
        { currency: "USD", quantity: 2, estimated_market_value: 5, acquisition_cost: 1 },
        { currency: "EUR", quantity: 3, estimated_market_value: 10, acquisition_cost: 2 },
      ],
      "USD"
    );

    expect(summary.totalCards).toBe(5);
    expect(summary.marketValue).toBe(10);
    expect(summary.costBasis).toBe(2);
    expect(summary.otherCurrencyUnits).toBe(3);
  });
});
