import type { CardIdentificationCandidate } from "@/config/games/types";
import { GAME_CONFIG_LIST } from "@/config/games";
import type { CatalogCardResult } from "@/lib/scanning/types";
import {
  resolveDisplayRecognitionStatus,
  type CatalogCardRow,
  type ScanCandidateRow,
  type ScanItemRecord,
} from "@/components/scanning/types";

const IDENTITY_OVERRIDE_KEYS = [
  "cardName",
  "gameSlug",
  "setName",
  "cardNumber",
  "rarity",
] as const;

function norm(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function gameDisplayName(slug: string): string {
  return (
    GAME_CONFIG_LIST.find((game) => game.slug === slug)?.displayName ?? slug
  );
}

function resolveCandidateSlug(
  item: ScanItemRecord,
  candidate: CardIdentificationCandidate,
  localCard?: CatalogCardRow | null
): string {
  if (localCard?.game_slug) return localCard.game_slug;
  const display = norm(candidate.game);
  const fromConfig = GAME_CONFIG_LIST.find(
    (game) =>
      norm(game.displayName) === display ||
      norm(game.slug) === display ||
      game.aliases.some((alias) => norm(alias) === display)
  );
  if (fromConfig) return fromConfig.slug;
  return (
    item.vision_raw?.gameSlug ||
    item.matched_card?.game_slug ||
    item.game_hint ||
    "pokemon"
  );
}

export function getTopCandidates(
  item: ScanItemRecord
): CardIdentificationCandidate[] {
  const candidates = item.vision_raw?.cardIdentification?.top_candidates;
  return Array.isArray(candidates) ? candidates : [];
}

export function isCandidatePickerAvailable(item: ScanItemRecord): boolean {
  if (getTopCandidates(item).length === 0) return false;
  const status = resolveDisplayRecognitionStatus(item);
  return (
    status.key === "suggestions" ||
    status.key === "needs_review" ||
    status.key === "unidentified"
  );
}

export function candidateDisplayPrice(
  candidate: Pick<CardIdentificationCandidate, "market_value">
): number | null {
  return typeof candidate.market_value === "number" &&
    Number.isFinite(candidate.market_value) &&
    candidate.market_value > 0
    ? candidate.market_value
    : null;
}

export function findLocalCandidateCard(
  item: ScanItemRecord,
  candidate: CardIdentificationCandidate
): ScanCandidateRow | null {
  const candidates = (item.candidates ?? []).filter(
    (row): row is ScanCandidateRow & { card: CatalogCardRow } =>
      Boolean(row.card)
  );
  const provider = norm(candidate.external_provider);
  const externalId = norm(candidate.external_id);
  if (provider && externalId) {
    const exact = candidates.find(
      (row) =>
        norm(row.card.external_provider) === provider &&
        norm(row.card.external_id) === externalId
    );
    if (exact) return exact;
  }
  const targetName = norm(candidate.name);
  if (!targetName) return null;
  const targetNumber = norm(candidate.card_number);
  return (
    candidates.find(
      (row) =>
        norm(row.card.card_name) === targetName &&
        (!targetNumber || norm(row.card.card_number) === targetNumber)
    ) ?? null
  );
}

export function candidateToCatalogCard(
  item: ScanItemRecord,
  candidate: CardIdentificationCandidate,
  localCard?: CatalogCardRow | null
): CatalogCardResult {
  const gameSlug = resolveCandidateSlug(item, candidate, localCard);
  const marketValue = candidateDisplayPrice(candidate);
  const cardName =
    candidate.name?.trim() ||
    localCard?.card_name ||
    item.vision_raw?.cardName ||
    "Unknown Card";
  return {
    gameSlug,
    externalProvider:
      candidate.external_provider?.trim() ||
      localCard?.external_provider ||
      "selected_candidate",
    externalId:
      candidate.external_id?.trim() ||
      localCard?.external_id ||
      `${gameSlug}:${candidate.card_number ?? cardName}`,
    cardName,
    setName:
      candidate.set?.trim() ||
      localCard?.set_name ||
      item.vision_raw?.setName ||
      "Unknown Set",
    setCode: candidate.set_code ?? localCard?.set_code ?? null,
    setSymbolUrl: null,
    cardNumber:
      candidate.card_number ??
      localCard?.card_number ??
      item.vision_raw?.cardNumber ??
      null,
    rarity: candidate.rarity ?? localCard?.rarity ?? null,
    raritySymbol: null,
    language: localCard?.language || item.vision_raw?.language || "en",
    printing: localCard?.printing ?? "standard",
    finish:
      candidate.finish ??
      localCard?.finish ??
      item.vision_raw?.finishHint ??
      null,
    edition: localCard?.edition ?? null,
    imageUrl: candidate.image_url ?? localCard?.image_url ?? null,
    releaseYear: candidate.year ?? null,
    marketValue,
    currency: marketValue !== null ? (candidate.currency ?? "USD") : null,
    priceSource:
      marketValue !== null
        ? (candidate.price_source ?? "Selected candidate")
        : null,
    priceRetrievedAt: marketValue !== null ? new Date().toISOString() : null,
    metadata: localCard?.metadata ?? {},
  };
}

export function catalogCardToCandidate(
  card: CatalogCardResult
): CardIdentificationCandidate {
  return {
    game: gameDisplayName(card.gameSlug),
    name: card.cardName,
    card_number: card.cardNumber,
    set: card.setName,
    set_code: card.setCode,
    rarity: card.rarity,
    year: card.releaseYear ?? null,
    finish: card.finish ?? null,
    confidence_score: null,
    market_value: card.marketValue,
    currency: card.currency,
    price_source: card.priceSource,
    external_provider: card.externalProvider,
    external_id: card.externalId,
    image_url: card.imageUrl,
  };
}

export function candidateToCatalogRow(
  item: ScanItemRecord,
  candidate: CardIdentificationCandidate,
  localCard?: CatalogCardRow | null,
  catalogCard?: CatalogCardResult | null
): CatalogCardRow {
  const card =
    catalogCard ?? candidateToCatalogCard(item, candidate, localCard);
  return {
    id: localCard?.id ?? "",
    game_slug: card.gameSlug,
    external_provider: card.externalProvider,
    external_id: card.externalId,
    card_name: card.cardName,
    set_name: card.setName,
    set_code: card.setCode,
    card_number: card.cardNumber,
    rarity: card.rarity,
    language: card.language,
    printing: card.printing ?? "standard",
    finish: card.finish,
    edition: card.edition,
    image_url: card.imageUrl,
    metadata: card.metadata,
  };
}

/** Builds the PATCH body for `/api/scanning/items/[itemId]`. */
export function buildCandidateSelectionPayload(
  item: ScanItemRecord,
  candidate: CardIdentificationCandidate,
  catalogCardOverride?: CatalogCardResult | null
): Record<string, unknown> {
  const localCard = findLocalCandidateCard(item, candidate)?.card;
  return {
    action: "update",
    selectedCatalogCard:
      catalogCardOverride ??
      candidateToCatalogCard(item, candidate, localCard),
    correctionReason: catalogCardOverride
      ? "Manual catalog selection"
      : "Selected from top candidates",
  };
}

/**
 * Optimistic row update used while the PATCH request and refresh complete.
 * Preserves quantity and acquisition cost manual overrides.
 */
export function applyCandidateToItem(
  item: ScanItemRecord,
  candidate: CardIdentificationCandidate,
  catalogCardOverride?: CatalogCardResult | null
): ScanItemRecord {
  const local = findLocalCandidateCard(item, candidate);
  const matchedCard = candidateToCatalogRow(
    item,
    candidate,
    local?.card,
    catalogCardOverride
  );
  const nextManual: Record<string, unknown> = {
    ...(item.vision_raw?.manualOverrides ?? {}),
  };
  for (const key of IDENTITY_OVERRIDE_KEYS) delete nextManual[key];
  const hasManual = Object.keys(nextManual).length > 0;
  const marketValue = catalogCardOverride
    ? (catalogCardOverride.marketValue ?? null)
    : candidateDisplayPrice(candidate);
  const currency =
    marketValue !== null
      ? (catalogCardOverride?.currency ?? candidate.currency ?? "USD")
      : null;
  const priceSource =
    marketValue !== null
      ? (catalogCardOverride?.priceSource ??
        candidate.price_source ??
        "Selected candidate")
      : null;
  const existingIdentification = item.vision_raw?.cardIdentification ?? null;

  return {
    ...item,
    status: "matched",
    matched_catalog_id: local?.card?.id ?? item.matched_catalog_id,
    matched_card: matchedCard,
    finish_override: null,
    review_reason: null,
    error_message: null,
    market_price_snapshot: marketValue,
    currency,
    price_source: priceSource,
    price_retrieved_at:
      marketValue !== null ? new Date().toISOString() : null,
    vision_raw: item.vision_raw
      ? {
          ...item.vision_raw,
          gameSlug: matchedCard.game_slug,
          cardName: matchedCard.card_name,
          setName: matchedCard.set_name,
          setCode: matchedCard.set_code,
          cardNumber: matchedCard.card_number,
          raritySymbol: matchedCard.rarity,
          finishHint: matchedCard.finish,
          manualOverrides: hasManual ? nextManual : null,
          cardIdentification: existingIdentification
            ? {
                ...existingIdentification,
                game: gameDisplayName(matchedCard.game_slug),
                name: matchedCard.card_name,
                set: matchedCard.set_name,
                card_number: matchedCard.card_number,
                set_code: matchedCard.set_code,
                rarity: matchedCard.rarity,
                finish: matchedCard.finish,
                needs_manual_review: false,
                review_reason: null,
              }
            : null,
        }
      : item.vision_raw,
  };
}
