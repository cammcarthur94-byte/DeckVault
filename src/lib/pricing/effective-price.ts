export type PriceStatus = "market" | "manual" | "unavailable";

export interface PricedItemLike {
  manual_price?: number | string | null;
  market_price?: number | string | null;
  price_status?: string | null;
  price_updated_at?: string | null;
  /** Legacy snapshot columns kept for older rows. */
  estimated_market_value?: number | string | null;
  market_price_snapshot?: number | string | null;
}

export const PRICE_UNAVAILABLE_LABEL = "Price unavailable";
export const MANUAL_PRICE_BADGE = "Manual";
export const LARGE_DROP_WARNING_LABEL = "Large drop — review carefully";
export const RESET_TO_MARKET_LABEL = "Reset to Market Price";

export const PRICE_UNAVAILABLE_SKIP_REASON =
  "Skipped — price unavailable: market price data is unavailable.";
export const MANUAL_OVERRIDE_SKIP_REASON = "Skipped — manual price override";

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Returns a finite, strictly positive price rounded to cents, or null. */
export function positivePrice(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  const rounded = roundMoney(num);
  return rounded > 0 ? rounded : null;
}

function legacyMarketPrice(item: PricedItemLike | null | undefined): number | null {
  if (!item) return null;
  return (
    positivePrice(item.estimated_market_value) ??
    positivePrice(item.market_price_snapshot)
  );
}

export function getManualPrice(
  item: PricedItemLike | null | undefined
): number | null {
  return positivePrice(item?.manual_price);
}

export function getMarketPrice(
  item: PricedItemLike | null | undefined
): number | null {
  if (!item) return null;
  return positivePrice(item.market_price) ?? legacyMarketPrice(item);
}

/**
 * Single source of truth for an item's active price.
 * Manual override wins, then market price, then null.
 */
export function getEffectivePrice(
  item: PricedItemLike | null | undefined
): number | null {
  if (!item) return null;
  return getManualPrice(item) ?? getMarketPrice(item);
}

export function isManualPrice(
  item: PricedItemLike | null | undefined
): boolean {
  return getManualPrice(item) !== null;
}

export function getPriceStatus(
  item: PricedItemLike | null | undefined
): PriceStatus {
  if (getManualPrice(item) !== null) return "manual";
  if (getMarketPrice(item) !== null) return "market";
  return "unavailable";
}

export function formatMoney(value: number, currency = "USD"): string {
  const amount = roundMoney(value).toFixed(2);
  if (!currency || currency.toUpperCase() === "USD") return `$${amount}`;
  return `${currency.toUpperCase()} ${amount}`;
}

/** Full label: "Price unavailable" instead of $0.00, NaN, or undefined. */
export function formatPriceLabel(
  item: PricedItemLike | null | undefined,
  currency = "USD"
): string {
  const price = getEffectivePrice(item);
  return price === null ? PRICE_UNAVAILABLE_LABEL : formatMoney(price, currency);
}

export function formatPriceValue(
  price: number | string | null | undefined,
  currency = "USD"
): string {
  const safe = positivePrice(price);
  return safe === null ? PRICE_UNAVAILABLE_LABEL : formatMoney(safe, currency);
}

/** Compact table label: "—" when unpriced, never $0.00. */
export function formatCompactPrice(
  item: PricedItemLike | null | undefined,
  currency = "USD"
): string {
  const price = getEffectivePrice(item);
  return price === null ? "—" : formatMoney(price, currency);
}

export function sumPricedItems(
  items: ReadonlyArray<PricedItemLike & { quantity?: number | string | null }>
): { total: number; pricedCount: number; unpricedCount: number } {
  let total = 0;
  let pricedCount = 0;
  let unpricedCount = 0;
  for (const item of items) {
    const qtyRaw = Number(item.quantity ?? 1);
    const qty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? qtyRaw : 1;
    const price = getEffectivePrice(item);
    if (price === null) {
      unpricedCount += 1;
    } else {
      total += price * qty;
      pricedCount += 1;
    }
  }
  return { total: roundMoney(total), pricedCount, unpricedCount };
}

export function formatTotalWithUnpriced(
  total: number,
  currency: string,
  unpricedCount: number
): string {
  const base = formatMoney(total, currency);
  if (unpricedCount <= 0) return base;
  return `${base} (excludes ${unpricedCount} unpriced card${unpricedCount === 1 ? "" : "s"})`;
}

export type ManualPriceValidation =
  | { ok: true; price: number }
  | { ok: false; error: string };

/** User-entered manual price must be a finite number greater than $0.00. */
export function validateManualPriceInput(value: unknown): ManualPriceValidation {
  if (value === null || value === undefined) {
    return { ok: false, error: "Enter a price greater than $0.00." };
  }
  const raw = typeof value === "string" ? value.trim() : value;
  if (raw === "") {
    return { ok: false, error: "Enter a price greater than $0.00." };
  }
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) {
    return { ok: false, error: "Enter a valid price." };
  }
  const rounded = roundMoney(num);
  if (rounded <= 0) {
    return { ok: false, error: "Price must be greater than $0.00." };
  }
  return { ok: true, price: rounded };
}

/**
 * Applies a market price refresh. Updates market_price, price_updated_at and
 * price_status, but NEVER clears or overwrites manual_price.
 */
export function applyMarketPriceRefresh(
  item: PricedItemLike | null | undefined,
  marketPrice: unknown,
  at: string = new Date().toISOString()
): {
  market_price: number | null;
  manual_price: number | null;
  price_status: PriceStatus;
  price_updated_at: string;
} {
  const manual = getManualPrice(item);
  const market = positivePrice(marketPrice);
  return {
    market_price: market,
    manual_price: manual,
    price_status: manual !== null ? "manual" : market !== null ? "market" : "unavailable",
    price_updated_at: at,
  };
}

/** Sets or clears ("Reset to Market Price") a manual override. */
export function applyManualPriceOverride(
  item: PricedItemLike | null | undefined,
  manualPrice: number | string | null
): {
  manual_price: number | null;
  price_status: PriceStatus;
} {
  let manual: number | null = null;
  if (manualPrice !== null && manualPrice !== undefined) {
    const result = validateManualPriceInput(manualPrice);
    if (!result.ok) throw new Error(result.error);
    manual = result.price;
  }
  const market = getMarketPrice(item);
  return {
    manual_price: manual,
    price_status: manual !== null ? "manual" : market !== null ? "market" : "unavailable",
  };
}

/** Fields for legacy refresh writers so market_price stays in sync. */
export function marketPricePatch(
  marketPrice: unknown,
  at: string = new Date().toISOString()
): {
  market_price: number | null;
  price_status: "market" | "unavailable";
  price_updated_at: string;
} {
  const market = positivePrice(marketPrice);
  return {
    market_price: market,
    price_status: market !== null ? "market" : "unavailable",
    price_updated_at: at,
  };
}

/** Effective price fields for a legacy write, including the legacy column. */
export function legacyEffectivePricePatch(
  item: PricedItemLike,
  legacyColumn: "estimated_market_value" | "market_price_snapshot"
): Record<string, unknown> {
  const effective = getEffectivePrice(item);
  return {
    [legacyColumn]: effective,
    manual_price: getManualPrice(item),
    price_status: getPriceStatus(item),
  };
}
