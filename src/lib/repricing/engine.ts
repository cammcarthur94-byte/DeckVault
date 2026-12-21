export type RepricingStrategy =
  | "match_market"
  | "percent_above"
  | "percent_below"
  | "fixed_above"
  | "fixed_below";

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
  priceSource: string | null;
  priceRetrievedAt: string | null;
  currency: string;
  marketplace: string | null;
  ambiguousListingMapping?: boolean;
}

export interface RepricingRecommendation {
  inventoryItemId: string;
  ruleId: string | null;
  ruleName: string | null;
  mode: RepricingMode;
  previousPrice: number | null;
  marketValue: number | null;
  priceDiff: number | null;
  percentDiff: number | null;
  proposedPrice: number | null;
  status: "pending_approval" | "ready_auto_apply" | "blocked_safeguard" | "unchanged";
  blockReason: string | null;
}

export const REPRICING_STRATEGY_LABELS: Record<RepricingStrategy, string> = {
  match_market: "Match Market Price",
  percent_above: "% Above Market",
  percent_below: "% Below Market",
  fixed_above: "$ Above Market",
  fixed_below: "$ Below Market",
};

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
  }
  return Math.max(0, Number(raw.toFixed(2)));
}

export function evaluateRepricingForItem(
  item: RepricingTargetItem,
  rules: RepricingRuleRecord[],
  now: Date = new Date()
): RepricingRecommendation {
  const priceDiff =
    item.currentListingPrice !== null && item.marketValue !== null
      ? Number((item.currentListingPrice - item.marketValue).toFixed(2))
      : null;

  const percentDiff =
    priceDiff !== null && item.marketValue && item.marketValue > 0
      ? Number(((priceDiff / item.marketValue) * 100).toFixed(1))
      : null;

  // Match first active rule that applies to this item's game & marketplace
  const matchingRule = rules.find((r) => {
    if (!r.is_active) return false;
    if (r.game_slug && r.game_slug !== item.gameSlug) return false;
    if (r.marketplace && item.marketplace && r.marketplace !== item.marketplace) {
      return false;
    }
    return true;
  });

  if (!matchingRule) {
    return {
      inventoryItemId: item.inventoryItemId,
      ruleId: null,
      ruleName: null,
      mode: "manual",
      previousPrice: item.currentListingPrice,
      marketValue: item.marketValue,
      priceDiff,
      percentDiff,
      proposedPrice: null,
      status: "unchanged",
      blockReason: null,
    };
  }

  // Safeguard 1: Uncertain card identity (no verified catalog link)
  if (!item.cardCatalogId) {
    return {
      inventoryItemId: item.inventoryItemId,
      ruleId: matchingRule.id,
      ruleName: matchingRule.name,
      mode: matchingRule.mode,
      previousPrice: item.currentListingPrice,
      marketValue: item.marketValue,
      priceDiff,
      percentDiff,
      proposedPrice: null,
      status: "blocked_safeguard",
      blockReason: "Blocked: card identity is unverified (no canonical catalog ID).",
    };
  }

  // Safeguard 2: Missing market price data
  if (item.marketValue === null || Number.isNaN(item.marketValue)) {
    return {
      inventoryItemId: item.inventoryItemId,
      ruleId: matchingRule.id,
      ruleName: matchingRule.name,
      mode: matchingRule.mode,
      previousPrice: item.currentListingPrice,
      marketValue: null,
      priceDiff: null,
      percentDiff: null,
      proposedPrice: null,
      status: "blocked_safeguard",
      blockReason: "Blocked: verified market price data is unavailable.",
    };
  }

  // Safeguard 3: Ambiguous listing mapping
  if (item.ambiguousListingMapping) {
    return {
      inventoryItemId: item.inventoryItemId,
      ruleId: matchingRule.id,
      ruleName: matchingRule.name,
      mode: matchingRule.mode,
      previousPrice: item.currentListingPrice,
      marketValue: item.marketValue,
      priceDiff,
      percentDiff,
      proposedPrice: null,
      status: "blocked_safeguard",
      blockReason: "Blocked: ambiguous marketplace listing mapping detected.",
    };
  }

  // Safeguard 4: Outdated market price
  if (item.priceRetrievedAt) {
    const ageMs = now.getTime() - new Date(item.priceRetrievedAt).getTime();
    const ageHours = ageMs / (1000 * 60 * 60);
    if (ageHours > matchingRule.stale_price_hours) {
      return {
        inventoryItemId: item.inventoryItemId,
        ruleId: matchingRule.id,
        ruleName: matchingRule.name,
        mode: matchingRule.mode,
        previousPrice: item.currentListingPrice,
        marketValue: item.marketValue,
        priceDiff,
        percentDiff,
        proposedPrice: null,
        status: "blocked_safeguard",
        blockReason: `Blocked: market price is outdated (${Math.round(ageHours)}h old > ${matchingRule.stale_price_hours}h limit).`,
      };
    }
  }

  const proposed = calculateRawProposedPrice(
    item.marketValue,
    matchingRule.strategy,
    Number(matchingRule.adjustment_value || 0)
  );

  // Safeguard 5a: Price floor
  if (matchingRule.min_price !== null && proposed < matchingRule.min_price) {
    return {
      inventoryItemId: item.inventoryItemId,
      ruleId: matchingRule.id,
      ruleName: matchingRule.name,
      mode: matchingRule.mode,
      previousPrice: item.currentListingPrice,
      marketValue: item.marketValue,
      priceDiff,
      percentDiff,
      proposedPrice: proposed,
      status: "blocked_safeguard",
      blockReason: `Blocked: proposed price ($${proposed.toFixed(2)}) violates price floor ($${Number(matchingRule.min_price).toFixed(2)}).`,
    };
  }

  // Safeguard 5b: Price ceiling
  if (matchingRule.max_price !== null && proposed > matchingRule.max_price) {
    return {
      inventoryItemId: item.inventoryItemId,
      ruleId: matchingRule.id,
      ruleName: matchingRule.name,
      mode: matchingRule.mode,
      previousPrice: item.currentListingPrice,
      marketValue: item.marketValue,
      priceDiff,
      percentDiff,
      proposedPrice: proposed,
      status: "blocked_safeguard",
      blockReason: `Blocked: proposed price ($${proposed.toFixed(2)}) exceeds price ceiling ($${Number(matchingRule.max_price).toFixed(2)}).`,
    };
  }

  // Safeguard 5c: Minimum profit margin over acquisition cost
  if (
    matchingRule.min_profit_margin !== null &&
    item.acquisitionCost !== null &&
    item.acquisitionCost > 0
  ) {
    const minRequiredPrice = Number(
      (item.acquisitionCost * (1 + matchingRule.min_profit_margin / 100)).toFixed(2)
    );
    if (proposed < minRequiredPrice) {
      return {
        inventoryItemId: item.inventoryItemId,
        ruleId: matchingRule.id,
        ruleName: matchingRule.name,
        mode: matchingRule.mode,
        previousPrice: item.currentListingPrice,
        marketValue: item.marketValue,
        priceDiff,
        percentDiff,
        proposedPrice: proposed,
        status: "blocked_safeguard",
        blockReason: `Blocked: proposed price ($${proposed.toFixed(2)}) falls below minimum profit margin (${matchingRule.min_profit_margin}% => $${minRequiredPrice.toFixed(2)}).`,
      };
    }
  }

  // Safeguard 5d: Maximum percentage change in a single repricing pass
  if (
    item.currentListingPrice !== null &&
    item.currentListingPrice > 0 &&
    matchingRule.max_percent_change > 0
  ) {
    const pctChange = Math.abs(
      ((proposed - item.currentListingPrice) / item.currentListingPrice) * 100
    );
    if (pctChange > matchingRule.max_percent_change) {
      return {
        inventoryItemId: item.inventoryItemId,
        ruleId: matchingRule.id,
        ruleName: matchingRule.name,
        mode: matchingRule.mode,
        previousPrice: item.currentListingPrice,
        marketValue: item.marketValue,
        priceDiff,
        percentDiff,
        proposedPrice: proposed,
        status: "blocked_safeguard",
        blockReason: `Blocked: price swing (${pctChange.toFixed(1)}%) exceeds max allowed change (${matchingRule.max_percent_change}%).`,
      };
    }
  }

  if (
    item.currentListingPrice !== null &&
    Math.abs(proposed - item.currentListingPrice) < 0.01
  ) {
    return {
      inventoryItemId: item.inventoryItemId,
      ruleId: matchingRule.id,
      ruleName: matchingRule.name,
      mode: matchingRule.mode,
      previousPrice: item.currentListingPrice,
      marketValue: item.marketValue,
      priceDiff,
      percentDiff,
      proposedPrice: proposed,
      status: "unchanged",
      blockReason: null,
    };
  }

  return {
    inventoryItemId: item.inventoryItemId,
    ruleId: matchingRule.id,
    ruleName: matchingRule.name,
    mode: matchingRule.mode,
    previousPrice: item.currentListingPrice,
    marketValue: item.marketValue,
    priceDiff,
    percentDiff,
    proposedPrice: proposed,
    status:
      matchingRule.mode === "automatic"
        ? "ready_auto_apply"
        : "pending_approval",
    blockReason: null,
  };
}
