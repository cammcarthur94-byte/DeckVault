import {
  calculateMarketplaceEstimatedFees,
  type EstimatedFeeResult,
  type SellerFeeOverride,
} from "@/lib/marketplaces/fee-schedules";
import {
  MANUAL_OVERRIDE_SKIP_REASON,
  PRICE_UNAVAILABLE_SKIP_REASON,
  positivePrice,
} from "@/lib/pricing/effective-price";

export type RepricingStrategy =
  | "match_market"
  | "percent_above"
  | "percent_below"
  | "fixed_above"
  | "fixed_below"
  | "target_profit"
  | "inventory_based"
  | "age_based"
  | "fixed_price"
  | "lowest_competitor"
  | "competitive_average";

export type RepricingMode = "manual" | "automatic";

export interface RepricingRuleRecord {
  id: string;
  name: string;
  is_active: boolean;
  mode: RepricingMode;
  strategy: RepricingStrategy;
  adjustment_value: number;
  min_price: number | null;
  max_price: number | null;
  min_profit_margin: number | null; // percentage, e.g. 20 = 20%
  max_percent_change: number; // percentage, e.g. 20 = max 20% swing
  stale_price_hours: number;
  game_slug: string | null;
  marketplace: string | null;
  priority?: number | null;
  connection_id?: string | null;
  set_name?: string | null;
  rarity?: string | null;
  finish?: string | null;
  condition?: string | null;
  language?: string | null;
  min_market_value?: number | null;
  max_market_value?: number | null;
  min_quantity?: number | null;
  max_quantity?: number | null;
  min_age_days?: number | null;
  max_age_days?: number | null;
  listing_status?: string | null;
  fixed_price?: number | null;
  target_margin_pct?: number | null;
  inventory_threshold?: number | null;
  inventory_discount_pct?: number | null;
  age_step_days?: number | null;
  age_markdown_pct?: number | null;
  min_confidence?: number | null;
  auto_approval_threshold_pct?: number | null;
  frequency_minutes?: number | null;
  price_source?: string | null;
}

export interface RepricingTargetItem {
  inventoryItemId: string;
  sku: string;
  cardName: string;
  gameSlug: string;
  cardCatalogId: string | null;
  currentListingPrice: number | null;
  acquisitionCost: number | null;
  marketValue: number | null;
  /** Active manual price override. Never auto-repriced unless opted in. */
  manualPrice?: number | null;
  priceStatus?: string | null;
  priceSource: string | null;
  priceRetrievedAt: string | null;
  currency: string;
  marketplace: string | null;
  ambiguousListingMapping?: boolean;
  listingIssue?: string | null;
  listingId?: string | null;
  connectionId?: string | null;
  listingStatus?: string | null;
  setName?: string | null;
  rarity?: string | null;
  finish?: string | null;
  condition?: string | null;
  language?: string | null;
  quantity?: number;
  ageDays?: number | null;
  createdAt?: string | null;
  confidenceScore?: number | null;
  sellerShippingCost?: number;
  otherCosts?: number;
  marketplaceRegion?: string | null;
  sellerTier?: string | null;
  connectionFeeOverride?: SellerFeeOverride | null;
  competitorLowestPrice?: number | null;
  competitorAveragePrice?: number | null;
}

export interface RepricingRecommendation {
  inventoryItemId: string;
  listingId?: string | null;
  connectionId?: string | null;
  provider?: string | null;
  sku?: string;
  cardName?: string | null;
  ruleId: string | null;
  ruleName: string | null;
  mode: RepricingMode;
  strategy?: RepricingStrategy | null;
  previousPrice: number | null;
  marketValue: number | null;
  /** Acquisition cost of the inventory item, shown so the user can judge profit margins. */
  costBasis?: number | null;
  priceDiff: number | null;
  percentDiff: number | null;
  proposedPrice: number | null;
  status:
    | "pending_approval"
    | "ready_auto_apply"
    | "blocked_safeguard"
    | "unchanged";
  blockReason: string | null;
  approvalReason?: string | null;
  marketPriceSource?: string | null;
  marketPriceRetrievedAt?: string | null;
  currency?: string;
  estimatedFees?: number | null;
  estimatedProfit?: number | null;
  estimatedMarginPct?: number | null;
  feeStatus?: "estimated" | "unavailable" | "not_required";
  /** True when the proposed price drops more than 50% from the current price. */
  largeDropWarning?: boolean;
}

export const REPRICING_STRATEGY_LABELS: Record<RepricingStrategy, string> = {
  match_market: "Match Market Price",
  percent_above: "% Above Market",
  percent_below: "% Below Market",
  fixed_above: "$ Above Market",
  fixed_below: "$ Below Market",
  target_profit: "Target Profit Margin",
  inventory_based: "Inventory-Based Markdown",
  age_based: "Age-Based Markdown",
  fixed_price: "Fixed Price",
  lowest_competitor: "Lowest Competitor",
  competitive_average: "Competitive Average",
};

export const REPRICING_STRATEGIES: RepricingStrategy[] = [
  "match_market",
  "percent_below",
  "percent_above",
  "fixed_below",
  "fixed_above",
  "target_profit",
  "inventory_based",
  "age_based",
  "fixed_price",
  "lowest_competitor",
  "competitive_average",
];

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function normalize(value: string | null | undefined): string | null {
  const v = (value ?? "").trim().toLowerCase();
  return v.length > 0 ? v : null;
}

function isPresentRuleFilter(value: string | number | null | undefined): boolean {
  return value !== null && value !== undefined && String(value).trim() !== "";
}

function strategyNeedsMarketPrice(strategy: RepricingStrategy): boolean {
  return strategy !== "fixed_price" && strategy !== "target_profit";
}

function targetProfitPrice(
  item: RepricingTargetItem,
  targetMarginPct: number,
  otherFeeInput: Omit<
    Parameters<typeof calculateMarketplaceEstimatedFees>[0],
    "listingPrice"
  >
): number | null {
  const cost = item.acquisitionCost;
  if (cost === null || cost === undefined || !Number.isFinite(cost) || cost <= 0) {
    return null;
  }
  if (targetMarginPct < 0 || targetMarginPct >= 95) return null;

  let low = 0.01;
  let high = Math.max(1000, cost * 25, cost + 100);
  const profitableAtHigh = () => {
    const fee = calculateMarketplaceEstimatedFees({ ...otherFeeInput, listingPrice: high });
    if (fee.status === "unavailable" || fee.profit.estimatedProfit === null) return false;
    return (fee.profit.estimatedProfit / high) * 100 >= targetMarginPct;
  };
  // Expand once if needed for very high targets/fees.
  for (let i = 0; i < 4 && !profitableAtHigh(); i += 1) {
    high *= 2;
  }
  if (!profitableAtHigh()) return null;

  for (let i = 0; i < 50; i += 1) {
    const mid = (low + high) / 2;
    const fee = calculateMarketplaceEstimatedFees({ ...otherFeeInput, listingPrice: mid });
    if (fee.status === "unavailable" || fee.profit.estimatedProfit === null) {
      return null;
    }
    const margin = (fee.profit.estimatedProfit / mid) * 100;
    if (margin >= targetMarginPct) {
      high = mid;
    } else {
      low = mid;
    }
  }
  // Round up to cents so the target margin is not undercut by rounding.
  return Math.ceil(high * 100) / 100;
}

export function calculateRawProposedPrice(
  marketValue: number,
  strategy: RepricingStrategy,
  adjustmentValue: number
): number {
  let raw = marketValue;
  switch (strategy) {
    case "match_market":
      raw = marketValue;
      break;
    case "percent_above":
      raw = marketValue * (1 + adjustmentValue / 100);
      break;
    case "percent_below":
      raw = marketValue * (1 - adjustmentValue / 100);
      break;
    case "fixed_above":
      raw = marketValue + adjustmentValue;
      break;
    case "fixed_below":
      raw = marketValue - adjustmentValue;
      break;
    case "fixed_price":
    case "target_profit":
      raw = marketValue;
      break;
    case "inventory_based":
    case "age_based":
      raw = marketValue * (1 - Math.min(95, Math.max(0, adjustmentValue)) / 100);
      break;
    case "lowest_competitor":
    case "competitive_average":
      raw = marketValue;
      break;
  }
  return Math.max(0, round2(raw));
}

export function ruleMatchesItem(
  rule: RepricingRuleRecord,
  item: RepricingTargetItem
): boolean {
  if (!rule.is_active) return false;
  if (rule.game_slug && normalize(rule.game_slug) !== normalize(item.gameSlug)) return false;
  if (rule.marketplace && normalize(rule.marketplace) !== normalize(item.marketplace)) {
    return false;
  }
  if (rule.connection_id && rule.connection_id !== item.connectionId) return false;
  if (rule.set_name && normalize(rule.set_name) !== normalize(item.setName)) return false;
  if (rule.rarity && normalize(rule.rarity) !== normalize(item.rarity)) return false;
  if (rule.finish && normalize(rule.finish) !== normalize(item.finish)) return false;
  if (rule.condition && normalize(rule.condition) !== normalize(item.condition)) {
    return false;
  }
  if (rule.language && normalize(rule.language) !== normalize(item.language)) {
    return false;
  }
  if (rule.listing_status && normalize(rule.listing_status) !== normalize(item.listingStatus)) {
    return false;
  }
  if (rule.price_source && normalize(rule.price_source) !== normalize(item.priceSource)) {
    return false;
  }
  if (isPresentRuleFilter(rule.min_market_value)) {
    if (item.marketValue === null || item.marketValue < Number(rule.min_market_value)) {
      return false;
    }
  }
  if (isPresentRuleFilter(rule.max_market_value)) {
    if (item.marketValue === null || item.marketValue > Number(rule.max_market_value)) {
      return false;
    }
  }
  const qty = Number(item.quantity ?? 0);
  if (isPresentRuleFilter(rule.min_quantity) && qty < Number(rule.min_quantity)) {
    return false;
  }
  if (isPresentRuleFilter(rule.max_quantity) && qty > Number(rule.max_quantity)) {
    return false;
  }
  const age = itemAgeDays(item);
  if (isPresentRuleFilter(rule.min_age_days)) {
    if (age === null || age < Number(rule.min_age_days)) return false;
  }
  if (isPresentRuleFilter(rule.max_age_days)) {
    if (age === null || age > Number(rule.max_age_days)) return false;
  }
  return true;
}

function itemAgeDays(item: RepricingTargetItem, now: Date = new Date()): number | null {
  if (typeof item.ageDays === "number" && Number.isFinite(item.ageDays)) {
    return Math.max(0, item.ageDays);
  }
  if (item.createdAt) {
    const created = new Date(item.createdAt).getTime();
    if (Number.isFinite(created)) {
      return Math.max(0, (now.getTime() - created) / (1000 * 60 * 60 * 24));
    }
  }
  return null;
}

function feeInputFor(
  item: RepricingTargetItem,
  price: number
): Parameters<typeof calculateMarketplaceEstimatedFees>[0] {
  return {
    provider: item.marketplace,
    region: item.marketplaceRegion ?? "US",
    currency: item.currency || "USD",
    listingPrice: price,
    sellerTier: item.sellerTier ?? null,
    connectionOverride: item.connectionFeeOverride ?? null,
    acquisitionCost: item.acquisitionCost,
    sellerPaidShipping: item.sellerShippingCost ?? 0,
    otherCosts: item.otherCosts ?? 0,
  };
}

function isLargeDrop(
  previousPrice: number | null,
  proposedPrice: number | null
): boolean {
  if (previousPrice === null || proposedPrice === null) return false;
  if (previousPrice <= 0 || proposedPrice <= 0) return false;
  return (previousPrice - proposedPrice) / previousPrice > 0.5;
}

function withProfitFields(
  base: RepricingRecommendation,
  fee: EstimatedFeeResult | null,
  feeStatus: "estimated" | "unavailable" | "not_required"
): RepricingRecommendation {
  return {
    ...base,
    feeStatus,
    largeDropWarning: isLargeDrop(base.previousPrice, base.proposedPrice),
    estimatedFees: fee && fee.status !== "unavailable" ? fee.totalEstimatedFees : null,
    estimatedProfit: fee && fee.status !== "unavailable" ? fee.profit.estimatedProfit : null,
    estimatedMarginPct: fee && fee.status !== "unavailable" ? fee.profit.estimatedMarginPct : null,
  };
}

export function evaluateRepricingForItem(
  item: RepricingTargetItem,
  rules: RepricingRuleRecord[],
  now: Date = new Date(),
  options: { emergencyPaused?: boolean; includeManualPrices?: boolean } = {}
): RepricingRecommendation {
  const manualPrice = positivePrice(item.manualPrice);
  const effectiveMarketValue = manualPrice ?? positivePrice(item.marketValue);
  const priceDiff =
    item.currentListingPrice !== null && effectiveMarketValue !== null
      ? round2(item.currentListingPrice - effectiveMarketValue)
      : null;

  const percentDiff =
    priceDiff !== null && effectiveMarketValue && effectiveMarketValue > 0
      ? Number(((priceDiff / effectiveMarketValue) * 100).toFixed(1))
      : null;

  const base: RepricingRecommendation = {
    inventoryItemId: item.inventoryItemId,
    listingId: item.listingId ?? null,
    connectionId: item.connectionId ?? null,
    provider: item.marketplace,
    sku: item.sku,
    cardName: item.cardName,
    ruleId: null,
    ruleName: null,
    mode: "manual",
    strategy: null,
    previousPrice: item.currentListingPrice,
    marketValue: effectiveMarketValue,
    costBasis: item.acquisitionCost ?? null,
    priceDiff,
    percentDiff,
    proposedPrice: null,
    status: "unchanged",
    blockReason: null,
    approvalReason: null,
    largeDropWarning: false,
    marketPriceSource: item.priceSource,
    marketPriceRetrievedAt: item.priceRetrievedAt,
    currency: item.currency || "USD",
  };

  const matchingRule = [...rules]
    .filter((r) => ruleMatchesItem(r, item))
    .sort(
      (a, b) =>
        Number(a.priority ?? 100) - Number(b.priority ?? 100) ||
        a.name.localeCompare(b.name)
    )[0];

  if (!matchingRule) return base;

  const blocked = (
    reason: string,
    proposedPrice: number | null = null,
    fee: EstimatedFeeResult | null = null,
    feeStatus: "estimated" | "unavailable" | "not_required" = "not_required"
  ): RepricingRecommendation =>
    withProfitFields(
      {
        ...base,
        ruleId: matchingRule.id,
        ruleName: matchingRule.name,
        mode: matchingRule.mode,
        strategy: matchingRule.strategy,
        proposedPrice,
        status: "blocked_safeguard",
        blockReason: reason,
      },
      fee,
      feeStatus
    );

  const ruleBase: RepricingRecommendation = {
    ...base,
    ruleId: matchingRule.id,
    ruleName: matchingRule.name,
    mode: matchingRule.mode,
    strategy: matchingRule.strategy,
  };

  // Safeguard 0a: Manual price overrides are never auto-queued unless opted in.
  if (manualPrice !== null && !options.includeManualPrices) {
    return blocked(MANUAL_OVERRIDE_SKIP_REASON);
  }

  // Safeguard 0b: Never create a proposal from a missing or non-positive price.
  if (effectiveMarketValue === null) {
    return blocked(PRICE_UNAVAILABLE_SKIP_REASON);
  }

  if (matchingRule.mode === "automatic" && options.emergencyPaused) {
    return withProfitFields(
      {
        ...ruleBase,
        status: "blocked_safeguard",
        blockReason: "Blocked: automatic repricing is paused (emergency pause active).",
      },
      null,
      "not_required"
    );
  }

  // Safeguard 1: Uncertain card identity (no verified catalog link)
  if (!item.cardCatalogId) {
    return blocked("Blocked: card identity is unverified (no canonical catalog ID).");
  }

  // Safeguard 2: Listing identity / support / ambiguous mapping
  if (item.listingIssue) {
    return blocked(`Blocked: ${item.listingIssue}`);
  }
  if (item.ambiguousListingMapping) {
    return blocked("Blocked: ambiguous marketplace listing mapping detected.");
  }

  // Safeguard 3: Confidence threshold
  const confidence =
    typeof item.confidenceScore === "number"
      ? item.confidenceScore
      : item.cardCatalogId
        ? 100
        : 0;
  if (
    matchingRule.min_confidence !== null &&
    matchingRule.min_confidence !== undefined &&
    confidence < Number(matchingRule.min_confidence)
  ) {
    return blocked(
      `Blocked: identification confidence (${confidence.toFixed(0)}%) is below the rule threshold (${Number(matchingRule.min_confidence).toFixed(0)}%).`
    );
  }

  const needsMarketPrice = strategyNeedsMarketPrice(matchingRule.strategy);

  // Safeguard 4: Missing or non-positive effective price data
  if (needsMarketPrice && effectiveMarketValue === null) {
    return blocked(PRICE_UNAVAILABLE_SKIP_REASON);
  }

  // Safeguard 5: Market data freshness (required for strategies that use a reference price)
  if (needsMarketPrice && manualPrice === null) {
    if (!item.priceRetrievedAt) {
      return blocked("Blocked: market price timestamp is unavailable; freshness cannot be verified.");
    }
    const retrievedMs = new Date(item.priceRetrievedAt).getTime();
    if (!Number.isFinite(retrievedMs)) {
      return blocked("Blocked: market price timestamp is invalid; freshness cannot be verified.");
    }
    const ageHours = (now.getTime() - retrievedMs) / (1000 * 60 * 60);
    if (ageHours > matchingRule.stale_price_hours) {
      return blocked(
        `Blocked: market price is outdated (${Math.round(ageHours)}h old > ${matchingRule.stale_price_hours}h limit).`
      );
    }
  }

  // Strategy calculation
  const adjustment = Number(matchingRule.adjustment_value || 0);
  let proposed: number | null = null;
  const marketValue = effectiveMarketValue as number;

  switch (matchingRule.strategy) {
    case "match_market":
    case "percent_above":
    case "percent_below":
    case "fixed_above":
    case "fixed_below": {
      proposed = calculateRawProposedPrice(
        marketValue,
        matchingRule.strategy,
        adjustment
      );
      break;
    }
    case "fixed_price": {
      const fixed = matchingRule.fixed_price ?? (adjustment > 0 ? adjustment : null);
      if (fixed === null || fixed === undefined || !Number.isFinite(Number(fixed)) || Number(fixed) <= 0) {
        return blocked("Blocked: fixed price is not configured for this rule.");
      }
      proposed = round2(Number(fixed));
      break;
    }
    case "target_profit": {
      const margin = matchingRule.target_margin_pct ?? (adjustment > 0 ? adjustment : null);
      if (margin === null || margin === undefined || Number(margin) <= 0) {
        return blocked("Blocked: target profit margin is not configured for this rule.");
      }
      if (item.acquisitionCost === null || item.acquisitionCost <= 0) {
        return blocked("Blocked: acquisition cost unavailable; target profit cannot be calculated.");
      }
      const feeInput = feeInputFor(item, 0);
      proposed = targetProfitPrice(item, Number(margin), feeInput);
      if (proposed === null) {
        return blocked("Blocked: fee information unavailable; target profit cannot be verified.");
      }
      break;
    }
    case "inventory_based": {
      const threshold = matchingRule.inventory_threshold ?? 1;
      const discount = matchingRule.inventory_discount_pct ?? adjustment;
      const qty = Number(item.quantity ?? 0);
      const effectiveDiscount = qty > threshold ? Math.min(95, Math.max(0, Number(discount))) : 0;
      proposed = round2(marketValue * (1 - effectiveDiscount / 100));
      break;
    }
    case "age_based": {
      const age = itemAgeDays(item, now);
      if (age === null) {
        return blocked("Blocked: inventory age is unavailable; age-based pricing cannot be calculated.");
      }
      const stepDays = Math.max(1, Number(matchingRule.age_step_days ?? 30));
      const markdown = Math.max(0, Number(matchingRule.age_markdown_pct ?? 5));
      const cap = adjustment > 0 ? Math.min(95, adjustment) : 90;
      const steps = Math.floor(age / stepDays);
      const discount = Math.min(cap, steps * markdown);
      proposed = round2(marketValue * (1 - discount / 100));
      break;
    }
    case "lowest_competitor": {
      const competitor = item.competitorLowestPrice;
      if (competitor === null || competitor === undefined || !Number.isFinite(competitor) || competitor <= 0) {
        return blocked("Blocked: reliable lowest-competitor pricing data is unavailable.");
      }
      const beatPct = Math.min(95, Math.max(0, adjustment));
      proposed = round2(competitor * (1 - beatPct / 100));
      break;
    }
    case "competitive_average": {
      const average = item.competitorAveragePrice;
      if (average === null || average === undefined || !Number.isFinite(average) || average <= 0) {
        return blocked("Blocked: reliable comparable-listing average data is unavailable.");
      }
      proposed = round2(average * (1 + adjustment / 100));
      break;
    }
  }

  if (proposed === null || !Number.isFinite(proposed) || proposed <= 0) {
    return blocked(PRICE_UNAVAILABLE_SKIP_REASON);
  }
  proposed = round2(proposed);

  // Safeguard 6a: Price floor
  if (matchingRule.min_price !== null && matchingRule.min_price !== undefined && proposed < matchingRule.min_price) {
    return blocked(
      `Blocked: proposed price ($${proposed.toFixed(2)}) violates price floor ($${Number(matchingRule.min_price).toFixed(2)}).`,
      proposed
    );
  }

  // Safeguard 6b: Price ceiling
  if (matchingRule.max_price !== null && matchingRule.max_price !== undefined && proposed > matchingRule.max_price) {
    return blocked(
      `Blocked: proposed price ($${proposed.toFixed(2)}) exceeds price ceiling ($${Number(matchingRule.max_price).toFixed(2)}).`,
      proposed
    );
  }

  // Fee-aware profit estimate
  const minMarginConfigured =
    matchingRule.min_profit_margin !== null && matchingRule.min_profit_margin !== undefined;
  const profitRequired =
    minMarginConfigured || matchingRule.strategy === "target_profit";
  const fee = calculateMarketplaceEstimatedFees(feeInputFor(item, proposed));
  const feeAvailable = fee.status !== "unavailable" && fee.profit.estimatedProfit !== null;
  const feeStatus: "estimated" | "unavailable" = feeAvailable ? "estimated" : "unavailable";

  if (profitRequired) {
    if (item.acquisitionCost === null || item.acquisitionCost === undefined || item.acquisitionCost <= 0) {
      return blocked(
        "Blocked: acquisition cost unavailable; profit safeguards cannot be verified.",
        proposed,
        fee,
        feeStatus
      );
    }
    if (!feeAvailable || fee.profit.estimatedProfit === null || fee.profit.estimatedMarginPct === null) {
      return blocked(
        `Blocked: fee information unavailable; profit safeguards cannot be verified (${fee.unavailableReason ?? "fee schedule unavailable"}).`,
        proposed,
        fee,
        feeStatus
      );
    }
    if (minMarginConfigured && fee.profit.estimatedMarginPct < Number(matchingRule.min_profit_margin)) {
      return blocked(
        `Blocked: proposed price ($${proposed.toFixed(2)}) yields ${fee.profit.estimatedMarginPct.toFixed(1)}% estimated margin after fees, below minimum profit margin (${matchingRule.min_profit_margin}%).`,
        proposed,
        fee,
        feeStatus
      );
    }
  }

  // Safeguard 6c: Maximum percentage change in a single repricing pass
  let pctChange = 0;
  if (
    item.currentListingPrice !== null &&
    item.currentListingPrice > 0 &&
    matchingRule.max_percent_change > 0
  ) {
    pctChange = Math.abs(
      ((proposed - item.currentListingPrice) / item.currentListingPrice) * 100
    );
    if (pctChange > matchingRule.max_percent_change) {
      return blocked(
        `Blocked: price swing (${pctChange.toFixed(1)}%) exceeds max allowed change (${matchingRule.max_percent_change}%).`,
        proposed,
        fee,
        feeStatus
      );
    }
  }

  if (
    item.currentListingPrice !== null &&
    Math.abs(proposed - item.currentListingPrice) < 0.01
  ) {
    return withProfitFields(
      {
        ...ruleBase,
        proposedPrice: proposed,
        status: "unchanged",
        blockReason: null,
      },
      feeAvailable ? fee : null,
      profitRequired ? feeStatus : "not_required"
    );
  }

  const approvalThreshold = matchingRule.auto_approval_threshold_pct;
  if (
    matchingRule.mode === "automatic" &&
    approvalThreshold !== null &&
    approvalThreshold !== undefined &&
    pctChange > Number(approvalThreshold)
  ) {
    return withProfitFields(
      {
        ...ruleBase,
        proposedPrice: proposed,
        status: "pending_approval",
        blockReason: null,
        approvalReason: `Manual approval required: price change (${pctChange.toFixed(1)}%) exceeds the automatic approval threshold (${approvalThreshold}%).`,
      },
      feeAvailable ? fee : null,
      profitRequired ? feeStatus : "not_required"
    );
  }

  return withProfitFields(
    {
      ...ruleBase,
      proposedPrice: proposed,
      status:
        matchingRule.mode === "automatic"
          ? "ready_auto_apply"
          : "pending_approval",
      blockReason: null,
    },
    feeAvailable ? fee : null,
    profitRequired ? feeStatus : "not_required"
  );
}
