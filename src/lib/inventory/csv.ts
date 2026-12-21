import { SUPPORTED_GAME_SLUGS } from "@/lib/config/games";

export const INVENTORY_CSV_HEADERS = [
  "SKU",
  "Game",
  "CardName",
  "Set",
  "CardNumber",
  "Language",
  "Rarity",
  "Finish",
  "Condition",
  "Quantity",
  "AcquisitionCost",
  "MarketPrice",
  "ListingPrice",
  "Currency",
  "Location",
] as const;

export type InventoryCsvField = (typeof INVENTORY_CSV_HEADERS)[number];

export interface ParsedCsvData {
  headers: string[];
  rows: string[][];
}

export interface ValidatedImportRow {
  rowIndex: number;
  sku: string | null;
  game_slug: string;
  card_name: string;
  set_name: string | null;
  card_number: string | null;
  language: string;
  rarity: string | null;
  finish: string | null;
  condition:
    | "near_mint"
    | "lightly_played"
    | "moderately_played"
    | "heavily_played"
    | "damaged";
  quantity: number;
  acquisition_cost: number | null;
  estimated_market_value: number | null;
  listing_price: number | null;
  currency: string;
  location_code: string | null;
  errors: string[];
  isDuplicateInFile: boolean;
  isExistingSku: boolean;
}

const GAME_ALIASES: Record<string, string> = {
  pokemon: "pokemon",
  "pokémon": "pokemon",
  pkmn: "pokemon",
  mtg: "mtg",
  "magic": "mtg",
  "magic: the gathering": "mtg",
  "magic the gathering": "mtg",
  yugioh: "yugioh",
  "yu-gi-oh!": "yugioh",
  "yu-gi-oh": "yugioh",
  riftbound: "riftbound",
  lorcana: "lorcana",
  "disney lorcana": "lorcana",
  "one piece": "one-piece",
  "one-piece": "one-piece",
  naruto: "naruto",
  "star wars: unlimited": "star-wars-unlimited",
  "star wars unlimited": "star-wars-unlimited",
  "star-wars-unlimited": "star-wars-unlimited",
  "flesh and blood": "flesh-and-blood",
  "flesh-and-blood": "flesh-and-blood",
  fab: "flesh-and-blood",
  digimon: "digimon",
  "dragon ball super": "dragon-ball-super",
  "dragon-ball-super": "dragon-ball-super",
  dbs: "dragon-ball-super",
  sports: "sports",
  "sports cards": "sports",
};

const CONDITION_ALIASES: Record<
  string,
  ValidatedImportRow["condition"]
> = {
  nm: "near_mint",
  "near mint": "near_mint",
  near_mint: "near_mint",
  mint: "near_mint",
  lp: "lightly_played",
  "lightly played": "lightly_played",
  lightly_played: "lightly_played",
  mp: "moderately_played",
  "moderately played": "moderately_played",
  moderately_played: "moderately_played",
  hp: "heavily_played",
  "heavily played": "heavily_played",
  heavily_played: "heavily_played",
  dmg: "damaged",
  damaged: "damaged",
};

/**
 * RFC-4180 compliant CSV parser supporting quoted commas, escaped quotes, and CRLF/LF.
 */
export function parseCsvText(input: string): ParsedCsvData {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  const text = input.replace(/^\uFEFF/, "");

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(cell.trim());
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
      cell = "";
      i += 1;
    } else if (ch === "\n") {
      row.push(cell.trim());
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((v) => v !== "")) rows.push(row);

  if (rows.length === 0) {
    return { headers: [], rows: [] };
  }

  return {
    headers: rows[0],
    rows: rows.slice(1),
  };
}

export function autoMapCsvHeaders(
  headers: string[]
): Record<InventoryCsvField, number | null> {
  const mapping = {} as Record<InventoryCsvField, number | null>;
  const normalizedHeaders = headers.map((h) =>
    h.toLowerCase().replace(/[^a-z0-9]/g, "")
  );

  for (const field of INVENTORY_CSV_HEADERS) {
    const target = field.toLowerCase().replace(/[^a-z0-9]/g, "");
    const idx = normalizedHeaders.findIndex((h) => h === target);
    mapping[field] = idx >= 0 ? idx : null;
  }
  return mapping;
}

function parseOptionalNumber(
  raw: string | undefined,
  fieldLabel: string,
  errors: string[]
): number | null {
  if (!raw || raw.trim() === "") return null;
  const cleaned = raw.replace(/[$,\s]/g, "");
  const num = Number(cleaned);
  if (Number.isNaN(num) || num < 0) {
    errors.push(`${fieldLabel} must be a valid non-negative number`);
    return null;
  }
  return Number(num.toFixed(2));
}

export function validateCsvRows(
  rows: string[][],
  mapping: Record<InventoryCsvField, number | null>,
  existingSkus: Set<string>,
  defaultCurrency = "USD"
): ValidatedImportRow[] {
  const seenSkus = new Set<string>();

  return rows.map((rawRow, idx) => {
    const errors: string[] = [];
    const get = (field: InventoryCsvField): string => {
      const colIdx = mapping[field];
      if (colIdx === null || colIdx === undefined) return "";
      return (rawRow[colIdx] ?? "").trim();
    };

    const skuRaw = get("SKU");
    const sku = skuRaw ? skuRaw.toUpperCase() : null;
    const isDuplicateInFile = Boolean(sku && seenSkus.has(sku));
    if (sku) seenSkus.add(sku);
    const isExistingSku = Boolean(sku && existingSkus.has(sku));

    const gameRaw = get("Game").toLowerCase();
    const gameSlug =
      GAME_ALIASES[gameRaw] ??
      (SUPPORTED_GAME_SLUGS.has(gameRaw) ? gameRaw : "");
    if (!gameSlug) {
      errors.push(
        `Unsupported or missing Game "${get("Game")}" (use e.g. pokemon, mtg, yugioh, lorcana, one-piece, sports)`
      );
    }

    const cardName = get("CardName");
    if (!cardName) {
      errors.push("CardName is required");
    }

    const condRaw = get("Condition").toLowerCase();
    const condition = condRaw
      ? CONDITION_ALIASES[condRaw]
      : "near_mint";
    if (!condition) {
      errors.push(
        `Invalid Condition "${get("Condition")}" (use Near Mint, Lightly Played, Moderately Played, Heavily Played, or Damaged)`
      );
    }

    const qtyRaw = get("Quantity");
    const qtyNum = qtyRaw === "" ? 1 : Number(qtyRaw);
    if (!Number.isInteger(qtyNum) || qtyNum < 0) {
      errors.push("Quantity must be a whole number >= 0");
    }

    const acquisitionCost = parseOptionalNumber(
      get("AcquisitionCost"),
      "AcquisitionCost",
      errors
    );
    const marketPrice = parseOptionalNumber(
      get("MarketPrice"),
      "MarketPrice",
      errors
    );
    const listingPrice = parseOptionalNumber(
      get("ListingPrice"),
      "ListingPrice",
      errors
    );

    const currencyRaw = get("Currency").toUpperCase();
    const currency =
      currencyRaw.length === 3 ? currencyRaw : defaultCurrency.toUpperCase();

    return {
      rowIndex: idx + 2, // 1-based line number including header
      sku,
      game_slug: gameSlug || "pokemon",
      card_name: cardName,
      set_name: get("Set") || null,
      card_number: get("CardNumber") || null,
      language: (get("Language") || "en").toLowerCase().slice(0, 10),
      rarity: get("Rarity") || null,
      finish: get("Finish") || null,
      condition: condition || "near_mint",
      quantity: Number.isInteger(qtyNum) && qtyNum >= 0 ? qtyNum : 0,
      acquisition_cost: acquisitionCost,
      estimated_market_value: marketPrice,
      listing_price: listingPrice,
      currency,
      location_code: get("Location") || null,
      errors,
      isDuplicateInFile,
      isExistingSku,
    };
  });
}

function escapeCsvCell(val: unknown): string {
  const s = val === null || val === undefined ? "" : String(val);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildInventoryTemplateCsv(): string {
  const sample = [
    "DL-PKM-0001",
    "pokemon",
    "Charizard",
    "Base Set",
    "4/102",
    "en",
    "Rare Holo",
    "holo",
    "Near Mint",
    "1",
    "220.00",
    "325.00",
    "349.99",
    "USD",
    "WH1-A-B1",
  ];
  return [
    INVENTORY_CSV_HEADERS.join(","),
    sample.map(escapeCsvCell).join(","),
  ].join("\n");
}

export interface ExportableInventoryItem {
  sku: string;
  game_slug: string;
  card_name: string;
  set_name: string | null;
  card_number: string | null;
  language: string;
  rarity: string | null;
  finish: string | null;
  condition: string;
  quantity: number;
  acquisition_cost: number | null;
  estimated_market_value: number | null;
  listing_price: number | null;
  currency: string;
  location_code?: string | null;
}

export function exportInventoryToCsv(items: ExportableInventoryItem[]): string {
  const rows = items.map((item) =>
    [
      item.sku,
      item.game_slug,
      item.card_name,
      item.set_name ?? "",
      item.card_number ?? "",
      item.language,
      item.rarity ?? "",
      item.finish ?? "",
      item.condition,
      item.quantity,
      item.acquisition_cost ?? "",
      item.estimated_market_value ?? "",
      item.listing_price ?? "",
      item.currency,
      item.location_code ?? "",
    ]
      .map(escapeCsvCell)
      .join(",")
  );

  return [INVENTORY_CSV_HEADERS.join(","), ...rows].join("\n");
}
