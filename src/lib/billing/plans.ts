export type PlanKey = "starter" | "pro_seller" | "shop_studio";
export type BillingInterval = "monthly" | "annual";

export interface PlanDefinition {
  key: PlanKey;
  name: string;
  tagline: string;
  monthlyPrice: number;
  annualMonthlyPrice: number;
  annualPrice: number;
  monthlyScanQuota: number;
  inventoryLimit: number | null;
  marketplaceLimit: number | null;
  seatLimit: number;
  popular: boolean;
  ctaLabel: string;
  features: readonly string[];
}

export const TRIAL_PLAN_KEY = "trial";
export const TRIAL_PLAN_NAME = "7-Day Trial";
export const TRIAL_DAYS = 7;
export const TRIAL_SCANS = 50;
export const TRIAL_INVENTORY_LIMIT = 25000;
export const TRIAL_MARKETPLACE_LIMIT = 1;
export const TRIAL_SEAT_LIMIT = 1;

export const TEST_DRIVE_PLAN_KEY = "test_drive";
export const TEST_DRIVE_PACK = {
  key: TEST_DRIVE_PLAN_KEY,
  name: "Test Drive Pack",
  price: 5,
  scans: 250,
  durationDays: 30,
  creditWindowDays: 14,
} as const;

export const ANNUAL_DISCOUNT_PERCENT = 20;

export const PLAN_DEFINITIONS: readonly PlanDefinition[] = [
  {
    key: "starter",
    name: "Starter",
    tagline: "For part-time sellers moving out of spreadsheets.",
    monthlyPrice: 19,
    annualMonthlyPrice: 15.2,
    annualPrice: 182.4,
    monthlyScanQuota: 3000,
    inventoryLimit: 25000,
    marketplaceLimit: 1,
    seatLimit: 1,
    popular: false,
    ctaLabel: "Start 7-Day Trial",
    features: [
      "3,000 high-accuracy AI scans / month",
      "All 12 TCGs & sports cards included (Pokémon, MTG, Yu-Gi-Oh!, Lorcana, One Piece, Sports & more)",
      "Up to 25,000 cards in inventory",
      "1 synced marketplace + ready-to-upload CSV exports (eBay, TCGplayer, Cardmarket)",
      "Mobile photo & QR live phone scanning",
      "Basic sifting rules (flag by value or foil) & bin/box locations",
      "Live market prices with manual overrides & safe pricing guardrails",
    ],
  },
  {
    key: "pro_seller",
    name: "Pro Seller",
    tagline: "For active multi-channel sellers scaling volume.",
    monthlyPrice: 49,
    annualMonthlyPrice: 39.2,
    annualPrice: 470.4,
    monthlyScanQuota: 8000,
    inventoryLimit: null,
    marketplaceLimit: 3,
    seatLimit: 1,
    popular: true,
    ctaLabel: "Start 7-Day Trial",
    features: [
      "8,000 high-accuracy AI scans / month",
      "All 12 TCGs & sports cards included—zero per-game add-ons",
      "Unlimited inventory storage",
      "3 synced marketplaces with automatic oversell protection",
      "Desktop folder batch upload & fast scan queue",
      "Custom multi-rule sifting & bin routing",
      "Auto-generated PDF & CSV pick lists sorted by box location",
      "Rule-based repricing with a manual approval queue (nothing reprices without your okay)",
    ],
  },
  {
    key: "shop_studio",
    name: "Shop / Studio",
    tagline: "For local game stores, high-volume breakers, and teams.",
    monthlyPrice: 99,
    annualMonthlyPrice: 79.2,
    annualPrice: 950.4,
    monthlyScanQuota: 20000,
    inventoryLimit: null,
    marketplaceLimit: null,
    seatLimit: 5,
    popular: false,
    ctaLabel: "Start 7-Day Trial",
    features: [
      "20,000 high-accuracy AI scans / month",
      "All 12 TCGs & sports cards included",
      "Unlimited inventory & unlimited marketplace channels",
      "Up to 5 team seats included",
      "Automated / hardware card scanner support",
      "Multi-station sifting & staff pick lists",
      "Bulk repricing workflows & webhook/API access",
    ],
  },
] as const;

export interface TopUpPack {
  key: string;
  name: string;
  scans: number;
  price: number;
  costPerThousand: number;
  rolloverPolicy: string;
  rollsOver: boolean;
}

export const TOP_UP_PACKS: readonly TopUpPack[] = [
  {
    key: "topup_1000",
    name: "1,000 Extra Scans",
    scans: 1000,
    price: 5,
    costPerThousand: 5,
    rolloverPolicy: "Rolls over while subscribed",
    rollsOver: true,
  },
  {
    key: "topup_5000",
    name: "5,000 Extra Scans",
    scans: 5000,
    price: 19,
    costPerThousand: 3.8,
    rolloverPolicy: "Rolls over while subscribed",
    rollsOver: true,
  },
  {
    key: "topup_15000",
    name: "15,000 Extra Scans",
    scans: 15000,
    price: 45,
    costPerThousand: 3,
    rolloverPolicy: "Rolls over while subscribed",
    rollsOver: true,
  },
];

export function getPlanDefinition(planKey: string): PlanDefinition | null {
  return (
    PLAN_DEFINITIONS.find((plan) => plan.key === planKey.trim().toLowerCase()) ??
    null
  );
}

export function getTopUpPack(packKey: string): TopUpPack | null {
  return TOP_UP_PACKS.find((pack) => pack.key === packKey.trim().toLowerCase()) ?? null;
}

export function isTrialPlan(planKey: string): boolean {
  return planKey.trim().toLowerCase() === TRIAL_PLAN_KEY;
}

export function formatUsd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

export function formatPlanPrice(
  plan: PlanDefinition,
  interval: BillingInterval = "monthly"
): string {
  if (interval === "annual") {
    return `$${plan.annualMonthlyPrice.toFixed(2)}/mo billed annually ($${plan.annualPrice.toFixed(2)}/yr)`;
  }
  return `$${plan.monthlyPrice}/mo`;
}
