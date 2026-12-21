import {
  renderMarketplaceListingTemplate,
  type CustomListingTemplateOverrides,
} from "@/lib/marketplaces/listing-templates";

export const WHATNOT_API_BASE_URL =
  "https://api.whatnot.com/seller-api/rest/v2";

/**
 * Official Whatnot product-taxonomy category IDs
 * (from https://github.com/Whatnot-Inc/product-taxonomy/blob/main/data/taxonomy.json)
 */
const WHATNOT_CATEGORY_IDS: Record<string, string> = {
  pokemon: "2", // Pokémon Cards
  sports: "3", // Sports Cards
  yugioh: "8", // Yu-Gi-Oh! Cards
  mtg: "9", // Magic: The Gathering
  "dragon-ball-super": "12", // Dragon Ball Cards
  digimon: "94", // Digimon Cards
  "flesh-and-blood": "154", // Flesh & Blood
  naruto: "311", // Naruto Cards
  "star-wars-unlimited": "467", // Star Wars Cards
  "one-piece": "567", // One Piece Cards
  lorcana: "2013", // Lorcana
};

export function getWhatnotCategoryId(gameSlug: string): string {
  return WHATNOT_CATEGORY_IDS[gameSlug] ?? "149"; // 149 = Trading Card Games
}

export interface DeckLedgerCardForWhatnot {
  id: string;
  sku: string;
  card_name: string;
  game_slug: string;
  set_name: string | null;
  set_code?: string | null;
  card_number: string | null;
  rarity: string | null;
  finish: string | null;
  printing?: string | null;
  edition?: string | null;
  language: string;
  condition: string;
  quantity: number;
  reserved_quantity: number;
  listing_price: number | null;
  estimated_market_value: number | null;
  currency: string;
  image_url?: string | null;
}

export interface WhatnotProductPayload {
  title: string;
  description: string;
  sku: string;
  categoryId: string;
  price: number;
  priceAmount: string;
  currency: string;
  quantity: number;
  condition: string;
  imageUrls: string[];
}

const CONDITION_LABELS: Record<string, string> = {
  near_mint: "Near Mint",
  lightly_played: "Lightly Played",
  moderately_played: "Moderately Played",
  heavily_played: "Heavily Played",
  damaged: "Damaged",
};

export function buildWhatnotProductPayload(
  item: DeckLedgerCardForWhatnot,
  options?: {
    overridePrice?: number | null;
    templateOverrides?: CustomListingTemplateOverrides | null;
  }
): WhatnotProductPayload {
  const rendered = renderMarketplaceListingTemplate(
    item,
    "shopify",
    options?.templateOverrides
  );

  const resolvedPrice =
    options?.overridePrice !== undefined && options?.overridePrice !== null
      ? options.overridePrice
      : item.listing_price !== null
        ? Number(item.listing_price)
        : item.estimated_market_value !== null
          ? Number(item.estimated_market_value)
          : 0;

  // Whatnot Seller API requires variant prices in whole currency units (min $1)
  const rawPrice = Math.max(0, Number.isFinite(resolvedPrice) ? resolvedPrice : 0);
  const safePrice = Math.max(1, Math.round(rawPrice));
  const quantity = Math.max(
    0,
    Number(item.quantity ?? 0) - Number(item.reserved_quantity ?? 0)
  );

  const plainDesc = rendered.descriptionHtml
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2000);

  const publicImageUrls =
    item.image_url && item.image_url.startsWith("https://")
      ? [item.image_url]
      : [];

  return {
    title: rendered.title.slice(0, 850),
    description: plainDesc || rendered.title,
    sku: item.sku,
    categoryId: getWhatnotCategoryId(item.game_slug),
    price: safePrice,
    priceAmount: String(safePrice),
    currency: (item.currency || "USD").toUpperCase(),
    quantity,
    condition: CONDITION_LABELS[item.condition] || "Near Mint",
    imageUrls: publicImageUrls,
  };
}
