/**
 * Shared Marketplace Product Listing Template Engine.
 *
 * Provides marketplace-tailored default templates (Shopify, eBay, Minimal)
 * with human-readable TCG formatting, customizable token placeholders,
 * SEO metadata, and clean collection/filter tags.
 */

export type ListingTemplateId =
  | "shopify_tcg_standard"
  | "shopify_tcg_collector"
  | "ebay_tcg_seo"
  | "minimal_catalog";

export interface ListingTemplateDefinition {
  id: ListingTemplateId;
  marketplace: "shopify" | "ebay" | "universal";
  name: string;
  description: string;
  titlePattern: string;
  maxTitleLength: number;
  includeShippingNote: boolean;
  defaultShippingNote: string;
  includeConditionGuide: boolean;
  useStructuredTags: boolean;
}

export interface CustomListingTemplateOverrides {
  templateId?: ListingTemplateId;
  customTitlePattern?: string | null;
  shippingNote?: string | null;
  vendorOverride?: string | null;
  useStructuredTags?: boolean;
}

export interface CanonicalCardForTemplate {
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
}

export const LISTING_TEMPLATES: readonly ListingTemplateDefinition[] = [
  {
    id: "shopify_tcg_standard",
    marketplace: "shopify",
    name: "Shopify TCG Storefront (Recommended)",
    description:
      "Clean, buyer-friendly title with structured HTML card table, SEO metadata, and automated collection tags.",
    titlePattern:
      "{cardName} {cardNumber} - {setName} ({finishShort}) - {condition}",
    maxTitleLength: 255,
    includeShippingNote: true,
    defaultShippingNote:
      "Ships securely in a protective penny sleeve and rigid top loader inside a reinforced mailer.",
    includeConditionGuide: true,
    useStructuredTags: false,
  },
  {
    id: "shopify_tcg_collector",
    marketplace: "shopify",
    name: "Shopify Collector / High-Value Singles",
    description:
      "Highlights rarity, edition, and finish in the title with collector-grade authenticity & packaging details.",
    titlePattern:
      "{cardName} #{cardNumber} | {setName} | {rarity} {finishShort} | {condition}",
    maxTitleLength: 255,
    includeShippingNote: true,
    defaultShippingNote:
      "100% authentic trading card. Shipped in a penny sleeve, top loader, team bag, and bubble mailer with tracking.",
    includeConditionGuide: true,
    useStructuredTags: true,
  },
  {
    id: "ebay_tcg_seo",
    marketplace: "ebay",
    name: "eBay 80-Char SEO Optimized",
    description:
      "Keyword-dense title capped at eBay's 80-character limit with game, set, card name, number, finish, and condition.",
    titlePattern:
      "{gameShort} {setName} {cardName} {cardNumber} {rarity} {finishShort} {conditionShort}",
    maxTitleLength: 80,
    includeShippingNote: true,
    defaultShippingNote:
      "Ships in penny sleeve + top loader. Combined shipping available on multiple singles.",
    includeConditionGuide: true,
    useStructuredTags: false,
  },
  {
    id: "minimal_catalog",
    marketplace: "universal",
    name: "Compact Catalog Listing",
    description:
      "Short title and concise bulleted specs for fast bulk storefront imports.",
    titlePattern: "{cardName} {cardNumber} ({setName}) - {conditionShort}",
    maxTitleLength: 160,
    includeShippingNote: false,
    defaultShippingNote: "",
    includeConditionGuide: false,
    useStructuredTags: false,
  },
] as const;

export function getListingTemplate(
  id?: string | null,
  fallbackMarketplace: "shopify" | "ebay" = "shopify"
): ListingTemplateDefinition {
  const found = LISTING_TEMPLATES.find((t) => t.id === id);
  if (found) return found;
  return (
    LISTING_TEMPLATES.find((t) => t.marketplace === fallbackMarketplace) ??
    LISTING_TEMPLATES[0]
  );
}

const GAME_NAMES: Record<string, { full: string; short: string }> = {
  pokemon: { full: "Pokémon TCG", short: "Pokemon" },
  mtg: { full: "Magic: The Gathering", short: "MTG" },
  yugioh: { full: "Yu-Gi-Oh!", short: "Yu-Gi-Oh" },
  lorcana: { full: "Disney Lorcana", short: "Lorcana" },
  "one-piece": { full: "One Piece Card Game", short: "One Piece" },
  digimon: { full: "Digimon Card Game", short: "Digimon" },
  "star-wars-unlimited": { full: "Star Wars: Unlimited", short: "SWU" },
  "flesh-and-blood": { full: "Flesh and Blood", short: "FaB" },
};

const CONDITION_MAP: Record<string, { full: string; short: string; note: string }> = {
  near_mint: {
    full: "Near Mint",
    short: "NM",
    note: "Clean surface and sharp edges with minimal to no visible wear.",
  },
  lightly_played: {
    full: "Lightly Played",
    short: "LP",
    note: "Minor edge wear, light surface marks, or slight corner softening.",
  },
  moderately_played: {
    full: "Moderately Played",
    short: "MP",
    note: "Visible play wear including edge whitening or light scuffing.",
  },
  heavily_played: {
    full: "Heavily Played",
    short: "HP",
    note: "Significant wear, creasing, or heavy whitening; sleeve-playable.",
  },
  damaged: {
    full: "Damaged",
    short: "DMG",
    note: "Major wear, heavy creases, or structural flaws.",
  },
};

const LANGUAGE_MAP: Record<string, string> = {
  en: "English",
  ja: "Japanese",
  fr: "French",
  de: "German",
  es: "Spanish",
  it: "Italian",
  pt: "Portuguese",
  ko: "Korean",
  zh: "Chinese",
};

export function formatReadableFinish(raw: string | null | undefined): {
  full: string;
  short: string;
  isStandard: boolean;
} {
  const s = (raw ?? "").trim();
  const norm = s.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!norm || norm === "normal" || norm === "nonfoil" || norm === "standard") {
    return { full: "Non-Foil", short: "", isStandard: true };
  }
  if (norm.includes("reverse")) {
    return { full: "Reverse Holofoil", short: "Reverse Holo", isStandard: false };
  }
  if (norm.includes("1stedition") && norm.includes("holo")) {
    return { full: "1st Edition Holofoil", short: "1st Ed Holo", isStandard: false };
  }
  if (norm.includes("1stedition")) {
    return { full: "1st Edition", short: "1st Ed", isStandard: false };
  }
  if (norm.includes("etched")) {
    return { full: "Etched Foil", short: "Etched Foil", isStandard: false };
  }
  if (norm.includes("holo")) {
    return { full: "Holofoil", short: "Holo", isStandard: false };
  }
  if (norm.includes("foil")) {
    return { full: "Foil", short: "Foil", isStandard: false };
  }
  const titled = s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return { full: titled, short: titled, isStandard: false };
}

export function formatReadableRarity(raw: string | null | undefined): string {
  const s = (raw ?? "").trim();
  if (!s) return "";
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function cleanRenderedTitle(raw: string, maxLength: number): string {
  return raw
    .replace(/\(\s*\)/g, "")
    .replace(/\[\s*\]/g, "")
    .replace(/#\s*(?=\s|$|[-|()])/g, "")
    .replace(/\s*[-|]\s*[-|]\s*/g, " - ")
    .replace(/^\s*[-|]\s*|\s*[-|]\s*$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, maxLength);
}

export interface RenderedMarketplaceListing {
  templateId: ListingTemplateId;
  title: string;
  descriptionHtml: string;
  seoTitle: string;
  seoDescription: string;
  productType: string;
  vendor: string;
  tags: string[];
}

export function renderMarketplaceListingTemplate(
  card: CanonicalCardForTemplate,
  marketplace: "shopify" | "ebay",
  overrides?: CustomListingTemplateOverrides | null
): RenderedMarketplaceListing {
  const template = getListingTemplate(overrides?.templateId, marketplace);
  const game = GAME_NAMES[card.game_slug.toLowerCase()] ?? {
    full: card.game_slug.toUpperCase(),
    short: card.game_slug.toUpperCase(),
  };
  const cond = CONDITION_MAP[card.condition] ?? {
    full: card.condition.replace(/_/g, " "),
    short: card.condition.toUpperCase(),
    note: "",
  };
  const finish = formatReadableFinish(card.finish);
  const rarity = formatReadableRarity(card.rarity);
  const langCode = (card.language || "en").toLowerCase();
  const language = LANGUAGE_MAP[langCode] ?? langCode.toUpperCase();

  const tokens: Record<string, string> = {
    cardName: card.card_name.trim(),
    setName: (card.set_name ?? "").trim(),
    setCode: (card.set_code ?? "").trim().toUpperCase(),
    cardNumber: (card.card_number ?? "").trim(),
    rarity,
    finish: finish.full,
    finishShort: finish.short,
    condition: cond.full,
    conditionShort: cond.short,
    language: langCode === "en" ? "" : language,
    languageFull: language,
    game: game.full,
    gameShort: game.short,
    edition: (card.edition ?? "").trim(),
    sku: card.sku.trim(),
  };

  const pattern =
    overrides?.customTitlePattern?.trim() || template.titlePattern;
  const rawTitle = pattern.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key: string) => {
    return tokens[key] ?? "";
  });
  const title = cleanRenderedTitle(rawTitle, template.maxTitleLength);

  // Build clean structured HTML description
  const specRows: Array<[string, string]> = [
    ["Game", game.full],
    ["Expansion / Set", card.set_name || "—"],
    ["Card Number", card.card_number || "—"],
    ["Rarity", rarity || "—"],
    ["Finish", finish.full],
    ...(card.edition ? ([["Edition", card.edition]] as Array<[string, string]>) : []),
    ["Language", language],
    ["Condition", cond.full],
    ["SKU", card.sku],
  ];

  const rowsHtml = specRows
    .filter(([, val]) => val && val !== "—")
    .map(
      ([label, val]) =>
        `<tr><td style="padding:4px 10px 4px 0;font-weight:600;">${escapeHtml(label)}</td><td style="padding:4px 0;">${escapeHtml(val)}</td></tr>`
    )
    .join("");

  const shippingNote =
    overrides?.shippingNote !== undefined && overrides.shippingNote !== null
      ? overrides.shippingNote.trim()
      : template.defaultShippingNote;

  const parts: string[] = [
    `<p><strong>${escapeHtml(title)}</strong></p>`,
    `<table style="border-collapse:collapse;margin:8px 0;"><tbody>${rowsHtml}</tbody></table>`,
  ];

  if (template.includeConditionGuide && cond.note) {
    parts.push(
      `<p><strong>Condition (${escapeHtml(cond.full)}):</strong> ${escapeHtml(cond.note)}</p>`
    );
  }
  if (template.includeShippingNote && shippingNote) {
    parts.push(`<p><strong>Packaging &amp; Shipping:</strong> ${escapeHtml(shippingNote)}</p>`);
  }

  const descriptionHtml = parts.join("\n");

  const seoTitle = cleanRenderedTitle(
    `${card.card_name} ${card.card_number ?? ""} ${card.set_name ?? ""} ${finish.short} ${cond.full} | ${game.short}`,
    70
  );
  const seoDescription = cleanRenderedTitle(
    `Buy ${card.card_name}${card.card_number ? ` #${card.card_number}` : ""}${card.set_name ? ` from ${card.set_name}` : ""} (${rarity || "Single"}, ${finish.full}, ${cond.full}, ${language}). Authentic ${game.full} single card.`,
    160
  );

  // Clean storefront / collection-ready tags (no raw internal values like "normal" or "DeckLedger")
  const useStructured =
    overrides?.useStructuredTags ?? template.useStructuredTags;
  const baseTags = [
    game.full,
    "Trading Card Single",
    card.set_name,
    rarity || null,
    finish.full,
    cond.full,
    language,
    card.edition || null,
  ].filter((t): t is string => Boolean(t && t.trim()));

  const structuredTags = useStructured
    ? [
        card.set_name ? `set:${card.set_name}` : null,
        rarity ? `rarity:${rarity}` : null,
        `finish:${finish.full}`,
        `condition:${cond.full}`,
        `game:${game.short}`,
      ].filter((t): t is string => Boolean(t))
    : [];

  const tags = Array.from(new Set([...baseTags, ...structuredTags]));

  return {
    templateId: template.id,
    title,
    descriptionHtml,
    seoTitle,
    seoDescription,
    productType: `${game.full} Singles`,
    vendor: overrides?.vendorOverride?.trim() || game.full,
    tags,
  };
}
