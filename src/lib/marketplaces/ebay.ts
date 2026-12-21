import { createHash } from "crypto";
import type {
  ListingDraftInput,
  SellingProfilePricingStrategy,
} from "@/lib/marketplaces/types";

export const EBAY_MAX_TITLE_LENGTH = 80;

/**
 * Computes eBay's required SHA-256 challengeResponse for Marketplace Account
 * Deletion / Closure endpoint verification:
 * SHA256(challengeCode + verificationToken + endpointUrl)
 */
export function computeEbayChallengeResponse(
  challengeCode: string,
  verificationToken: string,
  endpointUrl: string
): string {
  return createHash("sha256")
    .update(challengeCode)
    .update(verificationToken)
    .update(endpointUrl)
    .digest("hex");
}

export interface EbayMarketplaceInfo {
  regionCode: string;
  marketplaceId: string;
  currency: string;
  contentLanguage: string;
  label: string;
  sellerHubPoliciesUrl: string;
}

export const EBAY_MARKETPLACES: readonly EbayMarketplaceInfo[] = [
  {
    regionCode: "US",
    marketplaceId: "EBAY_US",
    currency: "USD",
    contentLanguage: "en-US",
    label: "eBay United States (EBAY_US · USD)",
    sellerHubPoliciesUrl: "https://www.ebay.com/bp/manage",
  },
  {
    regionCode: "CA",
    marketplaceId: "EBAY_CA",
    currency: "CAD",
    contentLanguage: "en-CA",
    label: "eBay Canada (EBAY_CA · CAD)",
    sellerHubPoliciesUrl: "https://www.ebay.ca/bp/manage",
  },
  {
    regionCode: "GB",
    marketplaceId: "EBAY_GB",
    currency: "GBP",
    contentLanguage: "en-GB",
    label: "eBay United Kingdom (EBAY_GB · GBP)",
    sellerHubPoliciesUrl: "https://www.ebay.co.uk/bp/manage",
  },
  {
    regionCode: "DE",
    marketplaceId: "EBAY_DE",
    currency: "EUR",
    contentLanguage: "de-DE",
    label: "eBay Germany (EBAY_DE · EUR)",
    sellerHubPoliciesUrl: "https://www.ebay.de/bp/manage",
  },
  {
    regionCode: "AU",
    marketplaceId: "EBAY_AU",
    currency: "AUD",
    contentLanguage: "en-AU",
    label: "eBay Australia (EBAY_AU · AUD)",
    sellerHubPoliciesUrl: "https://www.ebay.com.au/bp/manage",
  },
] as const;

export function getEbayMarketplaceInfo(
  marketplaceOrRegion: string | null | undefined
): EbayMarketplaceInfo {
  const key = (marketplaceOrRegion || "EBAY_US").trim().toUpperCase();
  return (
    EBAY_MARKETPLACES.find(
      (m) => m.marketplaceId === key || m.regionCode === key
    ) ?? EBAY_MARKETPLACES[0]
  );
}

export interface EbayConfigStatus {
  isConfigured: boolean;
  environment: "sandbox" | "production";
  authBaseUrl: string;
  apiBaseUrl: string;
  clientId: string | null;
  ruName: string | null;
}

export function getEbayConfig(): EbayConfigStatus {
  const envRaw = (process.env.EBAY_ENV || "sandbox").trim().toLowerCase();
  const environment = envRaw === "production" ? "production" : "sandbox";
  const clientId = process.env.EBAY_CLIENT_ID?.trim() || null;
  const clientSecret = process.env.EBAY_CLIENT_SECRET?.trim() || null;
  const ruName = process.env.EBAY_RU_NAME?.trim() || null;

  return {
    isConfigured: Boolean(clientId && clientSecret && ruName),
    environment,
    authBaseUrl:
      environment === "production"
        ? "https://auth.ebay.com/oauth2/authorize"
        : "https://auth.sandbox.ebay.com/oauth2/authorize",
    apiBaseUrl:
      environment === "production"
        ? "https://api.ebay.com"
        : "https://api.sandbox.ebay.com",
    clientId,
    ruName,
  };
}

/**
 * Official eBay OAuth 2.0 scopes:
 * - sell.account: read, create, and update seller Fulfillment, Return, and Payment policies
 * - sell.inventory: manage inventory locations, inventory items, and offers
 * - sell.fulfillment: retrieve orders and update fulfillment status
 * - commerce.identity.readonly: verify connected seller username & account identity
 */
export const EBAY_OAUTH_SCOPES_LIST = [
  "https://api.ebay.com/oauth/api_scope",
  "https://api.ebay.com/oauth/api_scope/sell.inventory",
  "https://api.ebay.com/oauth/api_scope/sell.account",
  "https://api.ebay.com/oauth/api_scope/sell.fulfillment",
  "https://api.ebay.com/oauth/api_scope/commerce.identity.readonly",
] as const;

export const EBAY_ITEM_DRAFT_SCOPE =
  "https://api.ebay.com/oauth/api_scope/sell.item.draft";

export const EBAY_OAUTH_SCOPES = EBAY_OAUTH_SCOPES_LIST.join(" ");

export function isEbayItemDraftScopeEnabled(): boolean {
  return (process.env.EBAY_ENABLE_ITEM_DRAFT_SCOPE || "").trim().toLowerCase() === "true";
}

export function getEbayOAuthScopes(): string {
  if (isEbayItemDraftScopeEnabled()) {
    return [...EBAY_OAUTH_SCOPES_LIST, EBAY_ITEM_DRAFT_SCOPE].join(" ");
  }
  return EBAY_OAUTH_SCOPES;
}

export function getEbayCategoryId(gameSlug: string): string {
  // Official eBay Trading Card leaf categories
  if (gameSlug === "sports") return "261328"; // Sports Trading Card Singles
  return "183454"; // CCG Individual Cards
}

export function getEbayGameAspectName(gameSlug: string): string {
  const map: Record<string, string> = {
    pokemon: "Pokémon TCG",
    mtg: "Magic: The Gathering",
    yugioh: "Yu-Gi-Oh! TCG",
    lorcana: "Disney Lorcana TCG",
    "one-piece": "One Piece CCG",
    "star-wars-unlimited": "Star Wars: Unlimited",
    "flesh-and-blood": "Flesh and Blood TCG",
    digimon: "Digimon CCG",
    "dragon-ball-super": "Dragon Ball Super Card Game",
    sports: "Sports Trading Cards",
  };
  return map[gameSlug] || gameSlug;
}

/**
 * Official eBay Trading Card Condition descriptors (Category 183454 / 261328).
 * Ungraded cards use LIKE_NEW + condition descriptor 40001..40004 or USED_EXCELLENT.
 */
export function mapConditionToEbayInventoryCondition(condition: string): {
  condition: "LIKE_NEW" | "USED_EXCELLENT" | "USED_VERY_GOOD" | "USED_GOOD" | "USED_ACCEPTABLE";
  descriptorId: string;
  descriptorLabel: string;
} {
  switch (condition) {
    case "near_mint":
      return {
        condition: "LIKE_NEW",
        descriptorId: "400010",
        descriptorLabel: "Near Mint or Better",
      };
    case "lightly_played":
      return {
        condition: "USED_EXCELLENT",
        descriptorId: "400015",
        descriptorLabel: "Lightly Played (Excellent)",
      };
    case "moderately_played":
      return {
        condition: "USED_VERY_GOOD",
        descriptorId: "400016",
        descriptorLabel: "Moderately Played (Very Good)",
      };
    case "heavily_played":
      return {
        condition: "USED_GOOD",
        descriptorId: "400017",
        descriptorLabel: "Heavily Played (Poor)",
      };
    case "damaged":
    default:
      return {
        condition: "USED_ACCEPTABLE",
        descriptorId: "400017",
        descriptorLabel: "Damaged / Poor",
      };
  }
}

export function computeProfilePrice(params: {
  strategy: SellingProfilePricingStrategy;
  adjustment: number;
  floorPrice: number | null;
  listingPrice: number | null;
  marketValue: number | null;
}): number {
  const baseListing =
    params.listingPrice !== null && params.listingPrice > 0
      ? params.listingPrice
      : null;
  const baseMarket =
    params.marketValue !== null && params.marketValue > 0
      ? params.marketValue
      : null;

  let computed = 0;
  switch (params.strategy) {
    case "use_listing_price":
      computed = baseListing ?? baseMarket ?? 0;
      break;
    case "match_market":
      computed = baseMarket ?? baseListing ?? 0;
      break;
    case "percent_above": {
      const base = baseMarket ?? baseListing ?? 0;
      computed = base * (1 + params.adjustment / 100);
      break;
    }
    case "percent_below": {
      const base = baseMarket ?? baseListing ?? 0;
      computed = base * Math.max(0, 1 - params.adjustment / 100);
      break;
    }
    case "fixed_above": {
      const base = baseMarket ?? baseListing ?? 0;
      computed = base + params.adjustment;
      break;
    }
    case "fixed_below": {
      const base = baseMarket ?? baseListing ?? 0;
      computed = Math.max(0, base - params.adjustment);
      break;
    }
  }

  if (params.floorPrice !== null && params.floorPrice > 0 && computed > 0) {
    computed = Math.max(computed, params.floorPrice);
  }

  return Number(computed.toFixed(2));
}

const CONDITION_SHORT: Record<string, string> = {
  near_mint: "NM",
  lightly_played: "LP",
  moderately_played: "MP",
  heavily_played: "HP",
  damaged: "DMG",
};

const CONDITION_FULL: Record<string, string> = {
  near_mint: "Near Mint",
  lightly_played: "Lightly Played",
  moderately_played: "Moderately Played",
  heavily_played: "Heavily Played",
  damaged: "Damaged",
};

export function generateEbayListingTitle(input: ListingDraftInput): string {
  const parts = [
    input.cardName.trim(),
    input.cardNumber?.trim() ? `#${input.cardNumber.trim()}` : null,
    input.setName?.trim() || null,
    input.finish?.trim() &&
    input.finish.toLowerCase() !== "non-foil" &&
    input.finish.toLowerCase() !== "normal"
      ? input.finish.trim()
      : null,
    CONDITION_SHORT[input.condition] || "NM",
  ].filter((p): p is string => Boolean(p));

  const joined = parts.join(" ");
  if (joined.length <= EBAY_MAX_TITLE_LENGTH) return joined;
  return joined.slice(0, EBAY_MAX_TITLE_LENGTH - 1).trimEnd();
}

export function generateEbayListingDescription(
  input: ListingDraftInput
): string {
  const condFull = CONDITION_FULL[input.condition] || input.condition;
  const lines = [
    `Card: ${input.cardName}`,
    input.setName ? `Set: ${input.setName}` : null,
    input.cardNumber ? `Card Number: ${input.cardNumber}` : null,
    input.rarity ? `Rarity: ${input.rarity}` : null,
    input.finish ? `Finish: ${input.finish}` : null,
    input.language ? `Language: ${input.language.toUpperCase()}` : null,
    `Condition: ${condFull}`,
    `SKU: ${input.sku}`,
  ].filter(Boolean);

  return lines.join("\n");
}

function escapeCsv(val: unknown): string {
  const s = val === null || val === undefined ? "" : String(val);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

const EBAY_SITE_CSV_META: Record<
  string,
  { siteId: string; country: string; currency: string }
> = {
  US: { siteId: "US", country: "US", currency: "USD" },
  EBAY_US: { siteId: "US", country: "US", currency: "USD" },
  CA: { siteId: "Canada", country: "CA", currency: "CAD" },
  EBAY_CA: { siteId: "Canada", country: "CA", currency: "CAD" },
  GB: { siteId: "UK", country: "GB", currency: "GBP" },
  EBAY_GB: { siteId: "UK", country: "GB", currency: "GBP" },
  DE: { siteId: "Germany", country: "DE", currency: "EUR" },
  EBAY_DE: { siteId: "Germany", country: "DE", currency: "EUR" },
  AU: { siteId: "Australia", country: "AU", currency: "AUD" },
  EBAY_AU: { siteId: "Australia", country: "AU", currency: "AUD" },
};

/**
 * Approved Seller Hub / File Exchange CSV export for eBay.
 * Supports both "Add" (live listing upload) and "Draft" (uploads directly into
 * Seller Hub -> Listings -> Drafts via Seller Hub -> Reports -> Uploads).
 */
export function exportListingsToMarketplaceCsv(
  listings: Array<{
    sku: string;
    title: string;
    listing_price: number;
    currency: string;
    quantity: number;
    game_slug?: string;
    condition?: string;
    description?: string;
    image_url?: string | null;
  }>,
  options?: {
    action?: "Add" | "Draft";
    region?: string | null;
  }
): string {
  const action = options?.action ?? "Add";
  const regionKey = (options?.region || "US").trim().toUpperCase();
  const siteMeta = EBAY_SITE_CSV_META[regionKey] ?? EBAY_SITE_CSV_META.US;

  const headers = [
    `Action(SiteID=${siteMeta.siteId}|Country=${siteMeta.country}|Currency=${siteMeta.currency}|Version=1193)`,
    "CustomLabel",
    "Category",
    "Title",
    "ConditionID",
    "StartPrice",
    "Quantity",
    "Format",
    "PicURL",
    "Description",
  ];

  const rows = listings.map((l) =>
    [
      action,
      l.sku,
      getEbayCategoryId(l.game_slug || "pokemon"),
      l.title,
      "4000", // Ungraded Trading Card
      l.listing_price.toFixed(2),
      l.quantity,
      "FixedPrice",
      l.image_url || "",
      l.description || l.title,
    ]
      .map(escapeCsv)
      .join(",")
  );

  return [headers.join(","), ...rows].join("\n");
}
