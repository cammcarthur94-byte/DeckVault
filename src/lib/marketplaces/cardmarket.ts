import { getEffectivePrice, roundMoney } from "@/lib/pricing/effective-price";

export type CardmarketDelimiter = "," | ";";
export type CardmarketPricingMode = "stored_eur" | "convert_usd";
export type CardmarketHpMapping = "LP" | "PL";

export interface CardmarketSettings {
  /** Internal language code used in the exported Language column. */
  language: string;
  pricingMode: CardmarketPricingMode;
  /** USD to EUR conversion rate, e.g. 0.92 means 1 USD = 0.92 EUR. */
  fxRate: number;
  includeLocation: boolean;
  hpMapping: CardmarketHpMapping;
  delimiter: CardmarketDelimiter;
}

export const DEFAULT_CARDMARKET_SETTINGS: CardmarketSettings = {
  language: "en",
  pricingMode: "stored_eur",
  fxRate: 0.92,
  includeLocation: true,
  hpMapping: "LP",
  delimiter: ",",
};

export const CARDMARKET_LANGUAGE_OPTIONS: ReadonlyArray<{
  code: string;
  label: string;
}> = [
  { code: "en", label: "English" },
  { code: "de", label: "German" },
  { code: "fr", label: "French" },
  { code: "it", label: "Italian" },
  { code: "es", label: "Spanish" },
  { code: "ja", label: "Japanese" },
  { code: "pt", label: "Portuguese" },
  { code: "nl", label: "Dutch" },
  { code: "pl", label: "Polish" },
  { code: "ru", label: "Russian" },
  { code: "ko", label: "Korean" },
  { code: "zh", label: "Chinese Simplified" },
  { code: "zh-tw", label: "Chinese Traditional" },
  { code: "cs", label: "Czech" },
  { code: "hu", label: "Hungarian" },
];

export const CARDMARKET_PRICING_MODE_LABELS: Record<CardmarketPricingMode, string> = {
  stored_eur: "Use stored EUR price",
  convert_usd: "Convert USD effective price to EUR",
};

export const CARDMARKET_HP_MAPPING_LABELS: Record<CardmarketHpMapping, string> = {
  LP: "LP — Light Played",
  PL: "PL — Played",
};

export const CARDMARKET_DELIMITER_LABELS: Record<CardmarketDelimiter, string> = {
  ",": "Comma (,) — standard",
  ";": "Semicolon (;) — European Excel",
};

export const CARDMARKET_CONDITION_MAPPING_ROWS: ReadonlyArray<{
  us: string;
  cardmarket: string;
  note: string;
}> = [
  { us: "Mint", cardmarket: "MT", note: "Mint" },
  { us: "Near Mint (NM)", cardmarket: "NM", note: "Near Mint" },
  { us: "Lightly Played (LP)", cardmarket: "EX", note: "Excellent" },
  { us: "Moderately Played (MP)", cardmarket: "GD", note: "Good" },
  { us: "Heavily Played (HP)", cardmarket: "LP / PL", note: "Light Played or Played" },
  { us: "Damaged (DMG)", cardmarket: "PO", note: "Poor" },
];

const GAME_TO_CARDMARKET: Record<string, string> = {
  pokemon: "Pokémon",
  mtg: "Magic: The Gathering",
  yugioh: "Yu-Gi-Oh!",
  lorcana: "Lorcana",
  "one-piece": "One Piece",
  "flesh-and-blood": "Flesh and Blood",
  digimon: "Digimon",
  "dragon-ball-super": "Dragon Ball Super",
  "star-wars-unlimited": "Star Wars: Unlimited",
  riftbound: "Riftbound",
};

const CONDITION_MAP: Record<string, string> = {
  mint: "MT",
  near_mint: "NM",
  lightly_played: "EX",
  moderately_played: "GD",
  damaged: "PO",
};

const LANGUAGE_CODE_TO_NAME: Record<string, string> = Object.fromEntries(
  CARDMARKET_LANGUAGE_OPTIONS.map((l) => [l.code, l.label])
);

const HEADERS = [
  "Quantity",
  "Name",
  "Expansion",
  "Collector Number",
  "Game",
  "Language",
  "Condition",
  "Is Foil",
  "Is First Edition",
  "Is Reverse Holo",
  "Price",
  "Comment",
  "Cardmarket ID",
  "Scryfall ID",
  "TCGplayer ID",
];

function normalize(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

export function mapConditionToCardmarket(
  condition: string | null | undefined,
  hpMapping: CardmarketHpMapping = "LP"
): string {
  const key = normalize(condition);
  if (key === "heavily_played" || key === "hp" || key === "played") {
    return hpMapping === "PL" ? "PL" : "LP";
  }
  return CONDITION_MAP[key] ?? "NM";
}

export function mapLanguageToCardmarket(
  language: string | null | undefined
): string {
  const key = normalize(language).replace("_", "-");
  if (!key) return "English";
  if (LANGUAGE_CODE_TO_NAME[key]) return LANGUAGE_CODE_TO_NAME[key];
  if (key === "jp") return "Japanese";
  const byName = CARDMARKET_LANGUAGE_OPTIONS.find(
    (option) => normalize(option.label) === key
  );
  return byName ? byName.label : String(language).trim() || "English";
}

export function mapGameToCardmarket(gameSlug: string | null | undefined): string {
  const key = normalize(gameSlug);
  if (GAME_TO_CARDMARKET[key]) return GAME_TO_CARDMARKET[key];
  return String(gameSlug ?? "")
    .split("-")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : part))
    .join(" ");
}

function isSportsGame(gameSlug: string | null | undefined): boolean {
  return normalize(gameSlug).includes("sports");
}

function isFoilFinish(finish: string | null | undefined): boolean {
  const key = normalize(finish);
  if (!key) return false;
  if (
    key.includes("non-foil") ||
    key.includes("nonfoil") ||
    key.includes("non-holo") ||
    key === "normal" ||
    key === "standard"
  ) {
    return false;
  }
  return (
    key.includes("foil") ||
    key.includes("holo") ||
    key.includes("etched") ||
    key.includes("reverse") ||
    key.includes("shiny")
  );
}

function isReverseHolo(
  gameSlug: string | null | undefined,
  finish: string | null | undefined
): boolean {
  if (normalize(gameSlug) !== "pokemon") return false;
  return normalize(finish).includes("reverse");
}

function isFirstEdition(edition: string | null | undefined): boolean {
  const key = normalize(edition);
  if (!key) return false;
  return (
    key === "1st" ||
    key === "first" ||
    key.includes("1st edition") ||
    key.includes("first edition")
  );
}

export function parseCardmarketSettings(raw: unknown): CardmarketSettings {
  let src: Record<string, unknown> = {};
  if (raw && typeof raw === "object") {
    const outer = raw as Record<string, unknown>;
    src =
      outer.cardmarket && typeof outer.cardmarket === "object"
        ? (outer.cardmarket as Record<string, unknown>)
        : outer;
  }
  const languageRaw = normalize(src.language);
  const language = LANGUAGE_CODE_TO_NAME[languageRaw] ? languageRaw : "en";
  const fxRaw = Number(src.fxRate);
  const fxRate =
    Number.isFinite(fxRaw) && fxRaw > 0 && fxRaw < 100
      ? fxRaw
      : DEFAULT_CARDMARKET_SETTINGS.fxRate;
  return {
    language,
    pricingMode:
      src.pricingMode === "convert_usd" ? "convert_usd" : "stored_eur",
    fxRate,
    includeLocation: src.includeLocation !== false,
    hpMapping: src.hpMapping === "PL" ? "PL" : "LP",
    delimiter: src.delimiter === ";" ? ";" : ",",
  };
}

export interface CardmarketExportRow {
  card_name: string;
  game_slug: string | null | undefined;
  set_name?: string | null;
  card_number?: string | null;
  finish?: string | null;
  edition?: string | null;
  condition?: string | null;
  quantity?: number | string | null;
  currency?: string | null;
  manual_price?: number | string | null;
  market_price?: number | string | null;
  estimated_market_value?: number | string | null;
  price_status?: string | null;
  location_path?: string | null;
  location_code?: string | null;
  notes?: string | null;
  cardmarket_id?: string | null;
  scryfall_id?: string | null;
  tcgplayer_id?: string | null;
}

export interface CardmarketExportSummary {
  exported: number;
  skippedUnavailablePrices: number;
  skippedSports: number;
  skippedOther: number;
  pricingMode: CardmarketPricingMode;
  fxRate: number;
  message: string;
}

export interface CardmarketExportResult {
  csv: string;
  filename: string;
  summary: CardmarketExportSummary;
}

export function escapeCsvValue(
  value: unknown,
  delimiter: CardmarketDelimiter = ","
): string {
  const text = value === null || value === undefined ? "" : String(value);
  if (
    text.includes(delimiter) ||
    text.includes('"') ||
    text.includes("\n") ||
    text.includes("\r")
  ) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildCardmarketComment(
  notes: string | null | undefined,
  location: string | null | undefined,
  includeLocation: boolean
): string {
  const parts: string[] = [];
  const cleanNotes = String(notes ?? "").trim();
  if (cleanNotes) parts.push(cleanNotes);
  const cleanLocation = String(location ?? "").trim();
  if (includeLocation && cleanLocation) parts.push(`Loc: ${cleanLocation}`);
  return parts.join(" · ");
}

/**
 * Resolves the EUR export price. Returns null when the card must be skipped:
 * price_status is unavailable, no effective price exists, or the result
 * rounds to 0.00.
 */
function resolveCardmarketEurPrice(
  row: CardmarketExportRow,
  settings: CardmarketSettings
): number | null {
  if (normalize(row.price_status) === "unavailable") return null;
  const effective = getEffectivePrice(row);
  if (effective === null || effective <= 0) return null;

  const currency = String(row.currency ?? "USD").trim().toUpperCase();
  const eur = roundMoney(
    currency === "EUR" ? effective : effective * settings.fxRate
  );
  return eur > 0 ? eur : null;
}

export function exportCardmarketCsv(
  rows: readonly CardmarketExportRow[],
  options?: Partial<CardmarketSettings> | null
): CardmarketExportResult {
  const settings = parseCardmarketSettings(options ?? {});
  const delimiter = settings.delimiter;
  const lines: string[] = [HEADERS.join(delimiter)];

  let exported = 0;
  let skippedUnavailablePrices = 0;
  let skippedSports = 0;
  let skippedOther = 0;

  for (const row of rows) {
    if (isSportsGame(row.game_slug)) {
      skippedSports += 1;
      continue;
    }
    const quantity = Math.floor(Number(row.quantity ?? 0));
    if (!Number.isFinite(quantity) || quantity <= 0) {
      skippedOther += 1;
      continue;
    }
    const price = resolveCardmarketEurPrice(row, settings);
    if (price === null) {
      skippedUnavailablePrices += 1;
      continue;
    }

    const location = row.location_path || row.location_code || "";
    const fields = [
      quantity,
      row.card_name || "",
      row.set_name || "",
      row.card_number || "",
      mapGameToCardmarket(row.game_slug),
      mapLanguageToCardmarket(settings.language),
      mapConditionToCardmarket(row.condition, settings.hpMapping),
      isFoilFinish(row.finish) ? "true" : "false",
      isFirstEdition(row.edition) ? "true" : "false",
      isReverseHolo(row.game_slug, row.finish) ? "true" : "false",
      price.toFixed(2),
      buildCardmarketComment(row.notes, location, settings.includeLocation),
      row.cardmarket_id || "",
      row.scryfall_id || "",
      row.tcgplayer_id || "",
    ];
    lines.push(
      fields.map((field) => escapeCsvValue(field, delimiter)).join(delimiter)
    );
    exported += 1;
  }

  const message =
    `Exported ${exported} cards. Skipped ${skippedUnavailablePrices} cards with unavailable prices and ${skippedSports} unsupported Sports cards.` +
    (skippedOther > 0
      ? ` Skipped ${skippedOther} additional cards with no stock quantity.`
      : "");

  return {
    csv: lines.join("\n"),
    filename: "deckledger-cardmarket-export.csv",
    summary: {
      exported,
      skippedUnavailablePrices,
      skippedSports,
      skippedOther,
      pricingMode: settings.pricingMode,
      fxRate: settings.fxRate,
      message,
    },
  };
}
