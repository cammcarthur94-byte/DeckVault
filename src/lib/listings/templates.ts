/**
 * Saved Listing Templates & Automatic Listing Generator.
 *
 * Builds on DeckLedger's marketplace template engine so sellers can save
 * reusable, marketplace-aware templates with dynamic variables, conditional
 * sections, fallbacks, marketplace fields, assignment scopes, and validation.
 * Generated copy only reflects verified inventory fields. Missing values are
 * omitted, never invented.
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
export type TemplateDescriptionFormat = "plain" | "html";
export type TemplateProductStatus = "active" | "draft";

export interface TemplateItemSpecific {
  name: string;
  value: string;
}

export interface TemplateVersion {
  version: number;
  savedAt: string;
  snapshot: Omit<SavedListingTemplate, "versions" | "currentVersion">;
}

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

  // Assignment scope and priority
  connectionId?: string; // "all" or marketplace_connections.id
  setName?: string; // "all" or exact set name
  rarity?: string; // "all" or exact rarity
  finish?: string; // "all" or exact finish
  priority?: number; // lower runs first on ties

  // Description and marketplace fields
  descriptionFormat?: TemplateDescriptionFormat;
  itemSpecifics?: TemplateItemSpecific[];
  conditionDescription?: string;
  shippingPolicyId?: string;
  returnPolicyId?: string;
  paymentPolicyId?: string;
  listingFormat?: StudioListingType;
  productType?: string;
  vendor?: string;
  templateTags?: string[];
  collections?: string[];
  seoTitleTemplate?: string;
  seoDescriptionTemplate?: string;
  productStatus?: TemplateProductStatus;
  inventoryTracking?: boolean;

  // Default / version metadata
  isDefault?: boolean;
  isBuiltin?: boolean;
  createdAt?: string;
  updatedAt?: string;
  currentVersion?: number;
  versions?: TemplateVersion[];
}

export interface TemplateVariableDefinition {
  key: string;
  label: string;
  group: "Card" | "Inventory" | "Pricing" | "Listing";
  example: string;
}

export const LISTING_TEMPLATE_VARIABLES: readonly TemplateVariableDefinition[] = [
  { key: "card_name", label: "Card name", group: "Card", example: "Pikachu" },
  { key: "card_number", label: "Card number", group: "Card", example: "65/202" },
  { key: "set_name", label: "Set name", group: "Card", example: "Sword & Shield" },
  { key: "set_code", label: "Set code", group: "Card", example: "SWSH1" },
  { key: "game", label: "Game", group: "Card", example: "Pokémon TCG" },
  { key: "rarity", label: "Rarity", group: "Card", example: "Rare Holo" },
  { key: "finish", label: "Finish", group: "Card", example: "Reverse Holo" },
  { key: "condition", label: "Condition", group: "Card", example: "Near Mint" },
  { key: "language", label: "Language", group: "Card", example: "English" },
  { key: "edition", label: "Edition", group: "Card", example: "1st Edition" },
  { key: "printing", label: "Printing", group: "Card", example: "Normal" },
  { key: "sku", label: "SKU", group: "Inventory", example: "DL-PKM-001" },
  { key: "quantity", label: "Quantity", group: "Inventory", example: "3" },
  { key: "market_price", label: "Market price", group: "Pricing", example: "14.00" },
  { key: "listing_price", label: "Listing price", group: "Pricing", example: "15.99" },
  { key: "shipping_note", label: "Shipping note", group: "Listing", example: "Ships in a top loader." },
  { key: "return_policy", label: "Return policy", group: "Listing", example: "30-day returns." },
];

type TemplateCardInput = CanonicalCardForTemplate & {
  printed_set_name?: string | null;
  printed_card_number?: string | null;
  quantity?: number;
  listing_price?: number | null;
  estimated_market_value?: number | null;
  currency?: string;
  scannedImageUrl?: string | null;
  catalogImageUrl?: string | null;
  imageUrl?: string | null;
};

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
    isBuiltin: true,
    descriptionFormat: "plain",
    connectionId: "all",
    setName: "all",
    rarity: "all",
    finish: "all",
    priority: 100,
    conditionDescription: "",
    itemSpecifics: [],
    shippingPolicyId: "",
    returnPolicyId: "",
    paymentPolicyId: "",
    listingFormat: "fixed_price",
    productType: "",
    vendor: "",
    templateTags: [],
    collections: [],
    seoTitleTemplate: "",
    seoDescriptionTemplate: "",
    productStatus: "active",
    inventoryTracking: true,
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
    isBuiltin: true,
    descriptionFormat: "plain",
    connectionId: "all",
    setName: "all",
    rarity: "all",
    finish: "all",
    priority: 100,
    conditionDescription: "",
    itemSpecifics: [],
    shippingPolicyId: "",
    returnPolicyId: "",
    paymentPolicyId: "",
    listingFormat: "storefront",
    productType: "",
    vendor: "",
    templateTags: [],
    collections: [],
    seoTitleTemplate: "",
    seoDescriptionTemplate: "",
    productStatus: "active",
    inventoryTracking: true,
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
    isBuiltin: true,
    descriptionFormat: "plain",
    connectionId: "all",
    setName: "all",
    rarity: "all",
    finish: "all",
    priority: 100,
    conditionDescription: "",
    itemSpecifics: [],
    shippingPolicyId: "",
    returnPolicyId: "",
    paymentPolicyId: "",
    listingFormat: "fixed_price",
    productType: "",
    vendor: "",
    templateTags: [],
    collections: [],
    seoTitleTemplate: "",
    seoDescriptionTemplate: "",
    productStatus: "active",
    inventoryTracking: true,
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
    isBuiltin: true,
    descriptionFormat: "plain",
    connectionId: "all",
    setName: "all",
    rarity: "all",
    finish: "all",
    priority: 100,
    conditionDescription: "",
    itemSpecifics: [],
    shippingPolicyId: "",
    returnPolicyId: "",
    paymentPolicyId: "",
    listingFormat: "fixed_price",
    productType: "",
    vendor: "",
    templateTags: [],
    collections: [],
    seoTitleTemplate: "",
    seoDescriptionTemplate: "",
    productStatus: "active",
    inventoryTracking: true,
  },
] as const;

export function isBuiltinTemplate(template: Pick<SavedListingTemplate, "id" | "isBuiltin">): boolean {
  return template.isBuiltin === true || template.id.startsWith("builtin_");
}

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
  cardmarket: 160,
};

const HTML_DESCRIPTION_PROVIDERS = new Set(["ebay", "shopify"]);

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

const CONDITION_LABELS: Record<string, { full: string; short: string }> = {
  near_mint: { full: "Near Mint", short: "NM" },
  lightly_played: { full: "Lightly Played", short: "LP" },
  moderately_played: { full: "Moderately Played", short: "MP" },
  heavily_played: { full: "Heavily Played", short: "HP" },
  damaged: { full: "Damaged", short: "DMG" },
};

const LANGUAGE_NAMES: Record<string, string> = {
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

export function getMarketplaceTitleLimit(provider?: string | null): number {
  const key = (provider || "ebay").toLowerCase();
  return MARKETPLACE_TITLE_LIMITS[key] ?? 120;
}

function formatGame(slug: string): { full: string; short: string } {
  return (
    GAME_NAMES[(slug || "").toLowerCase()] ?? {
      full: (slug || "").toUpperCase(),
      short: (slug || "").toUpperCase(),
    }
  );
}

function titleCaseCondition(value: string): string {
  return (value || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function cleanTitleText(raw: string): string {
  let out = raw
    .replace(/\(\s*\)/g, "")
    .replace(/\[\s*\]/g, "")
    .replace(/\{\s*\}/g, "")
    .replace(/#\s*(?=\s|$|[-|()])/g, "")
    .replace(/\s+/g, " ")
    .trim();
  // Collapse empty separators left by missing variables.
  for (let i = 0; i < 4; i += 1) {
    out = out
      .replace(/(\s*[-|,]\s*){2,}/g, " - ")
      .replace(/^\s*[-|,]\s*/g, "")
      .replace(/\s*[-|,]\s*$/g, "")
      .replace(/\(\s*[-|,]\s*\)/g, "")
      .replace(/\[\s*[-|,]\s*\]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }
  return out;
}

function cleanDescriptionPlain(raw: string): string {
  return raw
    .replace(/\(\s*\)/g, "")
    .replace(/\[\s*\]/g, "")
    .replace(/[ \t]+/g, " ")
    .split("\n")
    .map((line) =>
      line
        .replace(/\s+([,.;:!?])/g, "$1")
        .replace(/^[\s,;:]+|[\s,;:]+$/g, "")
        .replace(/(\s*[-|]\s*){2,}/g, " - ")
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function formatMoney(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return "";
  }
  return Number(value).toFixed(2);
}

function resolveTokens(
  card: TemplateCardInput,
  template: SavedListingTemplate | null | undefined
): Record<string, string> {
  const game = formatGame(card.game_slug);
  const cond =
    CONDITION_LABELS[card.condition] ?? {
      full: titleCaseCondition(card.condition),
      short: (card.condition || "").toUpperCase(),
    };
  const finishRaw = (card.finish ?? "").trim();
  const finishInfo = formatReadableFinish(card.finish);
  const finishFull = finishRaw ? finishInfo.full : "";
  const finishShort = finishRaw && !finishInfo.isStandard ? finishInfo.short : finishRaw ? finishInfo.short : "";
  const rarity = formatReadableRarity(card.rarity);
  const langCode = (card.language || "").toLowerCase();
  const language = langCode
    ? LANGUAGE_NAMES[langCode] ?? langCode.toUpperCase()
    : "";

  const snake: Record<string, string> = {
    card_name: (card.card_name ?? "").trim(),
    card_number: (card.card_number ?? "").trim(),
    set_name: (card.set_name ?? "").trim(),
    set_code: (card.set_code ?? "").trim().toUpperCase(),
    game: game.full,
    game_short: game.short,
    rarity,
    finish: finishFull,
    finish_short: finishShort,
    condition: cond.full,
    condition_short: cond.short,
    language,
    language_code: langCode,
    edition: (card.edition ?? "").trim(),
    printing: (card.printing ?? "").trim(),
    sku: (card.sku ?? "").trim(),
    quantity: card.quantity !== undefined ? String(Math.max(0, Number(card.quantity) || 0)) : "",
    market_price: formatMoney(card.estimated_market_value),
    listing_price: formatMoney(card.listing_price),
    shipping_note: (template?.shippingNote ?? "").trim(),
    return_policy: (template?.returnPolicy ?? "").trim(),
  };

  const camel: Record<string, string> = {
    cardName: snake.card_name,
    cardNumber: snake.card_number,
    setName: snake.set_name,
    setCode: snake.set_code,
    game: snake.game,
    gameShort: snake.game_short,
    rarity: snake.rarity,
    finish: snake.finish,
    finishShort: snake.finish_short,
    condition: snake.condition,
    conditionShort: snake.condition_short,
    language: langCode === "en" ? "" : language,
    languageFull: language,
    edition: snake.edition,
    printing: snake.printing,
    sku: snake.sku,
    quantity: snake.quantity,
    marketPrice: snake.market_price,
    listingPrice: snake.listing_price,
    shippingNote: snake.shipping_note,
    returnPolicy: snake.return_policy,
  };

  return { ...camel, ...snake };
}

function renderTemplateString(
  template: string,
  tokens: Record<string, string>,
  options: { escapeValues: boolean }
): string {
  const valueFor = (key: string, fallback = ""): string => {
    const raw = tokens[key] ?? "";
    if (raw.trim() !== "") return raw;
    return fallback;
  };

  let out = template;
  // Conditional sections: {if_field}...{endif} and {ifnot_field}...{endif}
  for (let i = 0; i < 10; i += 1) {
    const next = out
      .replace(/\{if_([a-zA-Z0-9_]+)\}([\s\S]*?)\{endif\}/g, (_m, key: string, body: string) =>
        valueFor(key).trim() !== "" ? body : ""
      )
      .replace(/\{ifnot_([a-zA-Z0-9_]+)\}([\s\S]*?)\{endif\}/g, (_m, key: string, body: string) =>
        valueFor(key).trim() === "" ? body : ""
      );
    if (next === out) break;
    out = next;
  }

  // Variables with optional fallback: {field|Fallback}
  out = out.replace(
    /\{([a-zA-Z0-9_]+)(?:\|([^{}]*))?\}/g,
    (_m, key: string, fallback: string | undefined) => {
      const value = valueFor(key, fallback ?? "");
      return options.escapeValues ? escapeHtml(value) : value;
    }
  );
  return out;
}

function findUnknownVariables(value: string, tokens: Record<string, string>): string[] {
  const unknown = new Set<string>();
  const re = /\{([a-zA-Z0-9_]+)(?:\|[^{}]*)?\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(value ?? ""))) {
    const key = match[1];
    if (key.startsWith("endif")) continue;
    if (key.startsWith("if_") || key.startsWith("ifnot_")) {
      const base = key.replace(/^ifnot_/, "").replace(/^if_/, "");
      if (!(base in tokens)) unknown.add(key);
      continue;
    }
    if (!(key in tokens)) unknown.add(key);
  }
  return Array.from(unknown);
}

export interface TemplateValidationIssue {
  field: "title" | "description" | "item_specifics" | "seo" | "policy" | "template";
  severity: "error" | "warning";
  message: string;
}

export interface GeneratedStudioListing {
  templateId: string | null;
  templateName: string | null;
  title: string;
  description: string;
  descriptionHtml: string;
  tags: string[];
  collections: string[];
  imageUrls: string[];
  titleLimit: number;
  wasTruncated: boolean;
  productType: string;
  vendor: string;
  seoTitle: string;
  seoDescription: string;
  categoryHint: string;
  itemSpecifics: TemplateItemSpecific[];
  conditionDescription: string;
  shippingPolicyId: string;
  returnPolicyId: string;
  paymentPolicyId: string;
  listingFormat: StudioListingType;
  productStatus: TemplateProductStatus;
  inventoryTracking: boolean;
  descriptionFormat: TemplateDescriptionFormat;
  validationIssues: TemplateValidationIssue[];
  validationErrors: string[];
  validationWarnings: string[];
}

/**
 * Generates accurate, marketplace-compliant listing copy from verified card fields.
 * Supports snake_case and camelCase variables, fallbacks, and conditionals.
 * Never invents missing attributes.
 */
export function generateListingFromTemplate(
  card: TemplateCardInput,
  provider: string,
  template?: SavedListingTemplate | null
): GeneratedStudioListing {
  const normalizedProvider = (provider || "ebay").toLowerCase();
  const titleLimit = getMarketplaceTitleLimit(normalizedProvider);
  const baseMarketplace: "shopify" | "ebay" =
    normalizedProvider === "ebay" ? "ebay" : "shopify";

  const tpl = template
    ? {
        ...template,
        connectionId: template.connectionId ?? "all",
        setName: template.setName ?? "all",
        rarity: template.rarity ?? "all",
        finish: template.finish ?? "all",
        priority: template.priority ?? 100,
        descriptionFormat: template.descriptionFormat ?? "plain",
        productStatus: template.productStatus ?? "active",
        inventoryTracking: template.inventoryTracking ?? true,
        listingFormat: template.listingFormat ?? template.listingType ?? "fixed_price",
      }
    : null;

  const rendered = renderMarketplaceListingTemplate(card, baseMarketplace, {
    customTitlePattern: tpl?.titlePattern || undefined,
    shippingNote: tpl?.shippingNote || undefined,
  });

  const tokens = resolveTokens(card, tpl);

  const rawTitle = cleanTitleText(
    renderTemplateString(tpl?.titlePattern || rendered.title, tokens, {
      escapeValues: false,
    })
  );
  const title = rawTitle.length > titleLimit ? rawTitle.slice(0, titleLimit).trim() : rawTitle;
  const wasTruncated = rawTitle.length > titleLimit;

  const htmlAllowed = HTML_DESCRIPTION_PROVIDERS.has(normalizedProvider);
  const wantsHtml = tpl?.descriptionFormat === "html" && htmlAllowed;
  const hasCustomDescription = Boolean((tpl?.descriptionTemplate ?? "").trim());

  let plainDesc = "";
  let descriptionHtml = "";

  if (hasCustomDescription) {
    const raw = tpl!.descriptionTemplate;
    const renderedPlain = renderTemplateString(raw, tokens, { escapeValues: false });
    plainDesc = cleanDescriptionPlain(renderedPlain);

    if (wantsHtml) {
      descriptionHtml = renderTemplateString(raw, tokens, { escapeValues: true });
    } else {
      const escaped = escapeHtml(plainDesc);
      descriptionHtml = escaped ? `<p>${escaped.replace(/\n/g, "<br />")}</p>` : "";
    }
  } else {
    plainDesc = rendered.seoDescription;
    descriptionHtml = rendered.descriptionHtml;
  }

  // Condition description is optional seller wording; append only when present.
  const conditionDescription = renderTemplateString(
    tpl?.conditionDescription ?? "",
    tokens,
    { escapeValues: false }
  ).trim();
  if (conditionDescription) {
    const noteLabel = "Condition notes";
    plainDesc = plainDesc
      ? `${plainDesc}\n\n${noteLabel}: ${conditionDescription}`
      : `${noteLabel}: ${conditionDescription}`;
    descriptionHtml = descriptionHtml
      ? `${descriptionHtml}\n<p><strong>${noteLabel}:</strong> ${escapeHtml(conditionDescription)}</p>`
      : `<p><strong>${noteLabel}:</strong> ${escapeHtml(conditionDescription)}</p>`;
  }

  if (!plainDesc && descriptionHtml) {
    plainDesc = stripHtmlToText(descriptionHtml);
  }

  const game = formatGame(card.game_slug);
  const resolvedProductType =
    renderTemplateString(tpl?.productType || "", tokens, { escapeValues: false }).trim() ||
    `${game.full} Singles`;
  const resolvedVendor =
    renderTemplateString(tpl?.vendor || "", tokens, { escapeValues: false }).trim() ||
    game.full;

  const resolveList = (values: string[] | undefined): string[] =>
    (values ?? [])
      .map((v) => renderTemplateString(v, tokens, { escapeValues: false }).trim())
      .filter(Boolean);

  const extraTags = resolveList(tpl?.templateTags);
  const collections = resolveList(tpl?.collections);
  const tags = Array.from(new Set([...rendered.tags, ...extraTags, ...collections]));

  const seoTitleRaw = cleanTitleText(
    renderTemplateString(tpl?.seoTitleTemplate || "", tokens, { escapeValues: false }) ||
      rendered.seoTitle
  );
  const seoDescriptionRaw = cleanDescriptionPlain(
    renderTemplateString(tpl?.seoDescriptionTemplate || "", tokens, {
      escapeValues: false,
    }) || rendered.seoDescription
  ).replace(/\n+/g, " ");
  const seoTitle = seoTitleRaw.slice(0, 70).trim();
  const seoDescription = seoDescriptionRaw.slice(0, 160).trim();

  const categoryHint =
    renderTemplateString(tpl?.categoryHint || "", tokens, { escapeValues: false }).trim() ||
    rendered.productType;

  const itemSpecifics: TemplateItemSpecific[] = (tpl?.itemSpecifics ?? [])
    .map((entry) => ({
      name: (entry.name ?? "").trim(),
      value: renderTemplateString(entry.value ?? "", tokens, { escapeValues: false }).trim(),
    }))
    .filter((entry) => entry.name && entry.value);

  // Resolve image preference without inventing URLs.
  const scanned = card.scannedImageUrl || card.imageUrl || null;
  const catalog = card.catalogImageUrl || null;
  const pref = tpl?.imagePreference ?? "scanned_first";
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

  const base: Omit<
    GeneratedStudioListing,
    "validationIssues" | "validationErrors" | "validationWarnings"
  > = {
    templateId: tpl?.id ?? null,
    templateName: tpl?.name ?? null,
    title,
    description: plainDesc,
    descriptionHtml,
    tags,
    collections,
    imageUrls,
    titleLimit,
    wasTruncated,
    productType: resolvedProductType,
    vendor: resolvedVendor,
    seoTitle,
    seoDescription,
    categoryHint,
    itemSpecifics,
    conditionDescription,
    shippingPolicyId: (tpl?.shippingPolicyId ?? "").trim(),
    returnPolicyId: (tpl?.returnPolicyId ?? "").trim(),
    paymentPolicyId: (tpl?.paymentPolicyId ?? "").trim(),
    listingFormat: tpl?.listingFormat ?? "fixed_price",
    productStatus: tpl?.productStatus === "draft" ? "draft" : "active",
    inventoryTracking: tpl?.inventoryTracking !== false,
    descriptionFormat: wantsHtml ? "html" : "plain",
  };

  const issues: TemplateValidationIssue[] = [];
  if (title.trim().length < 3) {
    issues.push({
      field: "title",
      severity: "error",
      message: "Generated title is empty or too short. Add more variables to the title template.",
    });
  }
  if (wasTruncated) {
    issues.push({
      field: "title",
      severity: "warning",
      message: `Title was shortened to ${titleLimit} characters for ${normalizedProvider}.`,
    });
  }
  if (!plainDesc.trim()) {
    issues.push({
      field: "description",
      severity: "error",
      message: "Generated description is empty. Add description text or variables.",
    });
  }
  if (plainDesc.length > 5000) {
    issues.push({
      field: "description",
      severity: "warning",
      message: "Description is longer than 5,000 characters. Some marketplaces may shorten it.",
    });
  }
  if (!card.card_name || !card.condition) {
    issues.push({
      field: "template",
      severity: "error",
      message: "Card name and condition are required to generate accurate listing content.",
    });
  }
  if (!card.card_number) {
    issues.push({
      field: "template",
      severity: "warning",
      message: "Card number is missing from inventory; it was omitted from generated content.",
    });
  }
  if (!card.finish) {
    issues.push({
      field: "template",
      severity: "warning",
      message: "Finish is missing from inventory; finish variables were omitted.",
    });
  }
  if (tpl?.titlePattern) {
    for (const key of findUnknownVariables(tpl.titlePattern, tokens)) {
      issues.push({
        field: "template",
        severity: "warning",
        message: `Unknown variable {${key}} in the title template.`,
      });
    }
  }
  if (hasCustomDescription) {
    for (const key of findUnknownVariables(tpl!.descriptionTemplate, tokens)) {
      issues.push({
        field: "template",
        severity: "warning",
        message: `Unknown variable {${key}} in the description template.`,
      });
    }
  }
  if (tpl?.descriptionFormat === "html" && !htmlAllowed) {
    issues.push({
      field: "description",
      severity: "warning",
      message: `HTML descriptions are not supported for ${normalizedProvider}; plain text was used.`,
    });
  }
  if (normalizedProvider === "ebay") {
    const seen = new Set<string>();
    for (const entry of itemSpecifics) {
      const key = entry.name.toLowerCase();
      if (seen.has(key)) {
        issues.push({
          field: "item_specifics",
          severity: "error",
          message: `Item specific "${entry.name}" is duplicated. Use one row per aspect.`,
        });
      }
      seen.add(key);
    }
    if (seoTitle.length > 70) {
      issues.push({
        field: "seo",
        severity: "warning",
        message: "eBay SEO title is longer than 70 characters.",
      });
    }
  }
  if (normalizedProvider === "shopify") {
    if (seoTitle.length > 70) {
      issues.push({
        field: "seo",
        severity: "warning",
        message: "Shopify SEO title is longer than 70 characters.",
      });
    }
    if (seoDescription.length > 160) {
      issues.push({
        field: "seo",
        severity: "warning",
        message: "Shopify SEO description is longer than 160 characters.",
      });
    }
  }

  return {
    ...base,
    validationIssues: issues,
    validationErrors: issues.filter((i) => i.severity === "error").map((i) => i.message),
    validationWarnings: issues.filter((i) => i.severity === "warning").map((i) => i.message),
  };
}

export interface TemplateSelectionCard {
  game_slug: string;
  condition: string;
  set_name?: string | null;
  rarity?: string | null;
  finish?: string | null;
}

function norm(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function matchesScope(scope: string | undefined, value: string | null | undefined): boolean {
  const s = norm(scope || "all");
  if (!s || s === "all") return true;
  return s === norm(value);
}

/**
 * Picks the best matching saved template for a card and marketplace.
 * Specific scopes outrank broad ones. Defaults win ties, then lower priority.
 */
export function selectBestTemplateForCard(
  templates: readonly SavedListingTemplate[],
  card: TemplateSelectionCard,
  marketplace: string,
  connectionId?: string | null
): SavedListingTemplate | null {
  let best: SavedListingTemplate | null = null;
  let bestScore = -1;
  let bestPriority = Number.POSITIVE_INFINITY;
  const provider = norm(marketplace);

  for (const raw of templates) {
    const tpl = normalizeSavedTemplate(raw);
    if (!matchesScope(tpl.gameSlug, card.game_slug)) continue;
    if (!matchesScope(tpl.marketplace, provider)) continue;
    if (!matchesScope(tpl.condition, card.condition)) continue;
    if (!matchesScope(tpl.setName, card.set_name)) continue;
    if (!matchesScope(tpl.rarity, card.rarity)) continue;
    if (!matchesScope(tpl.finish, card.finish)) continue;
    if (
      tpl.connectionId &&
      tpl.connectionId !== "all" &&
      (!connectionId || tpl.connectionId !== connectionId)
    ) {
      continue;
    }

    let score = 0;
    if (norm(tpl.gameSlug) !== "all") score += 4;
    if (norm(tpl.marketplace) !== "all") score += 3;
    if (norm(tpl.condition) !== "all") score += 2;
    if (norm(tpl.setName) !== "all") score += 4;
    if (norm(tpl.rarity) !== "all") score += 2;
    if (norm(tpl.finish) !== "all") score += 2;
    if (tpl.connectionId && tpl.connectionId !== "all") score += 6;
    if (tpl.isDefault && !isBuiltinTemplate(tpl)) score += 2;
    else if (isBuiltinTemplate(tpl)) score += 0.5;

    const priority = Number(tpl.priority ?? 100);
    if (
      score > bestScore ||
      (score === bestScore && priority < bestPriority)
    ) {
      bestScore = score;
      bestPriority = priority;
      best = tpl;
    }
  }

  return best;
}

/**
 * Normalizes stored or legacy templates so older records without new fields
 * continue to work with the extended editor and publisher.
 */
export function normalizeSavedTemplate(raw: Partial<SavedListingTemplate> & { id: string; name: string }): SavedListingTemplate {
  const builtin = isBuiltinTemplate({ id: raw.id, isBuiltin: raw.isBuiltin });
  const listingType: StudioListingType =
    raw.listingType === "auction" || raw.listingType === "storefront"
      ? raw.listingType
      : "fixed_price";
  return {
    id: raw.id,
    name: raw.name,
    gameSlug: raw.gameSlug || "all",
    marketplace: raw.marketplace || "all",
    condition: raw.condition || "all",
    listingType,
    titlePattern:
      raw.titlePattern ||
      "{gameShort} {setName} {cardName} {cardNumber} {rarity} {finishShort} {conditionShort}",
    descriptionTemplate: raw.descriptionTemplate ?? "",
    pricingStrategy: raw.pricingStrategy ?? "match_market",
    pricingAdjustment: Number(raw.pricingAdjustment ?? 0) || 0,
    minPrice:
      raw.minPrice === null || raw.minPrice === undefined
        ? null
        : Number(raw.minPrice),
    shippingNote: raw.shippingNote ?? "",
    returnPolicy: raw.returnPolicy ?? "",
    categoryHint: raw.categoryHint || "Trading Card Singles",
    imagePreference:
      raw.imagePreference === "catalog_first" || raw.imagePreference === "both"
        ? raw.imagePreference
        : "scanned_first",
    connectionId: raw.connectionId || "all",
    setName: raw.setName || "all",
    rarity: raw.rarity || "all",
    finish: raw.finish || "all",
    priority: Number.isFinite(Number(raw.priority)) ? Number(raw.priority) : 100,
    descriptionFormat: raw.descriptionFormat === "html" ? "html" : "plain",
    itemSpecifics: Array.isArray(raw.itemSpecifics)
      ? raw.itemSpecifics
          .filter((e) => e && typeof e === "object")
          .map((e) => ({
            name: String(e.name ?? ""),
            value: String(e.value ?? ""),
          }))
      : [],
    conditionDescription: raw.conditionDescription ?? "",
    shippingPolicyId: raw.shippingPolicyId ?? "",
    returnPolicyId: raw.returnPolicyId ?? "",
    paymentPolicyId: raw.paymentPolicyId ?? "",
    listingFormat:
      raw.listingFormat === "auction" || raw.listingFormat === "storefront"
        ? raw.listingFormat
        : raw.listingFormat === "fixed_price"
          ? "fixed_price"
          : listingType,
    productType: raw.productType ?? "",
    vendor: raw.vendor ?? "",
    templateTags: Array.isArray(raw.templateTags)
      ? raw.templateTags.map((t) => String(t)).filter(Boolean)
      : [],
    collections: Array.isArray(raw.collections)
      ? raw.collections.map((t) => String(t)).filter(Boolean)
      : [],
    seoTitleTemplate: raw.seoTitleTemplate ?? "",
    seoDescriptionTemplate: raw.seoDescriptionTemplate ?? "",
    productStatus: raw.productStatus === "draft" ? "draft" : "active",
    inventoryTracking: raw.inventoryTracking !== false,
    isDefault: Boolean(raw.isDefault),
    isBuiltin: builtin,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    currentVersion: Math.max(1, Number(raw.currentVersion ?? 1) || 1),
    versions: Array.isArray(raw.versions)
      ? raw.versions
          .filter((v) => v && typeof v === "object" && v.snapshot)
          .slice(-10)
      : [],
  };
}
