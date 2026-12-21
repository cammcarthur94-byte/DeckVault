import { SUPPORTED_GAME_SLUGS } from "@/lib/config/games";
import {
  IMPORT_FIELDS,
  type ColumnMapping,
  type DetectionConfidence,
  type ImportCondition,
  type ImportField,
  type ImportRowOverride,
  type NormalizedImportRow,
  type PlatformDetection,
  type PlatformId,
  type PlatformInfo,
  type ResolvedPlatformId,
} from "@/lib/inventory/import/types";

export function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const GENERIC_HEADER_ALIASES: Partial<Record<ImportField, string[]>> = {
  cardName: ["Card Name", "Name", "Product Name", "Card", "Card Title"],
  game: ["Game", "Product Line", "Game Type", "Category"],
  setName: ["Set", "Set Name", "Expansion"],
  setCode: ["Set Code", "Set Abbreviation", "Set ID"],
  collectorNumber: ["Card Number", "Collector Number", "Number", "Card No", "Collector No"],
  rarity: ["Rarity"],
  language: ["Language", "Lang"],
  finish: ["Finish", "Foil", "Foil Type"],
  printing: ["Printing", "Print", "Variant"],
  edition: ["Edition"],
  condition: ["Condition", "Card Condition"],
  quantity: ["Quantity", "Qty", "Total Quantity", "Count"],
  sku: ["SKU", "Custom SKU", "Item SKU"],
  productId: ["Product ID", "Binder ID"],
  tcgplayerProductId: ["TCGplayer Product ID", "TCGplayer ID"],
  tcgplayerSkuId: ["TCGplayer SKU ID", "SKU ID"],
  scryfallId: ["Scryfall ID"],
  marketPrice: ["Market Price", "TCG Market Price", "Market Value"],
  listingPrice: ["Listing Price", "Price", "Current Price", "TCG Marketplace Price", "My Store Price"],
  acquisitionCost: ["Acquisition Cost", "Purchase Price", "Cost"],
  currency: ["Currency", "Purchase Price Currency", "Purchase Currency"],
  location: ["Location", "Inventory Location", "Binder Name", "Binder", "Bin"],
  imageUrl: ["Image URL", "Photo URL", "Image"],
  marketplaceListingId: ["Marketplace Listing ID", "Listing ID", "Variant ID"],
};

export const PLATFORM_INFO: Record<ResolvedPlatformId, PlatformInfo> = {
  tcgplayer: {
    id: "tcgplayer",
    name: "TCGplayer",
    verified: true,
    schemaNote:
      "Mapped from TCGplayer's documented inventory CSV glossary. TCGplayer ID is a product-level ID; finish is read from the condition text when no separate finish column exists.",
    signatureHeaders: ["TCGplayer ID", "Product Line", "Product Name", "Total Quantity"],
    mapping: {
      tcgplayerProductId: ["TCGplayer ID"],
      game: ["Product Line"],
      setName: ["Set Name"],
      cardName: ["Product Name", "Title"],
      collectorNumber: ["Number"],
      rarity: ["Rarity"],
      condition: ["Condition"],
      quantity: ["Total Quantity"],
      marketPrice: ["TCG Market Price"],
      listingPrice: ["TCG Marketplace Price", "My Store Price"],
      imageUrl: ["Photo URL"],
    },
  },
  manabox: {
    id: "manabox",
    name: "ManaBox",
    verified: true,
    schemaNote:
      "Mapped from ManaBox's documented supported columns and public ManaBox CSV header samples. Scryfall ID is the verified printing identifier.",
    signatureHeaders: ["Scryfall ID", "ManaBox ID", "Set code", "Collector number"],
    mapping: {
      cardName: ["Name", "Card name"],
      setCode: ["Set code"],
      setName: ["Set name"],
      collectorNumber: ["Collector number", "Card number"],
      finish: ["Foil"],
      rarity: ["Rarity"],
      quantity: ["Quantity"],
      productId: ["ManaBox ID"],
      scryfallId: ["Scryfall ID"],
      acquisitionCost: ["Purchase price"],
      condition: ["Condition"],
      language: ["Language"],
      currency: ["Purchase price currency", "Purchase currency"],
      location: ["Binder Name"],
    },
  },
  binderpos: {
    id: "binderpos",
    name: "BinderPOS",
    verified: true,
    schemaNote:
      "Mapped from TCGplayer/BinderPOS documented product CSV headers: Binder ID is product-level, Variant ID is variant-level, and Variant Title may contain condition or finish words.",
    signatureHeaders: ["Game Type", "Binder ID", "Variant Title", "Card Name", "Set Name"],
    mapping: {
      game: ["Game Type"],
      productId: ["Binder ID"],
      condition: ["Variant Title"],
      finish: ["Variant Title"],
      cardName: ["Card Name"],
      setName: ["Set Name"],
      quantity: ["In stock", "In Stock", "Add Stock", "Set Stock"],
      listingPrice: ["Current Price"],
      sku: ["SKU"],
      marketplaceListingId: ["Variant ID"],
    },
  },
  generic: {
    id: "generic",
    name: "Generic CSV",
    verified: true,
    schemaNote:
      "Generic aliases for DeckLedger and common CSV column names. Review every mapping before import.",
    signatureHeaders: [],
    mapping: GENERIC_HEADER_ALIASES,
  },
  sortswift: {
    id: "sortswift",
    name: "SortSwift",
    verified: false,
    schemaNote:
      "No public verified list of SortSwift export headers was found; SortSwift also allows custom renamed columns. Generic suggestions are offered, but review and map every column manually.",
    signatureHeaders: [],
    mapping: GENERIC_HEADER_ALIASES,
  },
  tcgautomate: {
    id: "tcgautomate",
    name: "TCG Automate",
    verified: false,
    schemaNote:
      "No public verified TCG Automate inventory-export header list was found. Use manual column mapping; TCG Automate's published ManaBox import guide is not treated as an export schema.",
    signatureHeaders: [],
    mapping: GENERIC_HEADER_ALIASES,
  },
};

function headerSet(headers: string[]): Set<string> {
  return new Set(headers.map(normalizeHeader));
}

function hasAll(set: Set<string>, names: string[]): boolean {
  return names.every((name) => set.has(normalizeHeader(name)));
}

function mapWithAliases(
  headers: string[],
  aliases: Partial<Record<ImportField, string[]>>
): ColumnMapping {
  const normalizedHeaders = headers.map(normalizeHeader);
  const mapping = {} as ColumnMapping;
  for (const field of IMPORT_FIELDS) {
    const candidates = aliases[field] ?? [];
    let found: number | null = null;
    for (const candidate of candidates) {
      const normalized = normalizeHeader(candidate);
      const idx = normalizedHeaders.findIndex((header) => header === normalized);
      if (idx >= 0) {
        found = idx;
        break;
      }
    }
    mapping[field] = found;
  }
  // Resolve accidental duplicate column assignments by preferring earlier aliases.
  const used = new Set<number>();
  for (const field of IMPORT_FIELDS) {
    const idx = mapping[field];
    if (idx !== null && used.has(idx)) mapping[field] = null;
    else if (idx !== null) used.add(idx);
  }
  return mapping;
}

export function buildColumnMapping(
  platform: ResolvedPlatformId,
  headers: string[]
): ColumnMapping {
  const info = PLATFORM_INFO[platform];
  const mapping = mapWithAliases(headers, info.mapping);
  // BinderPOS uses Variant Title for both condition and finish parsing.
  if (platform === "binderpos") {
    const normalized = headers.map(normalizeHeader);
    const titleIdx = normalized.indexOf(normalizeHeader("Variant Title"));
    if (titleIdx >= 0) {
      mapping.condition = titleIdx;
      mapping.finish = titleIdx;
    }
  }
  return mapping;
}

export function mergeColumnMapping(
  base: ColumnMapping,
  custom?: Record<string, number | null> | null
): ColumnMapping {
  if (!custom) return { ...base };
  const next = { ...base };
  for (const field of IMPORT_FIELDS) {
    if (field in custom) {
      const value = custom[field];
      next[field] = typeof value === "number" && value >= 0 ? value : null;
    }
  }
  return next;
}

export function detectPlatform(headers: string[]): PlatformDetection {
  const set = headerSet(headers);

  const tcgplayerSignature =
    set.has(normalizeHeader("TCGplayer ID")) &&
    (set.has(normalizeHeader("Product Name")) ||
      set.has(normalizeHeader("Product Line")) ||
      set.has(normalizeHeader("Total Quantity")) ||
      set.has(normalizeHeader("TCG Market Price")));
  const manaboxSignature =
    (set.has(normalizeHeader("Scryfall ID")) &&
      (set.has(normalizeHeader("ManaBox ID")) ||
        set.has(normalizeHeader("Purchase price currency")) ||
        (set.has(normalizeHeader("Set code")) &&
          set.has(normalizeHeader("Collector number"))))) ||
    (hasAll(set, ["Scryfall ID", "Set code", "Collector number", "Foil", "Condition"]) &&
      set.has(normalizeHeader("Name")));
  const binderposSignature =
    hasAll(set, ["Game Type", "Binder ID", "Variant Title"]) ||
    (hasAll(set, ["Game Type", "Binder ID", "Card Name", "Set Name"]) &&
      (set.has(normalizeHeader("SKU")) || set.has(normalizeHeader("Current Price"))));

  const candidates: ResolvedPlatformId[] = [];
  if (manaboxSignature) candidates.push("manabox");
  if (tcgplayerSignature) candidates.push("tcgplayer");
  if (binderposSignature) candidates.push("binderpos");

  const genericCore = ["Card Name", "Name", "Product Name", "Quantity", "Condition", "Set Name"];
  const recognized = genericCore.filter((h) => set.has(normalizeHeader(h))).length;
  const genericMapping = buildColumnMapping("generic", headers);
  const mappedCount = IMPORT_FIELDS.filter((field) => genericMapping[field] !== null).length;

  if (candidates.length > 0) {
    const platform = candidates[0];
    const confidence: DetectionConfidence = "high";
    return {
      platform,
      confidence,
      candidates,
      verified: PLATFORM_INFO[platform].verified,
      message: `${PLATFORM_INFO[platform].name} export detected from its documented headers.`,
      mapping: buildColumnMapping(platform, headers),
      needsConfirmation: candidates.length > 1,
    };
  }

  if (mappedCount >= 2 || recognized >= 2 || (set.has(normalizeHeader("Scryfall ID")) && set.has(normalizeHeader("Name")))) {
    const hasIdentity = genericMapping.cardName !== null || genericMapping.scryfallId !== null;
    const confidence: DetectionConfidence =
      hasIdentity && (mappedCount >= 3 || genericMapping.quantity !== null || recognized >= 3)
        ? "medium"
        : "low";
    return {
      platform: "generic",
      confidence,
      candidates: ["generic"],
      verified: true,
      message:
        confidence === "medium"
          ? "Generic CSV headers recognized. Choose a platform if this file came from a specific tool."
          : "Column headers are only partly recognized. Choose a platform or map the columns manually.",
      mapping: genericMapping,
      needsConfirmation: true,
    };
  }

  return {
    platform: "generic",
    confidence: "none",
    candidates: [],
    verified: false,
    message:
      "Platform could not be identified. Choose the format or map the columns manually before continuing.",
    mapping: buildColumnMapping("generic", headers),
    needsConfirmation: true,
  };
}

export function resolvePlatform(
  platform: PlatformId | undefined,
  headers: string[]
): PlatformDetection {
  if (!platform || platform === "auto") return detectPlatform(headers);
  const info = PLATFORM_INFO[platform];
  return {
    platform,
    confidence: info.verified ? "high" : "low",
    candidates: [platform],
    verified: info.verified,
    message: info.schemaNote,
    mapping: buildColumnMapping(platform, headers),
    needsConfirmation: !info.verified,
  };
}

const GAME_ALIASES: Record<string, string> = {
  pokemon: "pokemon",
  "pokémon": "pokemon",
  pkmn: "pokemon",
  "pokemon tcg": "pokemon",
  "pokemon card game": "pokemon",
  mtg: "mtg",
  magic: "mtg",
  "magic the gathering": "mtg",
  "magic: the gathering": "mtg",
  "magic: the gathering (mtg)": "mtg",
  yugioh: "yugioh",
  "yu gi oh": "yugioh",
  "yu-gi-oh": "yugioh",
  "yu-gi-oh!": "yugioh",
  "yu gi oh!": "yugioh",
  riftbound: "riftbound",
  "rift bound": "riftbound",
  lorcana: "lorcana",
  "disney lorcana": "lorcana",
  "disney lorcana tcg": "lorcana",
  "one piece": "one-piece",
  "one-piece": "one-piece",
  "one piece card game": "one-piece",
  onepiece: "one-piece",
  naruto: "naruto",
  "star wars unlimited": "star-wars-unlimited",
  "star wars: unlimited": "star-wars-unlimited",
  "star-wars-unlimited": "star-wars-unlimited",
  swu: "star-wars-unlimited",
  "flesh and blood": "flesh-and-blood",
  "flesh-and-blood": "flesh-and-blood",
  fab: "flesh-and-blood",
  digimon: "digimon",
  "digimon card game": "digimon",
  "dragon ball super": "dragon-ball-super",
  "dragon-ball-super": "dragon-ball-super",
  "dragon ball super card game": "dragon-ball-super",
  dbs: "dragon-ball-super",
  sports: "sports",
  "sports cards": "sports",
};

export function normalizeGame(value: string | null | undefined): string | null {
  const raw = (value ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
  if (!raw) return null;
  if (GAME_ALIASES[raw]) return GAME_ALIASES[raw];
  if (SUPPORTED_GAME_SLUGS.has(raw)) return raw;
  return null;
}

const CONDITION_ALIASES: Record<string, ImportCondition> = {
  nm: "near_mint",
  near_mint: "near_mint",
  nearmint: "near_mint",
  mint: "near_mint",
  m: "near_mint",
  "near mint": "near_mint",
  lp: "lightly_played",
  sp: "lightly_played",
  slightly_played: "lightly_played",
  slightlyplayed: "lightly_played",
  "lightly played": "lightly_played",
  lightly_played: "lightly_played",
  excellent: "lightly_played",
  light_played: "lightly_played",
  mp: "moderately_played",
  "moderately played": "moderately_played",
  moderately_played: "moderately_played",
  good: "moderately_played",
  hp: "heavily_played",
  "heavily played": "heavily_played",
  heavily_played: "heavily_played",
  played: "heavily_played",
  dmg: "damaged",
  damaged: "damaged",
  poor: "damaged",
  dm: "damaged",
};

export function normalizeCondition(
  raw: string | null | undefined
): ImportCondition | null {
  const cleaned = (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ");
  if (!cleaned) return null;
  if (CONDITION_ALIASES[cleaned]) return CONDITION_ALIASES[cleaned];
  const commaBase = cleaned.split(",")[0].trim();
  return CONDITION_ALIASES[commaBase] ?? null;
}

function conditionWithoutFinish(
  raw: string
): { conditionRaw: string; finishHint: string | null } {
  let text = raw.trim().toLowerCase();
  let finishHint: string | null = null;
  const finishPatterns: Array<{ pattern: RegExp; finish: string }> = [
    { pattern: /\breverse[\s_-]*holo(?:foil)?\b/, finish: "reverse_holo" },
    { pattern: /\bfoil[\s_-]*etched\b|\betched\b/, finish: "etched" },
    { pattern: /\bnon[\s_-]*foil(?:ing)?\b|\bnormal\b/, finish: "non-foil" },
    { pattern: /\bholo(?:foil)?\b|\bfoil\b/, finish: "foil" },
  ];
  for (const { pattern, finish } of finishPatterns) {
    if (pattern.test(text)) {
      finishHint = finishHint ?? finish;
      text = text.replace(new RegExp(pattern.source, "g"), " ").replace(/\s+/g, " ").trim();
    }
  }
  return { conditionRaw: text, finishHint };
}

export function normalizeFinish(
  raw: string | null | undefined
): string | null {
  const value = (raw ?? "").trim().toLowerCase();
  if (!value) return null;
  if (/\breverse[\s_-]*holo(?:foil)?\b/.test(value)) return "reverse_holo";
  if (/\betched\b/.test(value)) return "etched";
  if (/\bnon[\s_-]*foil|\bnonfoil|\bnormal\b|^(?:no|false)$/.test(value)) return "non-foil";
  if (/\bfoil\b|\bholo(?:foil)?\b|^(?:yes|true)$/.test(value)) return "foil";
  return value;
}

const LANGUAGE_ALIASES: Record<string, string> = {
  english: "en",
  en: "en",
  eng: "en",
  japanese: "ja",
  jp: "ja",
  ja: "ja",
  jpn: "ja",
  french: "fr",
  fr: "fr",
  fra: "fr",
  german: "de",
  de: "de",
  deu: "de",
  spanish: "es",
  sp: "es",
  es: "es",
  esp: "es",
  italian: "it",
  it: "it",
  ital: "it",
  portuguese: "pt",
  pt: "pt",
  por: "pt",
  korean: "ko",
  ko: "ko",
  kor: "ko",
  chinese: "zh",
  zh: "zh",
  zho: "zh",
  simplified_chinese: "zh",
  traditional_chinese: "zh-tw",
  "zh-cn": "zh",
  "zh-tw": "zh-tw",
  russian: "ru",
  ru: "ru",
};

export function normalizeLanguage(
  raw: string | null | undefined,
  fallback = "en"
): string {
  const value = (raw ?? "").trim().toLowerCase();
  if (!value) return fallback;
  return LANGUAGE_ALIASES[value] ?? value.slice(0, 12);
}

export function normalizeCurrency(
  raw: string | null | undefined,
  fallback = "USD"
): { currency: string; error: string | null } {
  const value = (raw ?? "").trim().toUpperCase();
  if (!value) return { currency: fallback.toUpperCase(), error: null };
  const symbols: Record<string, string> = {
    "$": "USD",
    "US$": "USD",
    "€": "EUR",
    "£": "GBP",
    "¥": "JPY",
    "C$": "CAD",
    "A$": "AUD",
  };
  if (symbols[value]) return { currency: symbols[value], error: null };
  if (/^[A-Z]{3}$/.test(value)) return { currency: value, error: null };
  return {
    currency: fallback.toUpperCase(),
    error: `Currency "${raw}" must be a 3-letter code such as USD or EUR`,
  };
}

export function normalizeCollectorNumber(
  raw: string | null | undefined
): string | null {
  const value = (raw ?? "")
    .trim()
    .replace(/^#/, "")
    .replace(/\s+/g, "")
    .toUpperCase();
  return value || null;
}

function parseOptionalPrice(
  raw: string | null | undefined,
  label: string,
  errors: string[]
): number | null {
  const value = (raw ?? "").trim();
  if (!value || /^(?:n\/?a|-|—|none)$/i.test(value)) return null;
  const cleaned = value.replace(/[$€£¥,\s]/g, "");
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) {
    errors.push(`${label} must be a valid non-negative number`);
    return null;
  }
  return Number(num.toFixed(2));
}

export function normalizePrinting(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
  if (!value || value === "normal" || value === "standard") return value === "" ? null : "standard";
  if (/(?:1st|first)\s*edition/.test(value)) return "1st_edition";
  if (/reverse\s*holo/.test(value)) return "reverse_holo";
  if (/full\s*art/.test(value)) return "full_art";
  if (/alt(?:ernate)?\s*art/.test(value)) return "alt_art";
  if (/borderless/.test(value)) return "borderless";
  if (/showcase/.test(value)) return "showcase";
  if (/extended\s*art/.test(value)) return "extended_art";
  if (/promo/.test(value)) return "promo";
  return value;
}

function normalizeEdition(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
  if (!value) return null;
  if (/(?:1st|first)\s*edition/.test(value)) return "1st_edition";
  return value;
}

function normalizeIdentifier(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim();
  return value || null;
}

export function normalizeImportRow(params: {
  rawRow: string[];
  rawValues: Record<string, string>;
  mapping: ColumnMapping;
  overrides?: ImportRowOverride | null;
  defaultCurrency?: string;
  rowIndex: number;
}): NormalizedImportRow {
  const { rawRow, rawValues, mapping, overrides, rowIndex } = params;
  const defaultCurrency = params.defaultCurrency || "USD";
  const errors: string[] = [];
  const warnings: string[] = [];

  const get = (field: ImportField): string => {
    if (overrides && field in overrides) {
      const override = overrides[field as keyof ImportRowOverride];
      if (override !== null && override !== undefined) return String(override).trim();
    }
    const idx = mapping[field];
    if (idx === null || idx === undefined) return "";
    return (rawRow[idx] ?? "").trim();
  };

  const manualCardName =
    overrides?.manualConfirmed &&
    overrides.manualCandidate &&
    !("cardName" in overrides)
      ? overrides.manualCandidate.cardName
      : "";
  const cardNameRaw = manualCardName || get("cardName");
  const cardName = cardNameRaw || null;
  if (!cardName) errors.push("Card Name is required");

  const gameRaw = get("game");
  let gameSlug = normalizeGame(gameRaw);
  if (!gameSlug && normalizeIdentifier(get("scryfallId"))) {
    gameSlug = "mtg";
  }
  if (!gameSlug) {
    errors.push(
      gameRaw
        ? `Unsupported Game "${gameRaw}"`
        : "Game is required (use pokemon, mtg, yugioh, lorcana, one-piece, etc.)"
    );
  }

  const conditionRawFull = get("condition");
  const parsedCondition = conditionWithoutFinish(conditionRawFull);
  let condition: ImportCondition | null = null;
  if (conditionRawFull) {
    condition = normalizeCondition(parsedCondition.conditionRaw);
    if (!condition) {
      errors.push(
        `Invalid Condition "${conditionRawFull}" (use Near Mint, Lightly Played, Moderately Played, Heavily Played, or Damaged)`
      );
    }
  } else {
    condition = "near_mint";
    warnings.push("Condition missing; defaulted to Near Mint");
  }

  const explicitFinish = get("finish");
  const finishColumnIsConditionColumn =
    explicitFinish !== "" &&
    explicitFinish === conditionRawFull &&
    mapping.finish !== null &&
    mapping.finish === mapping.condition;
  const finish = finishColumnIsConditionColumn
    ? parsedCondition.finishHint
    : normalizeFinish(explicitFinish) ?? parsedCondition.finishHint ?? null;
  if (
    !finishColumnIsConditionColumn &&
    finish &&
    parsedCondition.finishHint &&
    explicitFinish &&
    finish !== parsedCondition.finishHint
  ) {
    warnings.push(
      `Finish "${explicitFinish}" differs from condition text finish "${parsedCondition.finishHint}"`
    );
  }

  const qtyRaw = get("quantity");
  let quantity = 1;
  if (qtyRaw !== "") {
    const parsedQty = Number(qtyRaw.replace(/,/g, ""));
    if (!Number.isInteger(parsedQty) || parsedQty < 0 || parsedQty > 100000) {
      errors.push("Quantity must be a whole number from 0 to 100000");
      quantity = 0;
    } else {
      quantity = parsedQty;
    }
  } else {
    warnings.push("Quantity missing; defaulted to 1");
  }

  const acquisitionCost = parseOptionalPrice(
    get("acquisitionCost"),
    "Acquisition Cost",
    errors
  );
  const marketPrice = parseOptionalPrice(get("marketPrice"), "Market Price", errors);
  const listingPrice = parseOptionalPrice(get("listingPrice"), "Listing Price", errors);

  const currencyResult = normalizeCurrency(get("currency"), defaultCurrency);
  if (currencyResult.error) errors.push(currencyResult.error);

  const scryfallId = normalizeIdentifier(get("scryfallId"));
  if (
    scryfallId &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(scryfallId)
  ) {
    errors.push(`Scryfall ID "${scryfallId}" is not a valid Scryfall UUID`);
  }

  const languageRaw = get("language");
  if (!languageRaw) warnings.push("Language missing; defaulted to English");

  const rawRowWithOverrides = rawRow.map((value, index) => {
    for (const field of IMPORT_FIELDS) {
      if (mapping[field] === index && overrides && field in overrides) {
        const override = overrides[field as keyof ImportRowOverride];
        if (override !== null && override !== undefined) return String(override);
      }
    }
    return value;
  });

  return {
    rowIndex,
    rawRow: rawRowWithOverrides,
    rawValues,
    cardName,
    gameSlug,
    setName: get("setName") || null,
    setCode: get("setCode") ? get("setCode").toUpperCase().replace(/\s+/g, "") : null,
    collectorNumber: normalizeCollectorNumber(get("collectorNumber")),
    rarity: get("rarity") || null,
    language: normalizeLanguage(languageRaw),
    finish,
    printing: normalizePrinting(get("printing")),
    edition: normalizeEdition(get("edition")),
    condition,
    quantity,
    sku: get("sku") ? get("sku").toUpperCase() : null,
    productId: normalizeIdentifier(get("productId")),
    tcgplayerProductId: normalizeIdentifier(get("tcgplayerProductId")),
    tcgplayerSkuId: normalizeIdentifier(get("tcgplayerSkuId")),
    scryfallId,
    marketPrice,
    listingPrice,
    acquisitionCost,
    currency: currencyResult.currency,
    location: get("location") || null,
    imageUrl: normalizeIdentifier(get("imageUrl")),
    marketplaceListingId: normalizeIdentifier(get("marketplaceListingId")),
    errors,
    warnings,
    importFingerprint: "",
    manualCandidate: overrides?.manualCandidate ?? null,
    manualConfirmed: Boolean(overrides?.manualConfirmed),
    selectedCandidate: overrides?.selectedCandidate ?? null,
  };
}

export function buildRawValues(
  headers: string[],
  rawRow: string[]
): Record<string, string> {
  const values: Record<string, string> = {};
  const counts = new Map<string, number>();
  headers.forEach((header, index) => {
    const base = header.trim() || `Column ${index + 1}`;
    const count = (counts.get(base) ?? 0) + 1;
    counts.set(base, count);
    const key = count > 1 ? `${base} (${count})` : base;
    values[key] = rawRow[index] ?? "";
  });
  return values;
}

export function getPlatformName(id: ResolvedPlatformId): string {
  return PLATFORM_INFO[id].name;
}

export function getPlatformOptions(): Array<{
  id: PlatformId;
  name: string;
  verified: boolean;
  note: string;
}> {
  return [
    { id: "auto", name: "Auto Detect", verified: true, note: "Detect from CSV headers" },
    ...Object.values(PLATFORM_INFO).map((info) => ({
      id: info.id as PlatformId,
      name: info.name,
      verified: info.verified,
      note: info.schemaNote,
    })),
  ];
}
