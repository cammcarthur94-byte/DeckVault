import { describe, expect, it } from "vitest";
import {
  convertDisplayAmount,
  formatCurrencyValue,
  formatWorkspaceMoney,
  getFxRate,
  normalizeCurrency,
} from "@/lib/pricing/currency";

describe("workspace currency helpers", () => {
  it("normalizes currency codes", () => {
    expect(normalizeCurrency("usd")).toBe("USD");
    expect(normalizeCurrency(null)).toBe("USD");
    expect(normalizeCurrency("", "eur")).toBe("EUR");
  });

  it("returns 1 for the same currency and null for unknown currencies", () => {
    expect(getFxRate("USD", "USD")).toBe(1);
    expect(getFxRate("XXX", "USD")).toBeNull();
  });

  it("converts EUR to USD using the display rate", () => {
    const converted = convertDisplayAmount(9.2, "EUR", "USD");
    expect(converted).not.toBeNull();
    expect(converted?.amount).toBeCloseTo(10, 5);
  });

  it("formats money in the workspace currency without an FX flag when no conversion occurs", () => {
    const result = formatWorkspaceMoney(1234.5, { workspaceCurrency: "USD", sourceCurrency: "USD" });
    expect(result.text).toBe("$1,234.50");
    expect(result.converted).toBe(false);
    expect(result.fromCurrency).toBeNull();
  });

  it("converts and flags an FX conversion into the workspace currency", () => {
    const result = formatWorkspaceMoney(8.44, { workspaceCurrency: "USD", sourceCurrency: "EUR" });
    expect(result.converted).toBe(true);
    expect(result.fromCurrency).toBe("EUR");
    // 8.44 EUR / 0.92 ≈ 9.17 USD
    expect(result.text).toBe("$9.17");
  });

  it("falls back to the source currency when no rate exists", () => {
    const result = formatWorkspaceMoney(50, { workspaceCurrency: "USD", sourceCurrency: "XXX" });
    expect(result.converted).toBe(false);
    expect(result.text).toContain("XXX");
  });

  it("formats unknown numeric values as a dash", () => {
    expect(formatWorkspaceMoney(null, { workspaceCurrency: "USD" }).text).toBe("—");
    expect(formatCurrencyValue(10, "GBP")).toBe("£10.00");
  });
});
