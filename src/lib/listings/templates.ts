/**
 * Saved Listing Studio Templates & Automatic Listing Generator (Phases 4 & 5).
 *
 * Builds directly on top of DeckLedger's existing marketplace template engine
 * (`src/lib/marketplaces/listing-templates.ts`) so sellers can save reusable
 * templates by game, marketplace, condition, and listing type, and generate
 * accurate, policy-compliant titles and descriptions without inventing attributes.
 */

import {
  formatReadableFinish,
  formatReadableRarity,
  renderMarketplaceListingTemplate,
  type CanonicalCardForTemplate,
} from "@/lib/marketplaces/listing-templates";
import type { StudioPricingStrategy } from "@/lib/listings/pricing";

export type StudioListingType = "fixed_price" | "auction" | "storefront";
export type StudioImagePreference = "scanned_first" | "catalog_first" | "both";

export interface SavedListingTemplate {
  id: string;
  name: string;
  gameSlug: string; // "all" or specific game slug
  marketplace: string; // "all" or provider ("ebay", "shopify", etc.)
  condition: string; // "all" or "near_mint", etc.
  listingType: StudioListingType;
  titlePattern: string;
  descriptionTemplate: string;
  pricingStrategy: StudioPricingStrategy;
  pricingAdjustment: number;
  minPrice: number | null;
  shippingNote: string;
  returnPolicy: string;
  categoryHint: string;
  imagePreference: StudioImagePreference;
  isDefault?: boolean;
  createdAt?: string;
}

export const BUILTIN_STUDIO_TEMPLATES: readonly SavedListingTemplate[] = [
  {
    id: "builtin_ebay_singles",
    name: "eBay TCG Singles (80-Char SEO)",
    gameSlug: "all",
    marketplace: "ebay",
    condition: "all",
    listingType: "fixed_price",
    titlePattern:
      "{gameShort} {setName} {cardName} {cardNumber} {rarity} {finishShort} {conditionShort}",
    descriptionTemplate:
      "Authentic {game} trading card single. Condition: {condition}. {shippingNote} {returnPolicy}",
    pricingStrategy: "match_market",
    pricingAdjustment: 0,
    minPrice: 0.99,
    shippingNote:
      "Ships in penny sleeve and rigid top loader inside a protective mailer.",
    returnPolicy: "30-day returns accepted if item arrives damaged or not as described.",
    categoryHint: "CCG Individual Cards",
    imagePreference: "scanned_first",
    isDefault: true,
  },
  {
    id: "builtin_shopify_storefront",
    name: "Shopify / Storefront Singles (+5% Market)",
    gameSlug: "all",
    marketplace: "shopify",
    condition: "all",
    listingType: "storefront",
    titlePattern:
      "{cardName} {cardNumber} - {setName} ({finishShort}) - {condition}",
    descriptionTemplate:
      "{cardName} from {setName}. Verified condition: {condition}. {shippingNote}",
    pricingStrategy: "percent_markup",
    pricingAdjustment: 5,
    minPrice: 0.5,
    shippingNote:
      "Ships securely in a penny sleeve and top loader with tracked delivery options.",
    returnPolicy: "Returns accepted within 14 days in original condition.",
    categoryHint: "Trading Card Singles",
    imagePreference: "catalog_first",
    isDefault: true,
  },
  {
    id: "builtin_high_value_collector",
    name: "High-Value Collector Singles (+10%)",
    gameSlug: "all",
    marketplace: "all",
    condition: "near_mint",
    listingType: "fixed_price",
    titlePattern:
      "{cardName} #{cardNumber} | {setName} | {rarity} {finishShort} | {condition}",
    descriptionTemplate:
      "Collector-grade {cardName} ({setName} #{cardNumber}). {shippingNote} {returnPolicy}",
    pricingStrategy: "percent_markup",
    pricingAdjustment: 10,
    minPrice: 5.0,
    shippingNote:
      "100% authentic. Ships in penny sleeve, top loader, team bag, and bubble mailer with tracking.",
    returnPolicy: "Insured delivery; 30-day return guarantee.",
    categoryHint: "High-Value Singles",
    imagePreference: "both",
    isDefault: true,
  },
  {
    id: "builtin_quick_move_bulk",
    name: "Quick-Move Bulk Singles (-5% Market)",
    gameSlug: "all",
    marketplace: "all",
    condition: "all",
    listingType: "fixed_price",
    titlePattern: "{cardName} {cardNumber} ({setName}) - {conditionShort}",
    descriptionTemplate:
      "Verified {game} single: {cardName}. Condition: {condition}. {shippingNote}",
    pricingStrategy: "percent_discount",
    pricingAdjustment: 5,
    minPrice: 0.99,
    shippingNote: "Ships in sleeve + top loader. Combined shipping on multi-card orders.",
    returnPolicy: "Standard 30-day return policy.",
    categoryHint: "Trading Card Singles",
    imagePreference: "catalog_first",
    isDefault: true,
  },
] as const;

const MARKETPLACE_TITLE_LIMITS: Record<string, number> = {
  ebay: 80,
  whatnot: 100,
  shopify: 255,
  square: 255,
  wix: 200,
  woocommerce: 255,
  tcgplayer: 160,
  mana_pool: 160,
  misprint: 160,
};

export function getMarketplaceTitleLimit(provider?: string | null): number {
  const key = (provider || "ebay").toLowerCase();
  return MARKETPLACE_TITLE_LIMITS[key] ?? 120;
}

export interface GeneratedStudioListing {
  title: string;
  description: string;
  descriptionHtml: string;
  tags: string[];
  imageUrls: string[];
  titleLimit: number;
  wasTruncated: boolean;
}

/**
 * Generates accurate, marketplace-compliant listing copy from verified card fields.
 * Never invents missing attributes (omits blank tokens and cleans separators).
 */
export function generateListingFromTemplate(
  card: CanonicalCardForTemplate & {
    scannedImageUrl?: string | null;
    catalogImageUrl?: string | null;
    imageUrl?: string | null;
  },
  provider: string,
  template?: SavedListingTemplate | null
): GeneratedStudioListing {
  const titleLimit = getMarketplaceTitleLimit(provider);
  const baseMarketplace: "shopify" | "ebay" =
    provider === "ebay" ? "ebay" : "shopify";

  const rendered = renderMarketplaceListingTemplate(card, baseMarketplace, {
    customTitlePattern: template?.titlePattern || undefined,
    shippingNote: template?.shippingNote || undefined,
  });

  const rawTitle = rendered.title.trim();
  const wasTruncated = rawTitle.length > titleLimit;
  const title = rawTitle.slice(0, titleLimit).trim();

  const finishInfo = formatReadableFinish(card.finish);
  const rarityInfo = formatReadableRarity(card.rarity);
  const condLabel = card.condition
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());

  const tokens: Record<string, string> = {
    cardName: card.card_name || "",
    setName: card.set_name || "",
    cardNumber: card.card_number || "",
    rarity: rarityInfo,
    finish: finishInfo.isStandard ? "Non-Foil" : finishInfo.full,
    finishShort: finishInfo.short,
    condition: condLabel,
    game: card.game_slug.toUpperCase(),
    sku: card.sku || "",
    shippingNote: template?.shippingNote?.trim() || "",
    returnPolicy: template?.returnPolicy?.trim() || "",
  };

  let plainDesc = (template?.descriptionTemplate || "").trim();
  if (plainDesc) {
    for (const [k, v] of Object.entries(tokens)) {
      plainDesc = plainDesc.replace(new RegExp(`\\{${k}\\}`, "g"), v);
    }
    plainDesc = plainDesc
      .replace(/\(\s*\)/g, "")
      .replace(/\s+#(?=\s|$)/g, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  } else {
    plainDesc = rendered.seoDescription;
  }

  // Resolve image preference without inventing URLs
  const scanned = card.scannedImageUrl || card.imageUrl || null;
  const catalog = card.catalogImageUrl || null;
  const pref = template?.imagePreference ?? "scanned_first";
  const imageUrls: string[] = [];

  if (pref === "scanned_first") {
    if (scanned) imageUrls.push(scanned);
    else if (catalog) imageUrls.push(catalog);
  } else if (pref === "catalog_first") {
    if (catalog) imageUrls.push(catalog);
    else if (scanned) imageUrls.push(scanned);
  } else {
    if (scanned) imageUrls.push(scanned);
    if (catalog && catalog !== scanned) imageUrls.push(catalog);
  }

  return {
    title,
    description: plainDesc,
    descriptionHtml: rendered.descriptionHtml,
    tags: rendered.tags,
    imageUrls,
    titleLimit,
    wasTruncated,
  };
}

/**
 * Picks the best matching saved template for a given card & marketplace.
 */
export function selectBestTemplateForCard(
  templates: readonly SavedListingTemplate[],
  card: { game_slug: string; condition: string },
  marketplace: string
): SavedListingTemplate | null {
  let best: SavedListingTemplate | null = null;
  let bestScore = -1;

  for (const tpl of templates) {
    if (tpl.gameSlug !== "all" && tpl.gameSlug !== card.game_slug) continue;
    if (tpl.marketplace !== "all" && tpl.marketplace !== marketplace) continue;
    if (tpl.condition !== "all" && tpl.condition !== card.condition) continue;

    let score = 0;
    if (tpl.gameSlug === card.game_slug) score += 4;
    if (tpl.marketplace === marketplace) score += 3;
    if (tpl.condition === card.condition) score += 2;
    if (!tpl.isDefault) score += 1; // prefer user-created templates on ties

    if (score > bestScore) {
      bestScore = score;
      best = tpl;
    }
  }

  return best;
}
