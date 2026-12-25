import { coercePokemonRarity } from "@/lib/scanning/pokemon-rarity";
import type { CardIdentification } from "@/config/games/types";
import type { NormalizedFoilDetection } from "@/lib/scanning/foil-detection";

export interface ScanSessionRecord {
  id: string;
  business_id: string;
  name: string;
  status: "active" | "paused" | "processing" | "completed" | "canceled";
  qr_token: string;
  total_items: number;
  processed_items: number;
  needs_review_items: number;
  created_at: string;
  updated_at: string;
}

export interface CatalogCardRow {
  id: string;
  game_slug: string;
  external_provider: string;
  external_id: string;
  card_name: string;
  set_name: string;
  set_code: string | null;
  card_number: string | null;
  rarity: string | null;
  language: string;
  printing: string | null;
  finish: string | null;
  edition: string | null;
  image_url: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface ScanCandidateRow {
  id: string;
  rank: number;
  confidence_score: number;
  distinguishing_notes: string | null;
  card: CatalogCardRow | null;
}

export interface ManualCardOverrides {
  cardName?: string | null;
  gameSlug?: string | null;
  setName?: string | null;
  cardNumber?: string | null;
  rarity?: string | null;
  quantity?: number | null;
  acquisitionCost?: number | null;
}

export interface ScanItemRecord {
  id: string;
  session_id: string;
  source_type: "mobile_qr" | "mobile_upload" | "desktop_upload";
  front_image_path: string;
  back_image_path: string | null;
  front_signed_url: string | null;
  back_signed_url: string | null;
  status:
    | "queued"
    | "processing"
    | "matched"
    | "needs_review"
    | "failed"
    | "added_to_inventory";
  matched_catalog_id: string | null;
  matched_card: CatalogCardRow | null;
  candidates: ScanCandidateRow[];
  confidence_score: number | null;
  condition_estimate: string | null;
  condition_override: string | null;
  finish_override: string | null;
  language_override: string | null;
  game_hint: string | null;
  target_location_id?: string | null;
  market_price_snapshot: number | null;
  market_price?: number | null;
  manual_price?: number | null;
  price_status?: "market" | "manual" | "unavailable" | null;
  price_updated_at?: string | null;
  currency: string | null;
  price_source: string | null;
  price_retrieved_at: string | null;
  image_quality_notes: string | null;
  review_reason: string | null;
  error_message: string | null;
  diagnostic_reason?: string | null;
  diagnosticReason?: string | null;
  /** Client-assigned upload order for desktop batches (0, 1, 2, ...). */
  batch_index?: number | null;
  vision_raw?: {
    provider?: string | null;
    gameSlug?: string | null;
    cardName?: string | null;
    cardNumber?: string | null;
    setName?: string | null;
    setCode?: string | null;
    setSymbolDescription?: string | null;
    raritySymbol?: string | null;
    language?: string | null;
    finishHint?: string | null;
    editionHint?: string | null;
    variantHints?: string[] | null;
    copyrightYear?: number | null;
    error?: string | null;
    diagnosticReason?: string | null;
    confidenceBreakdown?: {
      cardIdentityConfidence: number | null;
      setConfidence?: number | null;
      exactVariantConfidence: number | null;
      finishConfidence: number | null;
      conditionConfidence: number | null;
    } | null;
    userConfirmed?: {
      catalogId: string;
      confirmedAt: string;
      confirmedBy: string | null;
      originalAiConfidence: number | null;
    } | null;
    foilDetection?:
      | (NormalizedFoilDetection & {
          // Legacy persisted fields kept optional for older scan rows.
          finish_type?: string;
          finish_confidence?: number;
          finish_evidence?: string[];
          verification_status?:
            | "verified"
            | "likely"
            | "needs_review"
            | "unknown";
          available_finishes?: string[];
          catalog_coverage_complete?: boolean;
          requires_multi_angle_hint?: boolean;
          warning_notes?: string[];
          rarity_symbol?: string | null;
          has_swirl?: boolean | null;
          has_set_logo_stamp?: boolean | null;
          has_inverted_set_box?: boolean | null;
          has_raised_texture?: boolean | null;
          has_shooting_star?: boolean | null;
          has_overlay_symbol?: boolean | null;
          has_dark_oil_sheen?: boolean | null;
          is_serialized?: boolean | null;
          is_retro_frame_no_art_foil?: boolean | null;
          has_artist_foil_signature?: boolean | null;
          is_overnumbered?: boolean | null;
          has_spot_uv_texture?: boolean | null;
          is_borderless?: boolean | null;
          has_3d_hot_stamp?: boolean | null;
          has_alt_art_star?: boolean | null;
          foil_chromaticity?: string | null;
          parallel_color?: string | null;
          has_serial_number?: boolean | null;
          serial_number_text?: string | null;
          has_autograph?: boolean | string | null;
          has_relic_memorabilia?: boolean | null;
          language?: string | null;
          frame_treatment?: string | null;
        })
      | null;
    referencePriceRange?: {
      min: number;
      max: number;
      currency: string;
      source: string | null;
    } | null;
    manualOverrides?: ManualCardOverrides | null;
    cardIdentification?: CardIdentification | null;
  } | null;
  created_at: string;
}

export interface InventoryLocationOption {
  id: string;
  name: string;
  code: string;
  path: string;
  location_type: string;
  item_count?: number;
  total_quantity?: number;
}

export type DisplayRecognitionStatus =
  | "identified"
  | "in_inventory"
  | "suggestions"
  | "needs_review"
  | "unidentified"
  | "processing_error"
  | "processing";

export function isFinishUnconfirmed(item: ScanItemRecord): boolean {
  if (item.finish_override) return false;
  const foil = item.vision_raw?.foilDetection;
  const status = foil?.verification_status ?? foil?.status;
  return (
    status === "needs_review" ||
    status === "uncertain" ||
    status === "unknown" ||
    status === "likely"
  );
}

export function resolveDisplayRecognitionStatus(
  item: ScanItemRecord
): {
  key: DisplayRecognitionStatus;
  label: string;
  tone: "success" | "accent" | "warning" | "info" | "danger" | "neutral";
} {
  if (item.status === "queued") {
    return { key: "processing", label: "Scanning...", tone: "info" };
  }
  if (item.status === "processing") {
    return { key: "processing", label: "Scanning...", tone: "info" };
  }
  if (item.status === "failed") {
    return { key: "processing_error", label: "Scan Failed", tone: "danger" };
  }
  if (item.status === "added_to_inventory") {
    return { key: "in_inventory", label: "In Inventory", tone: "accent" };
  }
  if (item.status === "matched" && item.matched_card) {
    return { key: "identified", label: "Identified", tone: "success" };
  }
  if ((item.candidates ?? []).length > 0) {
    return {
      key: "suggestions",
      label: "Needs Review",
      tone: "warning",
    };
  }
  if (item.vision_raw?.cardName || item.vision_raw?.manualOverrides?.cardName) {
    return { key: "needs_review", label: "Needs Review", tone: "info" };
  }
  return { key: "unidentified", label: "Unidentified", tone: "danger" };
}

export function isItemEligibleForInventory(item: ScanItemRecord): boolean {
  return item.status === "matched" && Boolean(item.matched_card);
}

export interface InventoryImportSummary {
  total: number;
  eligible: number;
  needsReview: number;
  alreadyInInventory: number;
  willBeAdded: number;
  totalUnitsToAdd: number;
}

export function computeImportSummary(
  items: ScanItemRecord[]
): InventoryImportSummary {
  let eligible = 0;
  let alreadyInInventory = 0;
  let needsReview = 0;
  let totalUnitsToAdd = 0;

  for (const item of items) {
    if (item.status === "added_to_inventory") {
      alreadyInInventory += 1;
    } else if (isItemEligibleForInventory(item)) {
      eligible += 1;
      const qty = item.vision_raw?.manualOverrides?.quantity;
      totalUnitsToAdd +=
        typeof qty === "number" && Number.isInteger(qty) && qty >= 1 ? qty : 1;
    } else {
      needsReview += 1;
    }
  }

  return {
    total: items.length,
    eligible,
    needsReview,
    alreadyInInventory,
    willBeAdded: eligible,
    totalUnitsToAdd,
  };
}

export interface EffectiveCardFields {
  cardName: string;
  gameSlug: string;
  setName: string;
  cardNumber: string;
  language: string;
  rarity: string;
  finish: string;
  condition: string;
  quantity: number;
  acquisitionCost: number | null;
  topCandidate: ScanCandidateRow | null;
  isSuggestedOnly: boolean;
  overriddenFields: {
    cardName: boolean;
    gameSlug: boolean;
    setName: boolean;
    cardNumber: boolean;
    language: boolean;
    rarity: boolean;
    finish: boolean;
    condition: boolean;
    quantity: boolean;
    acquisitionCost: boolean;
  };
  hasAnyOverride: boolean;
}

export function resolveEffectiveCardFields(
  item: ScanItemRecord
): EffectiveCardFields {
  const sortedCandidates = [...(item.candidates ?? [])].sort(
    (a, b) => a.rank - b.rank
  );
  const topCandidate = sortedCandidates[0] ?? null;
  const baseCard = item.matched_card ?? topCandidate?.card ?? null;
  const isSuggestedOnly = !item.matched_card && Boolean(topCandidate?.card);
  const manual = item.vision_raw?.manualOverrides ?? null;

  const cardName =
    manual?.cardName?.trim() ||
    baseCard?.card_name ||
    item.vision_raw?.cardName ||
    "Unidentified Card";
  const gameSlug =
    manual?.gameSlug?.trim() ||
    baseCard?.game_slug ||
    item.vision_raw?.gameSlug ||
    item.game_hint ||
    "";
  const setName =
    manual?.setName?.trim() ||
    baseCard?.set_name ||
    item.vision_raw?.setName ||
    "";
  const cardNumber =
    manual?.cardNumber?.trim() ||
    baseCard?.card_number ||
    item.vision_raw?.cardNumber ||
    "";
  const language =
    item.language_override?.trim() ||
    baseCard?.language ||
    item.vision_raw?.language ||
    "";
  const rawRarity =
    manual?.rarity?.trim() ||
    baseCard?.rarity ||
    item.vision_raw?.cardIdentification?.rarity ||
    item.vision_raw?.raritySymbol ||
    "";
  const rarity =
    gameSlug === "pokemon" ? (coercePokemonRarity(rawRarity) ?? "") : rawRarity;
  const finish =
    item.finish_override?.trim() ||
    baseCard?.finish ||
    item.vision_raw?.finishHint ||
    "";
  const condition = item.condition_override || item.condition_estimate || "";
  const quantity =
    typeof manual?.quantity === "number" &&
    Number.isInteger(manual.quantity) &&
    manual.quantity >= 1
      ? manual.quantity
      : 1;
  const acquisitionCost =
    typeof manual?.acquisitionCost === "number" &&
    Number.isFinite(manual.acquisitionCost) &&
    manual.acquisitionCost >= 0
      ? manual.acquisitionCost
      : null;

  const overriddenFields = {
    cardName: Boolean(manual?.cardName?.trim()),
    gameSlug: Boolean(manual?.gameSlug?.trim()),
    setName: Boolean(manual?.setName?.trim()),
    cardNumber: Boolean(manual?.cardNumber?.trim()),
    language: Boolean(item.language_override?.trim()),
    rarity: Boolean(manual?.rarity?.trim()),
    finish: Boolean(item.finish_override?.trim()),
    condition: Boolean(item.condition_override),
    quantity: Boolean(manual?.quantity && manual.quantity !== 1),
    acquisitionCost: acquisitionCost !== null,
  };

  return {
    cardName,
    gameSlug,
    setName,
    cardNumber,
    language,
    rarity,
    finish,
    condition,
    quantity,
    acquisitionCost,
    topCandidate,
    isSuggestedOnly,
    overriddenFields,
    hasAnyOverride: Object.values(overriddenFields).some(Boolean),
  };
}

export const CONDITION_LABELS: Record<string, string> = {
  near_mint: "Near Mint",
  lightly_played: "Lightly Played",
  moderately_played: "Moderately Played",
  heavily_played: "Heavily Played",
  damaged: "Damaged",
  review_required: "Review Required",
};

export function formatConditionLabel(value: string | null | undefined): string {
  if (!value) return "Review Required";
  return CONDITION_LABELS[value] ?? value;
}

const FINISH_LABELS: Record<string, string> = {
  normal: "Non-Holo",
  "non-foil": "Non-Holo",
  nonfoil: "Non-Holo",
  holo: "Holo",
  holofoil: "Holo",
  foil: "Foil",
  reverseholofoil: "Reverse Holo",
  reverseholo: "Reverse Holo",
  "reverse-holo": "Reverse Holo",
  "1steditionholofoil": "1st Ed. Holo",
  "1steditionnormal": "1st Ed. Normal",
  "1stedition": "1st Edition",
  unlimitedholofoil: "Unlimited Holo",
  unlimited: "Unlimited",
  etched: "Etched Foil",
};

export function formatFinishLabel(value: string | null | undefined): string {
  if (!value || !value.trim()) return "—";
  const key = value.trim().toLowerCase().replace(/\s+/g, "");
  if (FINISH_LABELS[key]) return FINISH_LABELS[key];
  return value
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

const RARITY_ACRONYMS = new Set([
  "EX",
  "GX",
  "V",
  "VMAX",
  "VSTAR",
  "BREAK",
  "LV.X",
  "SR",
  "UR",
  "SIR",
  "IR",
  "HR",
  "AR",
  "SAR",
  "CHR",
  "CSR",
  "ACE",
  "SPEC",
]);

export function formatRarityLabel(value: string | null | undefined): string {
  if (!value || !value.trim()) return "—";
  return value
    .trim()
    .replace(/[_]+/g, " ")
    .split(/\s+/)
    .map((word) => {
      const upper = word.toUpperCase();
      if (RARITY_ACRONYMS.has(upper)) return upper;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");
}

export function formatPriceSourceShort(
  value: string | null | undefined
): string {
  if (!value || !value.trim()) return "";
  const lower = value.toLowerCase();
  if (lower.includes("tcgplayer")) return "TCGplayer";
  if (lower.includes("scryfall")) return "Scryfall";
  if (lower.includes("ygoprodeck")) return "YGOPRODeck";
  if (lower.includes("lorcast")) return "Lorcast";
  if (lower.includes("swu-db")) return "SWU-DB";
  if (lower.includes("cardmarket")) return "Cardmarket";
  return value.trim();
}

export function buildScanResultsCsv(items: ScanItemRecord[]): string {
  const headers = [
    "ScanItemID",
    "Status",
    "Game",
    "CardName",
    "Set",
    "CardNumber",
    "Language",
    "Rarity",
    "Finish",
    "Condition",
    "ConditionType",
    "MarketPrice",
    "Currency",
    "PriceSource",
    "Confidence",
    "Quantity",
    "ManualOverrides",
  ];

  const escapeCell = (val: unknown): string => {
    const str = val === null || val === undefined ? "" : String(val);
    if (str.includes(",") || str.includes('"') || str.includes("\n")) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = items.map((item) => {
    const fields = resolveEffectiveCardFields(item);
    const status = resolveDisplayRecognitionStatus(item);
    const conditionType = item.condition_override ? "Override" : "Estimate";
    const overrideList = Object.entries(fields.overriddenFields)
      .filter(([, isOverridden]) => isOverridden)
      .map(([k]) => k)
      .join(";");

    return [
      item.id,
      status.label,
      fields.gameSlug,
      fields.cardName,
      fields.setName,
      fields.cardNumber,
      fields.language,
      fields.rarity,
      fields.finish,
      formatConditionLabel(fields.condition),
      conditionType,
      item.market_price_snapshot !== null ? item.market_price_snapshot : "",
      item.currency ?? "",
      item.price_source ?? "",
      item.confidence_score !== null
        ? `${Math.round(item.confidence_score * 100)}%`
        : "",
      fields.quantity,
      overrideList,
    ]
      .map(escapeCell)
      .join(",");
  });

  return [headers.join(","), ...rows].join("\n");
}
