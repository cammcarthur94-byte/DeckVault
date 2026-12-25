import {
  NAV_BADGE_KEYS,
  type NavBadgeKey,
} from "@/lib/config/navigation";

export type ClearedBadgeBaselines = Partial<Record<NavBadgeKey, number>>;

export const BADGE_CLEARED_EVENT = "deckledger:badges-cleared";
export const EMPTY_CLEARED_BADGE_BASELINES: ClearedBadgeBaselines = {};

const snapshotCache = new Map<
  string,
  { raw: string | null; value: ClearedBadgeBaselines }
>();

function storageKey(businessId: string): string {
  return `deckledger-cleared-badges-v1:${businessId}`;
}

function toSafeCount(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0;
}

export function sanitizeClearedBadgeBaselines(
  raw: unknown
): ClearedBadgeBaselines {
  if (!raw || typeof raw !== "object") return {};
  const input = raw as Record<string, unknown>;
  const result: ClearedBadgeBaselines = {};
  for (const key of NAV_BADGE_KEYS) {
    const count = toSafeCount(input[key]);
    if (count > 0) result[key] = count;
  }
  return result;
}

/** Counts hidden after a user clears a badge. New issues above it show again. */
export function getRemainingBadgeCount(
  count: number,
  baseline: number | undefined
): number {
  return Math.max(0, toSafeCount(count) - toSafeCount(baseline));
}

export function readClearedBadgeBaselines(
  businessId: string
): ClearedBadgeBaselines {
  if (typeof window === "undefined" || !businessId) {
    return EMPTY_CLEARED_BADGE_BASELINES;
  }
  try {
    const raw = window.localStorage.getItem(storageKey(businessId));
    const cached = snapshotCache.get(businessId);
    if (cached && cached.raw === raw) return cached.value;
    const value = sanitizeClearedBadgeBaselines(raw ? JSON.parse(raw) : {});
    snapshotCache.set(businessId, { raw, value });
    return value;
  } catch {
    return EMPTY_CLEARED_BADGE_BASELINES;
  }
}

function writeClearedBadgeBaselines(
  businessId: string,
  baselines: ClearedBadgeBaselines
): ClearedBadgeBaselines {
  const clean = sanitizeClearedBadgeBaselines(baselines);
  if (typeof window !== "undefined" && businessId) {
    try {
      window.localStorage.setItem(storageKey(businessId), JSON.stringify(clean));
    } catch {
      // Storage can be unavailable in private mode. Keep the in-memory view.
    }
    window.dispatchEvent(
      new CustomEvent(BADGE_CLEARED_EVENT, { detail: { businessId } })
    );
  }
  return clean;
}

export function clearBadgeBaseline(
  businessId: string,
  key: NavBadgeKey,
  count: number
): ClearedBadgeBaselines {
  const next = { ...readClearedBadgeBaselines(businessId) };
  const safeCount = toSafeCount(count);
  if (safeCount > 0) next[key] = safeCount;
  else delete next[key];
  return writeClearedBadgeBaselines(businessId, next);
}

export function restoreBadgeBaseline(
  businessId: string,
  key: NavBadgeKey
): ClearedBadgeBaselines {
  const next = { ...readClearedBadgeBaselines(businessId) };
  delete next[key];
  return writeClearedBadgeBaselines(businessId, next);
}

export function clearAllBadgeBaselines(
  businessId: string,
  counts: Record<NavBadgeKey, number>
): ClearedBadgeBaselines {
  const next: ClearedBadgeBaselines = {};
  for (const key of NAV_BADGE_KEYS) {
    const count = toSafeCount(counts[key]);
    if (count > 0) next[key] = count;
  }
  return writeClearedBadgeBaselines(businessId, next);
}

export function lowerClearedBadgeBaselines(
  current: ClearedBadgeBaselines,
  counts: Record<NavBadgeKey, number>
): { baselines: ClearedBadgeBaselines; changed: boolean } {
  const next: ClearedBadgeBaselines = { ...current };
  let changed = false;
  for (const key of NAV_BADGE_KEYS) {
    const baseline = next[key];
    if (baseline === undefined) continue;
    const safeCount = toSafeCount(counts[key]);
    if (safeCount < baseline) {
      if (safeCount > 0) next[key] = safeCount;
      else delete next[key];
      changed = true;
    }
  }
  return { baselines: next, changed };
}

/**
 * Lowers saved baselines when the open count drops. Later new issues then show
 * without opening the Action Center. Returns null when nothing changes.
 */
export function clampClearedBadgeBaselines(
  businessId: string,
  counts: Record<NavBadgeKey, number>
): ClearedBadgeBaselines | null {
  const current = readClearedBadgeBaselines(businessId);
  const { baselines, changed } = lowerClearedBadgeBaselines(current, counts);
  if (!changed) return null;
  return writeClearedBadgeBaselines(businessId, baselines);
}
