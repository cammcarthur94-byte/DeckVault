import { createHash } from "node:crypto";
import type {
  DuplicateStrategy,
  ExistingInventoryItem,
  NormalizedImportRow,
  RowDuplicateInfo,
} from "@/lib/inventory/import/types";
import { normalizeGame } from "@/lib/inventory/import/formats";

function normalizeText(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af/]+/g, " ")
    .trim();
}

export function normalizeVariantFinish(value: string | null | undefined): string {
  const raw = (value ?? "").toLowerCase().trim();
  if (!raw) return "";
  if (raw.includes("reverse")) return "reverse_holo";
  if (raw.includes("etched")) return "etched";
  if (raw.includes("nonfoil") || raw.includes("non-foil") || raw === "normal" || raw === "standard") {
    return "non_foil";
  }
  if (raw.includes("holo") || raw.includes("foil")) return "holo_foil";
  return raw;
}

function normalizeCondition(value: string | null | undefined): string {
  const raw = (value ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  const map: Record<string, string> = {
    nm: "near_mint",
    near_mint: "near_mint",
    mint: "near_mint",
    lp: "lightly_played",
    sp: "lightly_played",
    slightly_played: "lightly_played",
    lightly_played: "lightly_played",
    excellent: "lightly_played",
    mp: "moderately_played",
    moderately_played: "moderately_played",
    good: "moderately_played",
    hp: "heavily_played",
    heavily_played: "heavily_played",
    played: "heavily_played",
    dmg: "damaged",
    damaged: "damaged",
    poor: "damaged",
  };
  return map[raw] ?? raw;
}

export function normalizeCollectorNumberKey(value: string | null | undefined): string {
  return (value ?? "")
    .trim()
    .replace(/^#/, "")
    .replace(/\s+/g, "")
    .split("/")
    .map((part) => part.replace(/^0+(?=\d)/, ""))
    .join("/")
    .toUpperCase();
}

function normalizeSetKey(item: {
  setCode?: string | null;
  setName?: string | null;
  set_name?: string | null;
  set_code?: string | null;
}): string {
  const code = normalizeText(item.setCode ?? item.set_code ?? "");
  if (code) return code;
  return normalizeText(item.setName ?? item.set_name ?? "");
}

function normalizePrintingKey(value: string | null | undefined): string {
  return normalizeText(value).replace(/_/g, " ").replace(/\bstandard\b|\bnormal\b/, "").trim();
}

export function computeImportFingerprint(params: {
  fileHash: string;
  platform: string;
  row: NormalizedImportRow;
}): string {
  const { fileHash, platform, row } = params;
  const identity = [
    platform,
    fileHash,
    String(row.rowIndex),
    normalizeGame(row.gameSlug) ?? "",
    (row.scryfallId ?? "").toLowerCase(),
    normalizeText(row.cardName),
    normalizeSetKey(row),
    normalizeCollectorNumberKey(row.collectorNumber),
    normalizeText(row.language),
    normalizeVariantFinish(row.finish),
    normalizePrintingKey(row.printing),
    normalizeCondition(row.condition),
    row.sku ?? "",
    row.location ?? "",
  ].join("|");
  return `csvimp:${createHash("sha256").update(identity).digest("hex")}`;
}

export interface DuplicateComparisonInput {
  row: NormalizedImportRow;
  catalogId?: string | null;
  importFingerprint?: string;
  /** Resolved DeckLedger location ID, or undefined when location mapping is not resolved yet. */
  resolvedLocationId?: string | null;
}

/**
 * Finds an exact compatible existing item, and reports softer potential
 * duplicates. Name alone is never enough for a duplicate.
 */
export function findDuplicateInInventory(
  input: DuplicateComparisonInput,
  existingItems: ExistingInventoryItem[]
): RowDuplicateInfo {
  const row = input.row;
  const game = normalizeGame(row.gameSlug) ?? "";
  const rowName = normalizeText(row.cardName);
  const rowSet = normalizeSetKey(row);
  const rowNumber = normalizeCollectorNumberKey(row.collectorNumber);
  const rowLang = normalizeText(row.language);
  const rowFinish = normalizeVariantFinish(row.finish);
  const rowPrinting = normalizePrintingKey(row.printing);
  const rowCondition = normalizeCondition(row.condition);
  let potentialReasons: string[] = [];

  for (const item of existingItems) {
    if (input.importFingerprint && item.import_fingerprint === input.importFingerprint) {
      return {
        kind: "exact",
        existingItemId: item.id,
        reasons: ["Same deterministic import identifier (retried import)"],
      };
    }

    const reasons: string[] = [];
    let identityMatch = false;

    if (input.catalogId && item.card_catalog_id && input.catalogId === item.card_catalog_id) {
      identityMatch = true;
      reasons.push("Same catalog card");
    }
    if (row.scryfallId && item.scryfall_id && row.scryfallId.toLowerCase() === item.scryfall_id.toLowerCase()) {
      identityMatch = true;
      reasons.push("Same Scryfall ID");
    }
    if (
      row.tcgplayerProductId &&
      item.tcgplayer_product_id &&
      row.tcgplayerProductId === item.tcgplayer_product_id
    ) {
      identityMatch = true;
      reasons.push("Same TCGplayer product ID");
    }
    if (row.tcgplayerSkuId && item.tcgplayer_sku_id && row.tcgplayerSkuId === item.tcgplayer_sku_id) {
      identityMatch = true;
      reasons.push("Same TCGplayer SKU ID");
    }
    if (row.productId && item.external_product_id && row.productId === item.external_product_id) {
      identityMatch = true;
      reasons.push("Same product ID");
    }
    if (row.sku && item.sku && row.sku.toUpperCase() === item.sku.toUpperCase()) {
      identityMatch = true;
      reasons.push("Same SKU");
    }
    if (
      row.marketplaceListingId &&
      item.marketplace_listing_id &&
      row.marketplaceListingId === item.marketplace_listing_id
    ) {
      identityMatch = true;
      reasons.push("Same marketplace listing ID");
    }

    const itemGame = normalizeGame(item.game_slug) ?? "";
    const itemName = normalizeText(item.card_name);
    const itemSet = normalizeSetKey(item);
    const itemNumber = normalizeCollectorNumberKey(item.card_number);
    const itemLang = normalizeText(item.language || "en");
    const itemFinish = normalizeVariantFinish(item.finish);
    const itemPrinting = normalizePrintingKey(item.printing);
    const itemCondition = normalizeCondition(item.condition || "near_mint");

    const gameMatches = Boolean(game && itemGame && game === itemGame);
    const nameMatches = Boolean(rowName && itemName && rowName === itemName);
    const setMatches = Boolean(rowSet && itemSet && rowSet === itemSet);
    const numberMatches = Boolean(rowNumber && itemNumber && rowNumber === itemNumber);

    if (!identityMatch && gameMatches && nameMatches && setMatches && numberMatches) {
      identityMatch = true;
      reasons.push("Same game, card name, set and collector number");
    }
    if (!identityMatch) continue;

    const mismatches: string[] = [];
    if (!gameMatches) mismatches.push("Game differs");
    if (rowName && itemName && rowName !== itemName) mismatches.push("Card name differs");
    if (rowSet && !itemSet) mismatches.push("Existing set is missing");
    else if (rowSet && itemSet && rowSet !== itemSet) mismatches.push("Set differs");
    if (rowNumber && !itemNumber) mismatches.push("Existing collector number is missing");
    else if (rowNumber && itemNumber && rowNumber !== itemNumber) mismatches.push("Collector number differs");
    if (rowLang && itemLang && rowLang !== itemLang) mismatches.push("Language differs");
    if (rowFinish && !itemFinish) mismatches.push("Existing finish is missing");
    else if (!rowFinish && itemFinish) mismatches.push("Imported finish is missing");
    else if (rowFinish && itemFinish && rowFinish !== itemFinish) mismatches.push("Finish differs");
    if (rowPrinting && !itemPrinting) mismatches.push("Existing printing is missing");
    else if (!rowPrinting && itemPrinting) mismatches.push("Imported printing is missing");
    else if (rowPrinting && itemPrinting && rowPrinting !== itemPrinting) mismatches.push("Printing differs");
    if (rowCondition && itemCondition && rowCondition !== itemCondition) mismatches.push("Condition differs");
    if (row.sku && item.sku && row.sku.toUpperCase() !== item.sku.toUpperCase()) {
      mismatches.push("SKU differs");
    }
    if (input.resolvedLocationId !== undefined) {
      const existingLocation = item.location_id ?? null;
      const rowLocation = input.resolvedLocationId ?? null;
      if (rowLocation !== existingLocation) mismatches.push("Location differs");
    }

    if (mismatches.length === 0) {
      return { kind: "exact", existingItemId: item.id, reasons };
    }
    potentialReasons = Array.from(new Set([...reasons, ...mismatches]));
  }

  if (potentialReasons.length > 0) {
    return { kind: "potential", existingItemId: null, reasons: potentialReasons };
  }
  return { kind: "none", existingItemId: null, reasons: [] };
}

export function decideDuplicateAction(
  duplicate: RowDuplicateInfo,
  strategy: DuplicateStrategy
): "add" | "merge" | "skip" | "review" {
  if (duplicate.kind === "exact") {
    if (duplicate.reasons.some((reason) => reason.includes("deterministic import identifier"))) {
      return "skip";
    }
    if (strategy === "skip") return "skip";
    if (strategy === "merge") return "merge";
    return duplicate.reasons.includes("Same SKU") ? "review" : "add";
  }
  if (duplicate.kind === "potential") {
    if (strategy === "skip") return "skip";
    if (strategy === "merge") return "review";
    return "add";
  }
  return "add";
}
