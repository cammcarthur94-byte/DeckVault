/**
 * Listing Studio Smart Pricing & Marketplace Fee Engine (Phase 6).
 *
 * Reuses DeckLedger's pricing strategies and adds:
 * - Marketplace-specific fee estimation (percent + fixed payment fee)
 * - Target net profit margin pricing
 * - Minimum price floor protection
 * - Review guardrails when market price or finish is uncertain
 */

import {
  calculateMarketplaceEstimatedFees,
  getFeeScheduleForProvider,
} from "@/lib/marketplaces/fee-schedules";

export type StudioPricingStrategy =
  | "match_market"
  | "percent_markup"
  | "percent_discount"
  | "fixed_markup"
  | "fixed_discount"
  | "profit_margin";

export interface StudioPricingRule {
  strategy: StudioPricingStrategy;
  /** Percentage (e.g. 10 = 10%) or fixed currency amount (e.g. 1.50) or target profit margin % */
  adjustmentValue: number;
  /** Optional minimum listing price floor (e.g. $0.99) */
  minPrice: number | null;
  /** Optional psychological rounding (e.g. .99) */
  roundToCents?: "none" | "99" | "95";
}

export interface MarketplaceFeeSchedule {
  provider: string;
  percentFee: number; // e.g., 0.1325 = 13.25%
  fixedFee: number; // e.g., 0.30 = $0.30
  label: string;
}

export const MARKETPLACE_FEE_SCHEDULES: Record<string, MarketplaceFeeSchedule> = {
  ebay: {
    provider: "ebay",
    percentFee: 0.1325,
    fixedFee: 0.3,
    label: "eBay (~13.25% + $0.30)",
  },
  tcgplayer: {
    provider: "tcgplayer",
    percentFee: 0.1275,
    fixedFee: 0.3,
    label: "TCGplayer (~12.75% + $0.30)",
  },
  shopify: {
    provider: "shopify",
    percentFee: 0.029,
    fixedFee: 0.3,
    label: "Shopify (~2.9% + $0.30)",
  },
  whatnot: {
    provider: "whatnot",
    percentFee: 0.109,
    fixedFee: 0.3,
    label: "Whatnot (~8% + 2.9% + $0.30)",
  },
  mana_pool: {
    provider: "mana_pool",
    percentFee: 0.075,
    fixedFee: 0.3,
    label: "Mana Pool (~7.5% + $0.30)",
  },
  misprint: {
    provider: "misprint",
    percentFee: 0.1,
    fixedFee: 0.3,
    label: "Misprint (~10% + $0.30)",
  },
  square: {
    provider: "square",
    percentFee: 0.029,
    fixedFee: 0.3,
    label: "Square (~2.9% + $0.30)",
  },
  wix: {
    provider: "wix",
    percentFee: 0.029,
    fixedFee: 0.3,
    label: "Wix (~2.9% + $0.30)",
  },
  woocommerce: {
    provider: "woocommerce",
    percentFee: 0.029,
    fixedFee: 0.3,
    label: "WooCommerce (~2.9% + $0.30)",
  },
};

export const STUDIO_PRICING_STRATEGY_LABELS: Record<
  StudioPricingStrategy,
  string
> = {
  match_market: "Match Market Price",
  percent_markup: "% Markup Above Market",
  percent_discount: "% Discount Below Market",
  fixed_markup: "$ Fixed Markup",
  fixed_discount: "$ Fixed Discount",
  profit_margin: "Target Net Profit Margin %",
};

export function getMarketplaceFeeSchedule(
  provider?: string | null
): MarketplaceFeeSchedule {
  const key = (provider || "ebay").toLowerCase();
  const verified = getFeeScheduleForProvider(key);
  if (verified && verified.verifiedScheduleAvailable) {
    const tier = verified.tiers[verified.defaultTier];
    if (tier) {
      const combinedPct = (tier.commissionRatePct + tier.paymentProcessingPct) / 100;
      return {
        provider: key,
        percentFee: combinedPct,
        fixedFee: tier.fixedTransactionFee,
        label: tier.label,
      };
    }
  }
  return (
    MARKETPLACE_FEE_SCHEDULES[key] ?? {
      provider: key,
      percentFee: 0.1,
      fixedFee: 0.3,
      label: "Standard (~10% + $0.30)",
    }
  );
}

export interface ProfitBreakdown {
  listingPrice: number;
  estimatedFees: number;
  acquisitionCost: number | null;
  netProceeds: number;
  netProfit: number | null;
  marginPercent: number | null;
}

export function calculateMarketplaceProfit(
  listingPrice: number,
  provider: string | null | undefined,
  acquisitionCost: number | null | undefined
): ProfitBreakdown {
  const safePrice = Math.max(0, Number(listingPrice) || 0);
  const est = calculateMarketplaceEstimatedFees({
    provider: provider || "ebay",
    listingPrice: safePrice,
    acquisitionCost,
  });
  if (est.totalEstimatedFees !== null) {
    return {
      listingPrice: Number(safePrice.toFixed(2)),
      estimatedFees: est.totalEstimatedFees,
      acquisitionCost: est.profit.acquisitionCost,
      netProceeds: est.profit.estimatedNetProceeds ?? 0,
      netProfit: est.profit.estimatedProfit,
      marginPercent: est.profit.estimatedMarginPct,
    };
  }
  const fee = getMarketplaceFeeSchedule(provider);
  const estimatedFees =
    safePrice > 0
      ? Number((safePrice * fee.percentFee + fee.fixedFee).toFixed(2))
      : 0;
  const netProceeds = Number(Math.max(0, safePrice - estimatedFees).toFixed(2));
  const hasCost =
    acquisitionCost !== null &&
    acquisitionCost !== undefined &&
    Number.isFinite(Number(acquisitionCost));
  const cost = hasCost ? Number(acquisitionCost) : null;
  const netProfit =
    cost !== null ? Number((netProceeds - cost).toFixed(2)) : null;
  const marginPercent =
    netProfit !== null && safePrice > 0
      ? Number(((netProfit / safePrice) * 100).toFixed(1))
      : null;

  return {
    listingPrice: Number(safePrice.toFixed(2)),
    estimatedFees,
    acquisitionCost: cost,
    netProceeds,
    netProfit,
    marginPercent,
  };
}

export interface SmartPriceResult {
  price: number | null;
  needsReview: boolean;
  reviewReason: string | null;
  profit: ProfitBreakdown | null;
}

function applyRounding(
  price: number,
  mode: "none" | "99" | "95" = "none"
): number {
  if (mode === "none" || price <= 0) return Number(price.toFixed(2));
  const whole = Math.floor(price);
  const targetCents = mode === "99" ? 0.99 : 0.95;
  const candidate = whole + targetCents;
  return Number(
    (candidate < price ? whole + 1 + targetCents : candidate).toFixed(2)
  );
}

export function computeSmartListingPrice(params: {
  marketValue: number | null;
  acquisitionCost: number | null;
  provider?: string | null;
  rule: StudioPricingRule;
  hasUncertainFinish?: boolean;
}): SmartPriceResult {
  const { marketValue, acquisitionCost, provider, rule, hasUncertainFinish } =
    params;

  if (hasUncertainFinish) {
    return {
      price: null,
      needsReview: true,
      reviewReason:
        "Finish is unconfirmed — verify variant before applying automated pricing.",
      profit: null,
    };
  }

  const fee = getMarketplaceFeeSchedule(provider);
  let computed: number | null = null;

  if (rule.strategy === "profit_margin") {
    if (
      acquisitionCost === null ||
      acquisitionCost === undefined ||
      !Number.isFinite(acquisitionCost)
    ) {
      return {
        price: null,
        needsReview: true,
        reviewReason:
          "Acquisition cost is required for profit-margin pricing.",
        profit: null,
      };
    }
    const targetMargin = Math.max(0, Math.min(80, rule.adjustmentValue)) / 100;
    const denom = 1 - fee.percentFee - targetMargin;
    if (denom <= 0.05) {
      return {
        price: null,
        needsReview: true,
        reviewReason:
          "Target profit margin plus marketplace fees exceeds 95%.",
        profit: null,
      };
    }
    let effectiveFixedFee = fee.fixedFee;
    computed = (acquisitionCost + effectiveFixedFee) / denom;
    const verifiedSchedule = getFeeScheduleForProvider(provider || "ebay");
    const defaultTier = verifiedSchedule?.tiers[verifiedSchedule.defaultTier];
    if (
      defaultTier?.fixedFeeOverThreshold &&
      computed > defaultTier.fixedFeeOverThreshold.threshold
    ) {
      effectiveFixedFee = defaultTier.fixedFeeOverThreshold.fee;
      computed = (acquisitionCost + effectiveFixedFee) / denom;
    }
  } else {
    if (
      marketValue === null ||
      marketValue === undefined ||
      !Number.isFinite(marketValue) ||
      marketValue <= 0
    ) {
      return {
        price: null,
        needsReview: true,
        reviewReason:
          "Verified market price is unavailable — set listing price manually.",
        profit: null,
      };
    }
    switch (rule.strategy) {
      case "match_market":
        computed = marketValue;
        break;
      case "percent_markup":
        computed = marketValue * (1 + rule.adjustmentValue / 100);
        break;
      case "percent_discount":
        computed = marketValue * (1 - rule.adjustmentValue / 100);
        break;
      case "fixed_markup":
        computed = marketValue + rule.adjustmentValue;
        break;
      case "fixed_discount":
        computed = marketValue - rule.adjustmentValue;
        break;
    }
  }

  if (computed === null || !Number.isFinite(computed)) {
    return {
      price: null,
      needsReview: true,
      reviewReason: "Could not compute listing price.",
      profit: null,
    };
  }

  let finalPrice = Math.max(0.01, Number(computed.toFixed(2)));
  if (rule.roundToCents && rule.roundToCents !== "none") {
    finalPrice = applyRounding(finalPrice, rule.roundToCents);
  }
  if (
    rule.minPrice !== null &&
    rule.minPrice !== undefined &&
    Number.isFinite(rule.minPrice) &&
    finalPrice < rule.minPrice
  ) {
    finalPrice = Number(rule.minPrice.toFixed(2));
  }

  const profit = calculateMarketplaceProfit(
    finalPrice,
    provider,
    acquisitionCost
  );

  return {
    price: finalPrice,
    needsReview: false,
    reviewReason: null,
    profit,
  };
}
