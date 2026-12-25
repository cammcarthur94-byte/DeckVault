/**
 * Workspace currency helpers.
 *
 * All prices in a workspace should be shown in the workspace currency.
 * Amounts stored in another currency are converted with an approximate
 * display rate and the UI shows a subtle FX marker only when converted.
 */

/** Approximate display rates as units of currency per 1 USD. */
const UNITS_PER_USD: Record<string, number> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  CAD: 1.38,
  AUD: 1.52,
  JPY: 150,
};

export function normalizeCurrency(value: string | null | undefined, fallback = "USD"): string {
  const code = (value ?? "").trim().toUpperCase();
  return code || fallback.trim().toUpperCase();
}

/** Returns the display rate from one currency to another, or null when unknown. */
export function getFxRate(
  fromCurrency: string | null | undefined,
  toCurrency: string | null | undefined
): number | null {
  const from = normalizeCurrency(fromCurrency);
  const to = normalizeCurrency(toCurrency);
  if (from === to) return 1;
  const fromUnits = UNITS_PER_USD[from];
  const toUnits = UNITS_PER_USD[to];
  if (!fromUnits || !toUnits) return null;
  return toUnits / fromUnits;
}

/** Converts a display amount into the target currency. Returns null when no rate exists. */
export function convertDisplayAmount(
  value: number,
  fromCurrency: string | null | undefined,
  toCurrency: string | null | undefined
): { amount: number; rate: number; from: string; to: string } | null {
  const from = normalizeCurrency(fromCurrency);
  const to = normalizeCurrency(toCurrency);
  const rate = getFxRate(from, to);
  if (rate === null) return null;
  return { amount: value * rate, rate, from, to };
}

/** Formats a money value in one currency with a consistent symbol and decimals. */
export function formatCurrencyValue(value: number, currency: string | null | undefined): string {
  const code = normalizeCurrency(currency);
  const safe = Number.isFinite(value) ? value : 0;
  try {
    const digits = code === "JPY" ? 0 : 2;
    const formatted = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(safe);
    // Intl prints a generic sign for codes it has no symbol for; show the code instead.
    if (formatted.includes("\u00a4")) return `${code} ${safe.toFixed(digits)}`;
    return formatted;
  } catch {
    return `${code} ${safe.toFixed(2)}`;
  }
}

export interface WorkspaceMoneyResult {
  /** Formatted value in the workspace currency (or source currency if no FX rate). */
  text: string;
  /** True when the value was converted from another currency. */
  converted: boolean;
  /** Currency the original value was stored in when conversion happened. */
  fromCurrency: string | null;
}

/**
 * Formats money in the workspace currency.
 * Converts from `sourceCurrency` when it differs, and flags the result for a subtle FX marker.
 */
export function formatWorkspaceMoney(
  value: number | null | undefined,
  options: { workspaceCurrency: string | null | undefined; sourceCurrency?: string | null }
): WorkspaceMoneyResult {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return { text: "—", converted: false, fromCurrency: null };
  }
  const workspaceCurrency = normalizeCurrency(options.workspaceCurrency);
  const sourceCurrency = normalizeCurrency(options.sourceCurrency, workspaceCurrency);
  if (sourceCurrency === workspaceCurrency) {
    return { text: formatCurrencyValue(value, workspaceCurrency), converted: false, fromCurrency: null };
  }
  const converted = convertDisplayAmount(value, sourceCurrency, workspaceCurrency);
  if (!converted) {
    return { text: formatCurrencyValue(value, sourceCurrency), converted: false, fromCurrency: null };
  }
  return {
    text: formatCurrencyValue(converted.amount, workspaceCurrency),
    converted: true,
    fromCurrency: sourceCurrency,
  };
}
