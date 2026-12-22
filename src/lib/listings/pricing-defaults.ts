import type { StudioPricingRule, StudioPricingStrategy } from "@/lib/listings/pricing";

export interface SavedSmartPricingDefaults {
  strategy: StudioPricingStrategy;
  adjustmentValue: number;
  minPrice: number | null;
  roundToCents: "none" | "99" | "95";
}

export const DEFAULT_SMART_PRICING_DEFAULTS: SavedSmartPricingDefaults = {
  strategy: "match_market",
  adjustmentValue: 0,
  minPrice: 0.99,
  roundToCents: "none",
};

export const SMART_PRICING_DEFAULTS_METADATA_KEY =
  "deckledger_smart_pricing_defaults";

export function normalizeSmartPricingDefaults(
  input: unknown
): SavedSmartPricingDefaults {
  if (!input || typeof input !== "object") {
    return { ...DEFAULT_SMART_PRICING_DEFAULTS };
  }
  const raw = input as Record<string, unknown>;
  const allowedStrategies: StudioPricingStrategy[] = [
    "match_market",
    "percent_markup",
    "percent_discount",
    "fixed_markup",
    "fixed_discount",
    "profit_margin",
  ];
  const strategy = allowedStrategies.includes(
    raw.strategy as StudioPricingStrategy
  )
    ? (raw.strategy as StudioPricingStrategy)
    : "match_market";
  const adjustment = Number(raw.adjustmentValue);
  const round =
    raw.roundToCents === "99" || raw.roundToCents === "95"
      ? raw.roundToCents
      : "none";
  const minRaw = raw.minPrice;
  const minPrice =
    minRaw === null || minRaw === undefined || minRaw === ""
      ? null
      : Number.isFinite(Number(minRaw))
        ? Number(minRaw)
        : null;
  return {
    strategy,
    adjustmentValue: Number.isFinite(adjustment) ? adjustment : 0,
    minPrice,
    roundToCents: round,
  };
}

export function toStudioPricingRule(
  defaults: SavedSmartPricingDefaults
): StudioPricingRule {
  return {
    strategy: defaults.strategy,
    adjustmentValue: defaults.adjustmentValue,
    minPrice: defaults.minPrice,
    roundToCents: defaults.roundToCents,
  };
}
