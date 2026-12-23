/**
 * Shared inventory selectors used by the Dashboard and Analytics so both pages
 * use the same definitions for stock, cost basis, and estimated market value.
 */

export interface InventorySummaryRow {
  quantity?: number | string | null;
  reserved_quantity?: number | string | null;
  acquisition_cost?: number | string | null;
  estimated_market_value?: number | string | null;
  currency?: string | null;
  archived_at?: string | null;
  merged_into_item_id?: string | null;
}

export interface InventorySummary {
  /** On-hand units across active records in the selected currency scope. */
  totalCards: number;
  /** Units not reserved (quantity - reserved). */
  availableCards: number;
  uniqueItems: number;
  /** Estimated market value of available units. Null when no row has a price. */
  marketValue: number | null;
  /** Acquisition cost of on-hand units. Null when no row has a cost. */
  costBasis: number | null;
  /** Available units that have an estimated market value. */
  valuedUnits: number;
  /** Units (on-hand) with a missing acquisition cost. */
  missingCostUnits: number;
  /** Available units with a missing estimated market value. */
  missingMarketUnits: number;
  /** Available units in currencies other than the base currency (not valued). */
  otherCurrencyUnits: number;
}

/**
 * Choose which single currency to show by default.
 *
 * The goal is to avoid an empty Dashboard/Analytics view when the business
 * base currency has no inventory. Values are never converted or blended: this
 * only picks one existing currency from real rows.
 */
export function pickInventoryDisplayCurrency(
  baseCurrency: string,
  rows: readonly InventorySummaryRow[],
  orders: ReadonlyArray<{ currency?: string | null }> = []
): string {
  const base = (baseCurrency || "USD").toUpperCase();
  const unitsByCurrency = new Map<string, number>();
  let hasBaseInventory = false;
  let activeRowCount = 0;

  for (const row of rows) {
    if (!isActiveInventoryRow(row)) continue;
    activeRowCount += 1;
    const rowCurrency = String(row.currency || base).toUpperCase();
    const qty = Math.max(0, Math.floor(Number(row.quantity ?? 0)));
    if (rowCurrency === base && qty > 0) hasBaseInventory = true;
    unitsByCurrency.set(rowCurrency, (unitsByCurrency.get(rowCurrency) ?? 0) + qty);
  }

  if (hasBaseInventory) return base;

  // If there is no base-currency stock, select the currency with the most units.
  if (activeRowCount > 0) {
    const ranked = Array.from(unitsByCurrency.entries()).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
    );
    if (ranked[0] && ranked[0][1] > 0) return ranked[0][0];
  }

  for (const order of orders) {
    const orderCurrency = String(order.currency || base).toUpperCase();
    if (orderCurrency) return orderCurrency;
  }

  return base;
}

export function isActiveInventoryRow(
  row: Pick<InventorySummaryRow, "archived_at" | "merged_into_item_id">
): boolean {
  return !row.archived_at && !row.merged_into_item_id;
}

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * All values are scoped to active records. Market value and cost basis only
 * include rows in the base currency; rows in other currencies are counted in
 * `otherCurrencyUnits` and never converted or blended.
 */
export function summarizeInventory(
  rows: readonly InventorySummaryRow[],
  baseCurrency: string
): InventorySummary {
  const base = (baseCurrency || "USD").toUpperCase();
  let totalCards = 0;
  let availableCards = 0;
  let uniqueItems = 0;
  let marketSum = 0;
  let hasMarket = false;
  let valuedUnits = 0;
  let costSum = 0;
  let hasCost = false;
  let missingCostUnits = 0;
  let missingMarketUnits = 0;
  let otherCurrencyUnits = 0;

  for (const row of rows) {
    if (!isActiveInventoryRow(row)) continue;
    uniqueItems += 1;
    const qty = Math.max(0, Math.floor(Number(row.quantity ?? 0)));
    const reserved = Math.max(0, Math.floor(Number(row.reserved_quantity ?? 0)));
    const available = Math.max(0, qty - reserved);
    totalCards += qty;
    availableCards += available;

    const rowCurrency = String(row.currency || base).toUpperCase();
    if (rowCurrency !== base) {
      otherCurrencyUnits += qty;
      continue;
    }

    const market = toFiniteNumber(row.estimated_market_value);
    if (available > 0) {
      if (market !== null) {
        hasMarket = true;
        valuedUnits += available;
        marketSum += available * market;
      } else {
        missingMarketUnits += available;
      }
    }

    const cost = toFiniteNumber(row.acquisition_cost);
    if (cost !== null) {
      hasCost = true;
      costSum += qty * cost;
    } else if (qty > 0) {
      missingCostUnits += qty;
    }
  }

  return {
    totalCards,
    availableCards,
    uniqueItems,
    marketValue: hasMarket ? Number(marketSum.toFixed(2)) : null,
    costBasis: hasCost ? Number(costSum.toFixed(2)) : null,
    valuedUnits,
    missingCostUnits,
    missingMarketUnits,
    otherCurrencyUnits,
  };
}
