/**
 * Central Marketplace Fee Schedule & Estimated Profit Engine.
 *
 * Stores versioned, documented selling fee structures for every marketplace
 * integrated into DeckLedger, supporting:
 * - Selling commissions, payment processing, fixed transaction fees, listing fees,
 *   promotional fees, and shipping/tax fee bases
 * - Seller account tiers and regional rate variations
 * - Per-connection custom fee overrides (no hardcoded universal percentages)
 * - Honest separation of known fees vs. order-dependent assumptions
 * - "unavailable" / "partial" status when verified fee rules or inputs are missing
 * - Unified Estimated Profit calculation without double-counting fees or shipping
 */

export type FeeEstimateStatus = "complete" | "partial" | "unavailable";

export interface SellerFeeOverride {
  tier?: string | null;
  commissionRatePct?: number | null;
  paymentProcessingPct?: number | null;
  fixedTransactionFee?: number | null;
  listingFee?: number | null;
  promotionalFeePct?: number | null;
  otherFixedFee?: number | null;
  buyerPaidShipping?: number | null;
  sellerPaidShipping?: number | null;
  estimatedTaxPct?: number | null;
}

export interface MarketplaceTierSchedule {
  id: string;
  label: string;
  /** Marketplace selling commission percentage (e.g. 13.25 = 13.25%) */
  commissionRatePct: number;
  /** Payment processing percentage (e.g. 2.9 = 2.9%), 0 if bundled into commission */
  paymentProcessingPct: number;
  /** Fixed per-order/transaction fee in the region's currency */
  fixedTransactionFee: number;
  /** Optional higher fixed fee above a threshold (e.g. eBay US $0.40 over $10) */
  fixedFeeOverThreshold?: {
    threshold: number;
    fee: number;
  };
  /** Optional commission cap per item (e.g. TCGplayer $50 cap) */
  commissionCap?: number;
  /** Per-listing insertion fee (0 when within free quota) */
  listingFee: number;
  /** Whether commission applies to buyer-paid shipping */
  commissionAppliesToShipping: boolean;
  /** Whether commission applies to estimated sales tax */
  commissionAppliesToTax: boolean;
  /** Whether payment processing applies to shipping + tax */
  processingAppliesToShippingAndTax: boolean;
}

export interface MarketplaceFeeScheduleDefinition {
  provider: string;
  displayName: string;
  version: string;
  effectiveDate: string;
  sourceNote: string;
  verifiedScheduleAvailable: boolean;
  defaultTier: string;
  tiers: Record<string, MarketplaceTierSchedule>;
  regionalOverrides?: Record<
    string,
    Partial<
      Pick<
        MarketplaceTierSchedule,
        "commissionRatePct" | "paymentProcessingPct" | "fixedTransactionFee" | "fixedFeeOverThreshold"
      >
    >
  >;
  categoryNotes?: string;
}

export const FEE_SCHEDULE_VERSION = "2026.1";

export const VERIFIED_MARKETPLACE_FEE_SCHEDULES: Readonly<
  Record<string, MarketplaceFeeScheduleDefinition>
> = {
  ebay: {
    provider: "ebay",
    displayName: "eBay",
    version: "2026.1-ebay-tcg",
    effectiveDate: "2025-02-14",
    sourceNote:
      "eBay Trading Cards (CCG Individual Cards) final value fee schedule. Fixed fee is $0.30 for orders <= $10 and $0.40 for orders > $10 (US).",
    verifiedScheduleAvailable: true,
    defaultTier: "standard",
    categoryNotes: "Collectible Card Games — Individual Cards",
    tiers: {
      standard: {
        id: "standard",
        label: "Standard Seller (No Store)",
        commissionRatePct: 13.25,
        paymentProcessingPct: 0, // Bundled into eBay Managed Payments FVF
        fixedTransactionFee: 0.3,
        fixedFeeOverThreshold: { threshold: 10, fee: 0.4 },
        listingFee: 0,
        commissionAppliesToShipping: true,
        commissionAppliesToTax: true,
        processingAppliesToShippingAndTax: false,
      },
      store_basic: {
        id: "store_basic",
        label: "eBay Store (Basic / Premium / Anchor)",
        commissionRatePct: 12.35,
        paymentProcessingPct: 0,
        fixedTransactionFee: 0.3,
        fixedFeeOverThreshold: { threshold: 10, fee: 0.4 },
        listingFee: 0,
        commissionAppliesToShipping: true,
        commissionAppliesToTax: true,
        processingAppliesToShippingAndTax: false,
      },
    },
    regionalOverrides: {
      CA: { commissionRatePct: 13.25, fixedTransactionFee: 0.3 },
      GB: {
        commissionRatePct: 12.8,
        fixedTransactionFee: 0.3,
        fixedFeeOverThreshold: undefined,
      },
      DE: {
        commissionRatePct: 11.0,
        fixedTransactionFee: 0.35,
        fixedFeeOverThreshold: undefined,
      },
      AU: {
        commissionRatePct: 13.4,
        fixedTransactionFee: 0.3,
        fixedFeeOverThreshold: undefined,
      },
    },
  },
  tcgplayer: {
    provider: "tcgplayer",
    displayName: "TCGplayer",
    version: "2026.1-tcgplayer",
    effectiveDate: "2025-01-01",
    sourceNote:
      "TCGplayer Marketplace fee schedule: 10.25% commission (capped at $50/item) + 2.5% + $0.30 payment processing.",
    verifiedScheduleAvailable: true,
    defaultTier: "standard",
    categoryNotes: "TCGplayer Marketplace Singles",
    tiers: {
      standard: {
        id: "standard",
        label: "Marketplace Seller (Levels 1–4)",
        commissionRatePct: 10.25,
        paymentProcessingPct: 2.5,
        fixedTransactionFee: 0.3,
        commissionCap: 50,
        listingFee: 0,
        commissionAppliesToShipping: true,
        commissionAppliesToTax: false,
        processingAppliesToShippingAndTax: true,
      },
      pro: {
        id: "pro",
        label: "TCGplayer Pro Seller",
        commissionRatePct: 10.25,
        paymentProcessingPct: 2.5,
        fixedTransactionFee: 0.3,
        commissionCap: 50,
        listingFee: 0,
        commissionAppliesToShipping: true,
        commissionAppliesToTax: false,
        processingAppliesToShippingAndTax: true,
      },
    },
  },
  shopify: {
    provider: "shopify",
    displayName: "Shopify",
    version: "2026.1-shopify",
    effectiveDate: "2025-01-01",
    sourceNote:
      "Shopify Payments online card processing rates (0% platform commission when using Shopify Payments).",
    verifiedScheduleAvailable: true,
    defaultTier: "basic",
    tiers: {
      basic: {
        id: "basic",
        label: "Shopify Basic (2.9% + $0.30)",
        commissionRatePct: 0,
        paymentProcessingPct: 2.9,
        fixedTransactionFee: 0.3,
        listingFee: 0,
        commissionAppliesToShipping: false,
        commissionAppliesToTax: false,
        processingAppliesToShippingAndTax: true,
      },
      grow: {
        id: "grow",
        label: "Shopify Grow (2.7% + $0.30)",
        commissionRatePct: 0,
        paymentProcessingPct: 2.7,
        fixedTransactionFee: 0.3,
        listingFee: 0,
        commissionAppliesToShipping: false,
        commissionAppliesToTax: false,
        processingAppliesToShippingAndTax: true,
      },
      advanced: {
        id: "advanced",
        label: "Shopify Advanced (2.5% + $0.30)",
        commissionRatePct: 0,
        paymentProcessingPct: 2.5,
        fixedTransactionFee: 0.3,
        listingFee: 0,
        commissionAppliesToShipping: false,
        commissionAppliesToTax: false,
        processingAppliesToShippingAndTax: true,
      },
    },
  },
  whatnot: {
    provider: "whatnot",
    displayName: "Whatnot",
    version: "2026.1-whatnot",
    effectiveDate: "2025-01-01",
    sourceNote:
      "Whatnot standard seller fee: 8% commission on item price + 2.9% + $0.30 payment processing on total order.",
    verifiedScheduleAvailable: true,
    defaultTier: "standard",
    tiers: {
      standard: {
        id: "standard",
        label: "Whatnot Standard Seller (8% + 2.9% + $0.30)",
        commissionRatePct: 8.0,
        paymentProcessingPct: 2.9,
        fixedTransactionFee: 0.3,
        listingFee: 0,
        commissionAppliesToShipping: false,
        commissionAppliesToTax: false,
        processingAppliesToShippingAndTax: true,
      },
    },
  },
  mana_pool: {
    provider: "mana_pool",
    displayName: "Mana Pool",
    version: "2026.1-manapool",
    effectiveDate: "2025-01-01",
    sourceNote:
      "Mana Pool seller fee schedule: 5% marketplace commission + 2.9% + $0.30 Stripe payment processing.",
    verifiedScheduleAvailable: true,
    defaultTier: "standard",
    tiers: {
      standard: {
        id: "standard",
        label: "Mana Pool Seller (5% + 2.9% + $0.30)",
        commissionRatePct: 5.0,
        paymentProcessingPct: 2.9,
        fixedTransactionFee: 0.3,
        listingFee: 0,
        commissionAppliesToShipping: true,
        commissionAppliesToTax: false,
        processingAppliesToShippingAndTax: true,
      },
    },
  },
  square: {
    provider: "square",
    displayName: "Square",
    version: "2026.1-square",
    effectiveDate: "2025-01-01",
    sourceNote:
      "Square Online standard card-not-present processing: 2.9% + $0.30 (US Free/Plus) or 2.6% + $0.30 (Premium).",
    verifiedScheduleAvailable: true,
    defaultTier: "standard",
    tiers: {
      standard: {
        id: "standard",
        label: "Square Online Free / Plus (2.9% + $0.30)",
        commissionRatePct: 0,
        paymentProcessingPct: 2.9,
        fixedTransactionFee: 0.3,
        listingFee: 0,
        commissionAppliesToShipping: false,
        commissionAppliesToTax: false,
        processingAppliesToShippingAndTax: true,
      },
      premium: {
        id: "premium",
        label: "Square Online Premium (2.6% + $0.30)",
        commissionRatePct: 0,
        paymentProcessingPct: 2.6,
        fixedTransactionFee: 0.3,
        listingFee: 0,
        commissionAppliesToShipping: false,
        commissionAppliesToTax: false,
        processingAppliesToShippingAndTax: true,
      },
    },
    regionalOverrides: {
      GB: { paymentProcessingPct: 1.9, fixedTransactionFee: 0.25 },
      AU: { paymentProcessingPct: 2.2, fixedTransactionFee: 0 },
    },
  },
  wix: {
    provider: "wix",
    displayName: "Wix",
    version: "2026.1-wix",
    effectiveDate: "2025-01-01",
    sourceNote:
      "Wix Payments US online credit/debit card rate: 2.9% + $0.30 (0% Wix sales commission).",
    verifiedScheduleAvailable: true,
    defaultTier: "standard",
    tiers: {
      standard: {
        id: "standard",
        label: "Wix Payments Standard (2.9% + $0.30)",
        commissionRatePct: 0,
        paymentProcessingPct: 2.9,
        fixedTransactionFee: 0.3,
        listingFee: 0,
        commissionAppliesToShipping: false,
        commissionAppliesToTax: false,
        processingAppliesToShippingAndTax: true,
      },
    },
  },
  woocommerce: {
    provider: "woocommerce",
    displayName: "WooCommerce",
    version: "2026.1-woocommerce",
    effectiveDate: "2025-01-01",
    sourceNote:
      "WooPayments / Stripe US standard online card rate: 2.9% + $0.30 (0% platform commission).",
    verifiedScheduleAvailable: true,
    defaultTier: "standard",
    tiers: {
      standard: {
        id: "standard",
        label: "WooPayments / Stripe US (2.9% + $0.30)",
        commissionRatePct: 0,
        paymentProcessingPct: 2.9,
        fixedTransactionFee: 0.3,
        listingFee: 0,
        commissionAppliesToShipping: false,
        commissionAppliesToTax: false,
        processingAppliesToShippingAndTax: true,
      },
    },
    regionalOverrides: {
      EU: { paymentProcessingPct: 1.5, fixedTransactionFee: 0.25 },
      GB: { paymentProcessingPct: 1.5, fixedTransactionFee: 0.2 },
      AU: { paymentProcessingPct: 1.75, fixedTransactionFee: 0.3 },
    },
  },
  misprint: {
    provider: "misprint",
    displayName: "Misprint",
    version: "2026.1-unverified",
    effectiveDate: "2025-01-01",
    sourceNote:
      "Misprint does not publish a standardized public API fee schedule. Configure custom fee overrides on this connection to estimate fees.",
    verifiedScheduleAvailable: false,
    defaultTier: "standard",
    tiers: {},
  },
  custom_csv: {
    provider: "custom_csv",
    displayName: "Custom CSV",
    version: "2026.1-unverified",
    effectiveDate: "2025-01-01",
    sourceNote:
      "Custom CSV channel requires seller-configured fee rates to estimate fees.",
    verifiedScheduleAvailable: false,
    defaultTier: "standard",
    tiers: {},
  },
};

export interface FeeCalculationInput {
  provider: string | null | undefined;
  region?: string | null;
  currency?: string | null;
  listingPrice: number | null | undefined;
  /** Seller tier key (e.g. "standard", "store_basic", "basic", "grow", "advanced") */
  sellerTier?: string | null;
  /** Optional buyer-paid shipping charged on the order (affects eBay/TCGplayer/Whatnot fees) */
  buyerPaidShipping?: number;
  /** Optional seller-paid shipping cost (used in Estimated Profit, never double-counted as a fee) */
  sellerPaidShipping?: number;
  /** Estimated buyer sales tax % (optional, defaults to 0 with transparent assumption note) */
  estimatedTaxPct?: number;
  /** Promoted Listings / ad rate % (e.g. 2 = 2%) */
  promotionalFeePct?: number;
  /** Number of cards expected in the same order (prorates fixed transaction fee cleanly) */
  itemsInOrder?: number;
  /** Acquisition / COGS for Estimated Profit integration */
  acquisitionCost?: number | null;
  /** Other seller costs (e.g. sleeve/toploader/mailer) */
  otherCosts?: number;
  /** Optional connection-level custom fee overrides from marketplace_connections.settings */
  connectionOverride?: SellerFeeOverride | null;
}

export interface FeeBreakdownLineItem {
  key:
    | "commission"
    | "payment_processing"
    | "fixed_transaction"
    | "listing_fee"
    | "promotional_fee"
    | "other_fee";
  label: string;
  amount: number;
  rateNote: string;
  isAssumption: boolean;
}

export interface EstimatedFeeResult {
  status: FeeEstimateStatus;
  unavailableReason: string | null;
  provider: string;
  displayName: string;
  region: string;
  currency: string;
  scheduleVersion: string;
  effectiveDate: string;
  tierId: string;
  tierLabel: string;
  sourceNote: string;

  /** Individual fee components */
  marketplaceCommission: number;
  paymentProcessingFee: number;
  fixedTransactionFee: number;
  listingFee: number;
  promotionalFee: number;
  otherFees: number;
  totalEstimatedFees: number | null;
  effectiveFeeRatePct: number | null;

  /** Structured breakdown for UI modal */
  lines: FeeBreakdownLineItem[];
  /** Explicit assumptions & order-dependent caveats */
  assumptions: string[];

  /** Integrated Estimated Profit (zero double-counting) */
  profit: {
    expectedSaleRevenue: number;
    estimatedFees: number | null;
    acquisitionCost: number | null;
    sellerPaidShipping: number;
    otherCosts: number;
    estimatedNetProceeds: number | null;
    estimatedProfit: number | null;
    estimatedMarginPct: number | null;
  };
}

function roundMoney(n: number): number {
  return Number((Math.round(n * 100) / 100).toFixed(2));
}

export function extractConnectionFeeOverride(
  settings: Record<string, unknown> | null | undefined
): SellerFeeOverride | null {
  if (!settings || typeof settings !== "object") return null;
  const raw = settings.feeOverride ?? settings.fee_override;
  if (!raw || typeof raw !== "object") return null;
  return raw as SellerFeeOverride;
}

export function getFeeScheduleForProvider(
  provider: string | null | undefined
): MarketplaceFeeScheduleDefinition | null {
  if (!provider) return null;
  return VERIFIED_MARKETPLACE_FEE_SCHEDULES[provider.toLowerCase()] ?? null;
}

export function getAvailableTiersForProvider(
  provider: string | null | undefined
): Array<{ id: string; label: string }> {
  const def = getFeeScheduleForProvider(provider);
  if (!def) return [];
  return Object.values(def.tiers).map((t) => ({ id: t.id, label: t.label }));
}

export function formatCurrencyAmount(
  amount: number,
  currency: string = "USD"
): string {
  const code = (currency || "USD").toUpperCase();
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${code} ${amount.toFixed(2)}`;
  }
}

/**
 * Calculates marketplace-specific estimated selling fees and integrated Estimated Profit
 * for a single listing. Never combines fees across multiple marketplaces.
 */
export function calculateMarketplaceEstimatedFees(
  input: FeeCalculationInput
): EstimatedFeeResult {
  const providerKey = (input.provider || "").trim().toLowerCase();
  const region = (input.region || "US").trim().toUpperCase();
  const currency = (input.currency || "USD").trim().toUpperCase();
  const schedule = getFeeScheduleForProvider(providerKey);
  const override = input.connectionOverride ?? null;

  const listingPrice =
    input.listingPrice !== null &&
    input.listingPrice !== undefined &&
    Number.isFinite(Number(input.listingPrice))
      ? Number(input.listingPrice)
      : null;

  const buyerPaidShipping = Math.max(
    0,
    Number(input.buyerPaidShipping ?? override?.buyerPaidShipping ?? 0) || 0
  );
  const sellerPaidShipping = Math.max(
    0,
    Number(input.sellerPaidShipping ?? override?.sellerPaidShipping ?? 0) || 0
  );
  const otherCosts = Math.max(0, Number(input.otherCosts ?? 0) || 0);
  const estimatedTaxPct = Math.max(
    0,
    Number(input.estimatedTaxPct ?? override?.estimatedTaxPct ?? 0) || 0
  );
  const itemsInOrder = Math.max(1, Math.floor(Number(input.itemsInOrder ?? 1) || 1));
  const acquisitionCost =
    input.acquisitionCost !== null &&
    input.acquisitionCost !== undefined &&
    Number.isFinite(Number(input.acquisitionCost))
      ? Number(input.acquisitionCost)
      : null;

  const makeUnavailable = (reason: string): EstimatedFeeResult => ({
    status: "unavailable",
    unavailableReason: reason,
    provider: providerKey || "unknown",
    displayName: schedule?.displayName ?? (providerKey ? providerKey.toUpperCase() : "Unknown"),
    region,
    currency,
    scheduleVersion: schedule?.version ?? FEE_SCHEDULE_VERSION,
    effectiveDate: schedule?.effectiveDate ?? "2025-01-01",
    tierId: "unknown",
    tierLabel: "Unavailable",
    sourceNote: schedule?.sourceNote ?? "No verified fee schedule configured.",
    marketplaceCommission: 0,
    paymentProcessingFee: 0,
    fixedTransactionFee: 0,
    listingFee: 0,
    promotionalFee: 0,
    otherFees: 0,
    totalEstimatedFees: null,
    effectiveFeeRatePct: null,
    lines: [],
    assumptions: [reason],
    profit: {
      expectedSaleRevenue: listingPrice ? roundMoney(listingPrice + buyerPaidShipping) : 0,
      estimatedFees: null,
      acquisitionCost,
      sellerPaidShipping,
      otherCosts,
      estimatedNetProceeds: null,
      estimatedProfit: null,
      estimatedMarginPct: null,
    },
  });

  if (!providerKey) {
    return makeUnavailable("Marketplace is not assigned to this listing.");
  }

  if (listingPrice === null || listingPrice <= 0) {
    return makeUnavailable("Set a listing price greater than $0.00 to estimate fees.");
  }

  const hasCustomRates =
    override !== null &&
    (override.commissionRatePct !== undefined ||
      override.paymentProcessingPct !== undefined ||
      override.fixedTransactionFee !== undefined);

  if (!schedule || (!schedule.verifiedScheduleAvailable && !hasCustomRates)) {
    return makeUnavailable(
      schedule?.sourceNote ??
        `No verified fee schedule is available for "${providerKey}".`
    );
  }

  const requestedTier = input.sellerTier || override?.tier || schedule.defaultTier;
  const baseTier: MarketplaceTierSchedule =
    schedule.tiers[requestedTier] ??
    schedule.tiers[schedule.defaultTier] ?? {
      id: "custom",
      label: "Custom Seller Override",
      commissionRatePct: 0,
      paymentProcessingPct: 0,
      fixedTransactionFee: 0,
      listingFee: 0,
      commissionAppliesToShipping: false,
      commissionAppliesToTax: false,
      processingAppliesToShippingAndTax: false,
    };

  const regionOverride = schedule.regionalOverrides?.[region];

  const commissionRatePct =
    override?.commissionRatePct !== undefined && override.commissionRatePct !== null
      ? Number(override.commissionRatePct)
      : (regionOverride?.commissionRatePct ?? baseTier.commissionRatePct);

  const paymentProcessingPct =
    override?.paymentProcessingPct !== undefined &&
    override.paymentProcessingPct !== null
      ? Number(override.paymentProcessingPct)
      : (regionOverride?.paymentProcessingPct ?? baseTier.paymentProcessingPct);

  const fixedOverThreshold =
    regionOverride && "fixedFeeOverThreshold" in regionOverride
      ? regionOverride.fixedFeeOverThreshold
      : baseTier.fixedFeeOverThreshold;

  const baseFixedFee =
    override?.fixedTransactionFee !== undefined &&
    override.fixedTransactionFee !== null
      ? Number(override.fixedTransactionFee)
      : (regionOverride?.fixedTransactionFee ?? baseTier.fixedTransactionFee);

  const promotionalFeePct = Math.max(
    0,
    Number(input.promotionalFeePct ?? override?.promotionalFeePct ?? 0) || 0
  );
  const listingFee = Math.max(
    0,
    Number(override?.listingFee ?? baseTier.listingFee ?? 0) || 0
  );
  const otherFees = Math.max(0, Number(override?.otherFixedFee ?? 0) || 0);

  const estimatedTaxAmount = roundMoney(
    (listingPrice + buyerPaidShipping) * (estimatedTaxPct / 100)
  );
  const expectedSaleRevenue = roundMoney(listingPrice + buyerPaidShipping);
  const totalOrderAmount = roundMoney(expectedSaleRevenue + estimatedTaxAmount);

  // 1. Marketplace commission
  const commissionBasis =
    listingPrice +
    (baseTier.commissionAppliesToShipping ? buyerPaidShipping : 0) +
    (baseTier.commissionAppliesToTax ? estimatedTaxAmount : 0);
  let marketplaceCommission = roundMoney(
    commissionBasis * (commissionRatePct / 100)
  );
  if (
    baseTier.commissionCap !== undefined &&
    marketplaceCommission > baseTier.commissionCap
  ) {
    marketplaceCommission = baseTier.commissionCap;
  }

  // 2. Payment processing fee
  const processingBasis = baseTier.processingAppliesToShippingAndTax
    ? totalOrderAmount
    : listingPrice;
  const paymentProcessingFee = roundMoney(
    processingBasis * (paymentProcessingPct / 100)
  );

  // 3. Fixed transaction fee (prorated across itemsInOrder when > 1)
  const rawOrderFixedFee =
    fixedOverThreshold && totalOrderAmount > fixedOverThreshold.threshold
      ? fixedOverThreshold.fee
      : baseFixedFee;
  const fixedTransactionFee = roundMoney(rawOrderFixedFee / itemsInOrder);

  // 4. Promotional fee
  const promotionalFee = roundMoney(
    totalOrderAmount * (promotionalFeePct / 100)
  );

  const totalEstimatedFees = roundMoney(
    marketplaceCommission +
      paymentProcessingFee +
      fixedTransactionFee +
      listingFee +
      promotionalFee +
      otherFees
  );

  const effectiveFeeRatePct =
    expectedSaleRevenue > 0
      ? Number(((totalEstimatedFees / expectedSaleRevenue) * 100).toFixed(2))
      : 0;

  const lines: FeeBreakdownLineItem[] = [
    {
      key: "commission",
      label: "Marketplace Commission",
      amount: marketplaceCommission,
      rateNote:
        commissionRatePct > 0
          ? `${commissionRatePct}%${baseTier.commissionCap ? ` (max ${formatCurrencyAmount(baseTier.commissionCap, currency)})` : ""}`
          : "0% (Direct Storefront)",
      isAssumption: false,
    },
    {
      key: "payment_processing",
      label: "Payment Processing Fee",
      amount: paymentProcessingFee,
      rateNote:
        paymentProcessingPct > 0
          ? `${paymentProcessingPct}%`
          : providerKey === "ebay"
            ? "Included in Final Value Fee"
            : "0%",
      isAssumption: false,
    },
    {
      key: "fixed_transaction",
      label: "Fixed Transaction Fee",
      amount: fixedTransactionFee,
      rateNote:
        itemsInOrder > 1
          ? `${formatCurrencyAmount(rawOrderFixedFee, currency)} ÷ ${itemsInOrder} items in order`
          : `${formatCurrencyAmount(rawOrderFixedFee, currency)} per order`,
      isAssumption: itemsInOrder === 1,
    },
    {
      key: "listing_fee",
      label: "Listing / Insertion Fee",
      amount: listingFee,
      rateNote: listingFee > 0 ? "Configured per listing" : "Assumes free quota",
      isAssumption: listingFee === 0,
    },
    {
      key: "promotional_fee",
      label: "Promotional / Ad Fee",
      amount: promotionalFee,
      rateNote: promotionalFeePct > 0 ? `${promotionalFeePct}% ad rate` : "None configured (0%)",
      isAssumption: promotionalFeePct === 0,
    },
  ];

  if (otherFees > 0) {
    lines.push({
      key: "other_fee",
      label: "Other Applicable Fees",
      amount: otherFees,
      rateNote: "Custom connection override",
      isAssumption: false,
    });
  }

  const assumptions: string[] = [];
  if (itemsInOrder === 1) {
    assumptions.push(
      "Assumes single-item order (fixed per-order transaction fee is shared when buyers purchase multiple cards together)."
    );
  }
  if (
    (baseTier.commissionAppliesToTax || baseTier.processingAppliesToShippingAndTax) &&
    estimatedTaxPct === 0
  ) {
    assumptions.push(
      "Buyer sales tax depends on buyer destination and is excluded (0%) until checkout."
    );
  }
  if (
    (baseTier.commissionAppliesToShipping || baseTier.processingAppliesToShippingAndTax) &&
    buyerPaidShipping === 0
  ) {
    assumptions.push(
      "Assumes $0.00 buyer-paid shipping; fees will increase slightly if shipping is charged to the buyer."
    );
  }
  if (providerKey === "ebay" && !input.sellerTier && !override?.tier) {
    assumptions.push(
      "Assumes Standard Seller (no eBay Store subscription). Switch tier if you subscribe to an eBay Store."
    );
  }

  // Integrated Estimated Profit (zero double-counting of fees or shipping):
  // Estimated Profit = Expected Sale Revenue - Estimated Fees - Acquisition Cost - Seller-Paid Shipping - Other Costs
  const estimatedNetProceeds = roundMoney(expectedSaleRevenue - totalEstimatedFees);
  const estimatedProfit =
    acquisitionCost !== null
      ? roundMoney(
          expectedSaleRevenue -
            totalEstimatedFees -
            acquisitionCost -
            sellerPaidShipping -
            otherCosts
        )
      : null;
  const estimatedMarginPct =
    estimatedProfit !== null && expectedSaleRevenue > 0
      ? Number(((estimatedProfit / expectedSaleRevenue) * 100).toFixed(1))
      : null;

  const status: FeeEstimateStatus =
    !schedule.verifiedScheduleAvailable && hasCustomRates ? "partial" : "complete";

  return {
    status,
    unavailableReason: null,
    provider: providerKey,
    displayName: schedule.displayName,
    region,
    currency,
    scheduleVersion: schedule.version,
    effectiveDate: schedule.effectiveDate,
    tierId: baseTier.id,
    tierLabel: hasCustomRates ? `${baseTier.label} (Custom Override)` : baseTier.label,
    sourceNote: schedule.sourceNote,
    marketplaceCommission,
    paymentProcessingFee,
    fixedTransactionFee,
    listingFee,
    promotionalFee,
    otherFees,
    totalEstimatedFees,
    effectiveFeeRatePct,
    lines,
    assumptions,
    profit: {
      expectedSaleRevenue,
      estimatedFees: totalEstimatedFees,
      acquisitionCost,
      sellerPaidShipping,
      otherCosts,
      estimatedNetProceeds,
      estimatedProfit,
      estimatedMarginPct,
    },
  };
}
