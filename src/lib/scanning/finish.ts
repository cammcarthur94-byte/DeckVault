export interface FinishScanItemLike {
  finish_override?: string | null;
  language_override?: string | null;
  vision_raw?: unknown;
}

import { resolveEffectiveLanguage as resolveLanguage } from "@/lib/scanning/language";

export interface FinishCatalogCardLike {
  id?: string | null;
  finish?: string | null;
  language?: string | null;
  language_source?: "provider_verified" | "provider_default" | "unknown" | null;
}

export type FinishVerificationStatusLike =
  | "verified"
  | "likely"
  | "needs_review"
  | "unknown";

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

export function normalizeFinishLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().replace(/\s+/g, " ");
  return normalized.length > 0 ? normalized : null;
}

export function getFoilDetection(
  item: FinishScanItemLike
): Record<string, unknown> | null {
  const vision = asObject(item.vision_raw);
  return asObject(vision?.foilDetection);
}

/**
 * Reads both the current persisted field (`verification_status`) and the
 * legacy/requested alias (`status`) so old scan rows remain compatible.
 */
export function getFinishVerificationStatus(
  item: FinishScanItemLike
): FinishVerificationStatusLike | null {
  const foil = getFoilDetection(item);
  const canonicalStatus = foil?.status;
  const raw =
    canonicalStatus === "verified" ||
    canonicalStatus === "uncertain" ||
    canonicalStatus === "needs_review"
      ? canonicalStatus
      : foil?.verification_status ?? canonicalStatus;
  if (raw === "uncertain") return "needs_review";
  if (
    raw === "verified" ||
    raw === "likely" ||
    raw === "needs_review" ||
    raw === "unknown"
  ) {
    return raw;
  }
  return null;
}

export function isFinishUnconfirmed(item: FinishScanItemLike): boolean {
  if (normalizeFinishLabel(item.finish_override)) return false;
  const status = getFinishVerificationStatus(item);
  return status === "needs_review" || status === "unknown" || status === "likely";
}

export function getVerifiedFinishLabel(
  item: FinishScanItemLike
): string | null {
  const vision = asObject(item.vision_raw);
  const direct = normalizeFinishLabel(vision?.verifiedFinish);
  if (direct && getFinishVerificationStatus(item) === "verified") {
    return direct;
  }
  const foil = getFoilDetection(item);
  if (getFinishVerificationStatus(item) !== "verified") return null;
  return normalizeFinishLabel(foil?.catalog_finish_label);
}

/**
 * Single source of truth for the finish written to inventory by mobile save
 * and desktop bulk add, and used for exact-variant merging.
 */
export function resolveEffectiveFinish(
  item: FinishScanItemLike,
  card: FinishCatalogCardLike | null | undefined
): string {
  const override = normalizeFinishLabel(item.finish_override);
  if (override) return override;

  const verified = getVerifiedFinishLabel(item);
  if (verified) return verified;

  if (isFinishUnconfirmed(item)) return "unknown";

  return normalizeFinishLabel(card?.finish) ?? "normal";
}

export { resolveEffectiveLanguage } from "@/lib/scanning/language";

/**
 * Stable key for duplicate-capture confirmation inside one scan session.
 * It mirrors the identity fields requested for the session-level guard.
 */
export function buildSessionVariantKey(
  item: FinishScanItemLike,
  card: FinishCatalogCardLike | null | undefined,
  fallbackCardId?: string | null
): string | null {
  const cardId =
    normalizeFinishLabel(card?.id) ?? normalizeFinishLabel(fallbackCardId);
  if (!cardId) return null;
  const finish = resolveEffectiveFinish(item, card);
  const language = resolveLanguage(item, card).language;
  return `${cardId}|${finish}|${language}`;
}
