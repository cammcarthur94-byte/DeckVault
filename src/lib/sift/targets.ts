import type { SiftSimulationSample, SiftTargetCard } from "@/lib/sift/types";
import { getEffectivePrice } from "@/lib/pricing/effective-price";

type AnyRecord = Record<string, unknown>;

function asNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  return Number.isNaN(num) ? null : num;
}

function asStringOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Build a rule-target card from a scan_items row joined with card_catalog. */
export function buildSiftTargetFromScanItem(item: AnyRecord): SiftTargetCard {
  const catalogRaw = item.matched_card;
  const card = (Array.isArray(catalogRaw) ? catalogRaw[0] : catalogRaw) as
    | AnyRecord
    | null
    | undefined;

  return {
    scanItemId: String(item.id ?? ""),
    status: String(item.status ?? "needs_review"),
    matchedCatalogId: asStringOrNull(item.matched_catalog_id),
    cardName: asStringOrNull(card?.card_name),
    gameSlug: asStringOrNull(card?.game_slug) ?? asStringOrNull(item.game_hint),
    setName: asStringOrNull(card?.set_name),
    rarity: asStringOrNull(card?.rarity),
    language: asStringOrNull(item.language_override) ?? asStringOrNull(card?.language),
    finish: asStringOrNull(item.finish_override) ?? asStringOrNull(card?.finish),
    condition:
      asStringOrNull(item.condition_override) ??
      asStringOrNull(item.condition_estimate),
    edition: asStringOrNull(card?.edition),
    marketValue: getEffectivePrice({
      manual_price: item.manual_price as number | string | null | undefined,
      market_price: item.market_price as number | string | null | undefined,
      estimated_market_value: item.estimated_market_value as
        | number
        | string
        | null
        | undefined,
      market_price_snapshot: item.market_price_snapshot as
        | number
        | string
        | null
        | undefined,
    }),
    confidenceScore: asNumberOrNull(item.confidence_score),
  };
}

export function buildSiftTargetFromSample(sample: SiftSimulationSample): SiftTargetCard {
  return {
    scanItemId: "sample",
    status: sample.status ?? "matched",
    matchedCatalogId:
      sample.status === "needs_review" || sample.status === "failed"
        ? null
        : "sample-catalog",
    cardName: sample.cardName ?? "Sample Card",
    gameSlug: sample.gameSlug ?? null,
    setName: sample.setName ?? null,
    rarity: sample.rarity ?? null,
    language: sample.language ?? null,
    finish: sample.finish ?? null,
    condition: sample.condition ?? null,
    edition: sample.edition ?? null,
    marketValue: getEffectivePrice({ market_price: sample.marketValue ?? null }),
    confidenceScore: sample.confidenceScore ?? null,
    inventoryQuantity: sample.inventoryQuantity ?? null,
  };
}
