import {
  calculateMarketplaceEstimatedFees,
  type SellerFeeOverride,
} from "@/lib/marketplaces/fee-schedules";
import { getMarketPrice, positivePrice } from "@/lib/pricing/effective-price";
import type { RepricingRuleRecord } from "@/lib/repricing/engine";

export interface MarketplacePricingConnectionInput {
  id: string;
  provider: string;
  providerName: string;
  label: string;
  status: string;
  region?: string | null;
  currency?: string | null;
  sellerTier?: string | null;
  connectionFeeOverride?: SellerFeeOverride | null;
}

export interface MarketplacePricingInventoryItem {
  quantity?: number | null;
  acquisition_cost?: number | string | null;
  market_price?: number | string | null;
  estimated_market_value?: number | string | null;
  market_price_snapshot?: number | string | null;
}

export interface MarketplacePricingSummary {
  connectionId: string;
  provider: string;
  providerName: string;
  label: string;
  status: string;
  region: string;
  currency: string;
  /** Average Estimated Market price of in-stock inventory, used as the pricing reference. */
  referencePrice: number | null;
  /** Average acquisition cost of in-stock inventory. */
  costBasis: number | null;
  pricedItems: number;
  costedItems: number;
  estimatedFees: number | null;
  effectiveFeeRatePct: number | null;
  feeStatus: "estimated" | "unavailable";
  feeUnavailableReason: string | null;
  /** Short fee rate summary such as "13.25% + $0.40 per order". */
  feeRateSummary: string | null;
  feeTierLabel: string | null;
  feeSourceNote: string | null;
  /** Estimated profit and margin at the reference price after fees and cost basis. */
  estimatedProfit: number | null;
  estimatedMarginPct: number | null;
  /** First active rule that applies to this connection, sorted by priority. */
  rule: RepricingRuleRecord | null;
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function round1(value: number): number {
  return Number(value.toFixed(1));
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((total, value) => total + value, 0);
  return sum / values.length;
}

/**
 * Builds a short fee-rate label for a marketplace from its verified fee schedule
 * (or connection custom rates). Uses a nominal price only to read rate notes.
 */
export function describeMarketplaceFeeRates(input: {
  provider: string;
  region?: string | null;
  listingPrice?: number | null;
  sellerTier?: string | null;
  connectionFeeOverride?: SellerFeeOverride | null;
}): string | null {
  const sample = calculateMarketplaceEstimatedFees({
    provider: input.provider,
    region: input.region ?? "US",
    currency: "USD",
    listingPrice:
      input.listingPrice !== null &&
      input.listingPrice !== undefined &&
      input.listingPrice > 0
        ? input.listingPrice
        : 100,
    sellerTier: input.sellerTier ?? null,
    connectionOverride: input.connectionFeeOverride ?? null,
  });
  if (sample.status === "unavailable") return null;
  const parts: string[] = [];
  for (const key of ["commission", "payment_processing", "fixed_transaction"] as const) {
    const line = sample.lines.find((l) => l.key === key);
    if (!line || line.amount <= 0) continue;
    const note = line.rateNote.trim();
    if (!note) continue;
    if (!parts.includes(note)) parts.push(note);
  }
  return parts.length > 0 ? parts.join(" + ") : null;
}

/**
 * Active rules that apply to one marketplace connection, in run order.
 * Matches connection-specific rules plus marketplace-level and all-marketplace rules.
 */
export function matchingRulesForConnection(
  rules: RepricingRuleRecord[],
  connection: Pick<MarketplacePricingConnectionInput, "id" | "provider">
): RepricingRuleRecord[] {
  const provider = connection.provider.trim().toLowerCase();
  return rules
    .filter((rule) => {
      if (!rule.is_active) return false;
      if (rule.connection_id) return rule.connection_id === connection.id;
      const marketplace = (rule.marketplace ?? "").trim().toLowerCase();
      return marketplace === "" || marketplace === provider;
    })
    .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
}

export function repricingStrategySummary(rule: RepricingRuleRecord): string {
  const adj = Number(rule.adjustment_value ?? 0);
  switch (rule.strategy) {
    case "match_market":
      return "Match exact-variant market price";
    case "percent_above":
      return `Market + ${adj}%`;
    case "percent_below":
      return `Market − ${adj}%`;
    case "fixed_above":
      return `Market + $${adj.toFixed(2)}`;
    case "fixed_below":
      return `Market − $${adj.toFixed(2)}`;
    case "target_profit":
      return `Target ${rule.target_margin_pct ?? adj}% margin after fees`;
    case "inventory_based":
      return `Stock > ${rule.inventory_threshold ?? 1} → −${rule.inventory_discount_pct ?? adj}%`;
    case "age_based":
      return `−${rule.age_markdown_pct ?? 5}% per ${rule.age_step_days ?? 30} days`;
    case "fixed_price":
      return `Fixed $${Number(rule.fixed_price ?? adj).toFixed(2)}`;
    case "lowest_competitor":
      return `Beat lowest competitor by ${adj}%`;
    case "competitive_average":
      return `Competitor average ${adj >= 0 ? "+" : ""}${adj}%`;
    default:
      return rule.strategy;
  }
}

/**
 * Summarises pricing inputs for each connected marketplace using in-stock inventory:
 * average Estimated Market price, average cost basis, estimated fees, profit, and floor rule.
 */
export function buildMarketplacePricingSummaries(
  connections: MarketplacePricingConnectionInput[],
  inventoryItems: MarketplacePricingInventoryItem[],
  rules: RepricingRuleRecord[]
): MarketplacePricingSummary[] {
  const inStock = inventoryItems.filter((item) => Number(item.quantity ?? 0) > 0);

  const marketPrices: number[] = [];
  for (const item of inStock) {
    const price = positivePrice(getMarketPrice(item));
    if (price !== null) marketPrices.push(price);
  }
  const costs: number[] = [];
  for (const item of inStock) {
    const cost = positivePrice(item.acquisition_cost);
    if (cost !== null) costs.push(cost);
  }

  const referencePrice = average(marketPrices);
  const costBasis = average(costs);

  return connections.map((connection) => {
    const region = (connection.region || "US").toUpperCase();
    const currency = (connection.currency || "USD").toUpperCase();
    const fee = calculateMarketplaceEstimatedFees({
      provider: connection.provider,
      region,
      currency,
      listingPrice: referencePrice,
      sellerTier: connection.sellerTier ?? null,
      connectionOverride: connection.connectionFeeOverride ?? null,
      acquisitionCost: costBasis,
    });
    const feeAvailable =
      fee.status !== "unavailable" && fee.totalEstimatedFees !== null;
    const estimatedFees = feeAvailable ? round2(fee.totalEstimatedFees as number) : null;
    const estimatedProfit =
      referencePrice !== null && costBasis !== null && estimatedFees !== null
        ? round2(referencePrice - estimatedFees - costBasis)
        : null;
    const estimatedMarginPct =
      estimatedProfit !== null && referencePrice !== null && referencePrice > 0
        ? round1((estimatedProfit / referencePrice) * 100)
        : null;

    return {
      connectionId: connection.id,
      provider: connection.provider,
      providerName: connection.providerName,
      label: connection.label,
      status: connection.status,
      region,
      currency,
      referencePrice: referencePrice !== null ? round2(referencePrice) : null,
      costBasis: costBasis !== null ? round2(costBasis) : null,
      pricedItems: marketPrices.length,
      costedItems: costs.length,
      estimatedFees,
      effectiveFeeRatePct: feeAvailable ? fee.effectiveFeeRatePct : null,
      feeStatus: feeAvailable ? "estimated" : "unavailable",
      feeUnavailableReason: feeAvailable ? null : fee.unavailableReason,
      feeRateSummary: describeMarketplaceFeeRates({
        provider: connection.provider,
        region,
        listingPrice: referencePrice,
        sellerTier: connection.sellerTier ?? null,
        connectionFeeOverride: connection.connectionFeeOverride ?? null,
      }),
      feeTierLabel: feeAvailable ? fee.tierLabel : null,
      feeSourceNote: feeAvailable ? fee.sourceNote : null,
      estimatedProfit,
      estimatedMarginPct,
      rule: matchingRulesForConnection(rules, connection)[0] ?? null,
    };
  });
}
