import {
  calculateMarketplaceEstimatedFees,
  type SellerFeeOverride,
} from "@/lib/marketplaces/fee-schedules";

export interface AnalyticsInventoryRow {
  id?: string | null;
  sku?: string | null;
  card_name?: string | null;
  card_number?: string | null;
  game_slug: string;
  rarity: string | null;
  set_name?: string | null;
  condition?: string | null;
  finish?: string | null;
  quantity: number;
  reserved_quantity?: number | null;
  estimated_market_value: number | null;
  acquisition_cost: number | null;
  location_path: string | null;
  currency?: string | null;
  created_at?: string | null;
}

export interface AnalyticsOrderItem {
  quantity: number;
  unit_price: number;
  acquisition_cost?: number | null;
  card_name?: string | null;
  game_slug?: string | null;
  condition?: string | null;
  inventory_item_id?: string | null;
}

export interface AnalyticsOrderRow {
  id?: string | null;
  marketplace: string;
  order_status: string;
  total_value: number;
  order_date: string;
  currency?: string | null;
  region?: string | null;
  connection_fee_override?: SellerFeeOverride | null;
  items?: AnalyticsOrderItem[];
}

export interface AnalyticsScanRow {
  status: string;
  created_at?: string | null;
}

export interface RevenueTrendPoint {
  key: string;
  label: string;
  revenue: number;
  orders: number;
}

export interface BreakdownBucket {
  key: string;
  units: number;
  value: number;
  count: number;
}

export interface BusinessAnalyticsReport {
  inventoryByGame: BreakdownBucket[];
  inventoryByRarity: BreakdownBucket[];
  inventoryByValueTier: BreakdownBucket[];
  inventoryByLocation: BreakdownBucket[];
  salesByMarketplace: Array<{
    marketplace: string;
    orderCount: number;
    revenue: number;
    averageOrderValue: number;
    estimatedFees: number | null;
    estimatedProfit: number | null;
    costedOrders: number;
  }>;
  revenueTrend: RevenueTrendPoint[];
  salesTotals: {
    completedOrders: number;
    totalRevenue: number;
    averageOrderValue: number | null;
  };
  profitSummary: {
    completedOrders: number;
    ordersWithFeeEstimate: number;
    ordersWithCostData: number;
    ordersMissingCostData: number;
    totalEstimatedFees: number | null;
    grossProfit: number | null;
  };
  inventoryAging: BreakdownBucket[];
  scanningSummary: {
    totalScanned: number;
    matchedOrInventoried: number;
    needsReview: number;
    failed: number;
    measuredMatchRatePercent: number | null;
  };
  scanningByStatus: Array<{ status: string; count: number }>;
}

export type InventoryValuationMode = "cost_basis" | "market";

function getValueTier(
  price: number | null,
  mode: InventoryValuationMode = "cost_basis"
): string {
  if (price === null || Number.isNaN(price)) {
    return mode === "cost_basis" ? "No Cost Basis" : "Price Unavailable";
  }
  if (price < 1) return "Under $1";
  if (price < 5) return "$1 – $4.99";
  if (price < 25) return "$5 – $24.99";
  if (price < 100) return "$25 – $99.99";
  return "$100+";
}

function addToBucket(
  map: Map<string, BreakdownBucket>,
  key: string,
  units: number,
  unitValue: number | null
) {
  const prev = map.get(key) ?? { key, units: 0, value: 0, count: 0 };
  prev.units += units;
  prev.count += 1;
  if (unitValue !== null && !Number.isNaN(unitValue)) {
    prev.value = Number((prev.value + units * unitValue).toFixed(2));
  }
  map.set(key, prev);
}

export function computeBusinessAnalytics(input: {
  inventory: AnalyticsInventoryRow[];
  orders: AnalyticsOrderRow[];
  scans: AnalyticsScanRow[];
  valuationMode?: InventoryValuationMode;
  asOf?: string;
}): BusinessAnalyticsReport {
  const mode: InventoryValuationMode = input.valuationMode ?? "cost_basis";
  const byGame = new Map<string, BreakdownBucket>();
  const byRarity = new Map<string, BreakdownBucket>();
  const byTier = new Map<string, BreakdownBucket>();
  const byLocation = new Map<string, BreakdownBucket>();
  const byAge = new Map<string, BreakdownBucket>();
  const asOfMs = Date.parse(input.asOf ?? new Date().toISOString());

  for (const row of input.inventory) {
    // Use available units (on-hand minus reserved) so chart totals match the
    // shared inventory selector and never value reserved stock.
    const qty = Math.max(
      0,
      Math.floor(Number(row.quantity ?? 0)) -
        Math.floor(Number(row.reserved_quantity ?? 0))
    );
    const rawUnitVal =
      mode === "market" ? row.estimated_market_value : row.acquisition_cost;
    const val = rawUnitVal !== null && rawUnitVal !== undefined ? Number(rawUnitVal) : null;
    addToBucket(byGame, row.game_slug.toUpperCase(), qty, val);
    addToBucket(byRarity, row.rarity || "Unspecified", qty, val);
    addToBucket(byTier, getValueTier(val, mode), qty, val);
    addToBucket(byLocation, row.location_path || "Unassigned", qty, val);

    const createdMs = row.created_at ? Date.parse(row.created_at) : NaN;
    let ageKey = "Unknown age";
    if (Number.isFinite(createdMs) && Number.isFinite(asOfMs)) {
      const days = Math.max(0, Math.floor((asOfMs - createdMs) / 86_400_000));
      if (days <= 30) ageKey = "0–30 days";
      else if (days <= 90) ageKey = "31–90 days";
      else if (days <= 180) ageKey = "91–180 days";
      else if (days <= 365) ageKey = "181–365 days";
      else ageKey = "365+ days";
    }
    addToBucket(byAge, ageKey, qty, val);
  }

  const sortByValueDesc = (m: Map<string, BreakdownBucket>) =>
    Array.from(m.values()).sort((a, b) => b.value - a.value || b.units - a.units);

  // Completed revenue counts realized sales only: shipped or completed.
  // Open, canceled, and exception orders never inflate completed revenue.
  const completedStatuses = new Set(["shipped", "completed"]);
  const validOrders = input.orders.filter((o) =>
    completedStatuses.has(String(o.order_status ?? "").trim().toLowerCase())
  );
  const mktMap = new Map<
    string,
    {
      orderCount: number;
      revenue: number;
      fees: number;
      feeOrders: number;
      profit: number;
      costedOrders: number;
    }
  >();
  let totalRevenue = 0;
  let totalFees = 0;
  let feeOrders = 0;
  let totalProfit = 0;
  let costedOrders = 0;

  for (const order of validOrders) {
    const val = Number(order.total_value ?? 0);
    totalRevenue += val;
    const key = order.marketplace.toUpperCase();
    const prev = mktMap.get(key) ?? {
      orderCount: 0,
      revenue: 0,
      fees: 0,
      feeOrders: 0,
      profit: 0,
      costedOrders: 0,
    };
    prev.orderCount += 1;
    prev.revenue = Number((prev.revenue + val).toFixed(2));

    const items = order.items ?? [];
    const hasAllCosts =
      items.length > 0 &&
      items.every(
        (item) =>
          item.acquisition_cost !== null && item.acquisition_cost !== undefined
      );
    const acquisitionCost = hasAllCosts
      ? Number(
          items
            .reduce(
              (sum, item) =>
                sum + Number(item.quantity ?? 0) * Number(item.acquisition_cost ?? 0),
              0
            )
            .toFixed(2)
        )
      : null;
    const fee = calculateMarketplaceEstimatedFees({
      provider: order.marketplace.trim().toLowerCase(),
      region: (order.region || "US").trim().toUpperCase(),
      currency: (order.currency || "USD").trim().toUpperCase(),
      listingPrice: val,
      acquisitionCost,
      itemsInOrder: Math.max(
        1,
        items.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0)
      ),
      sellerPaidShipping: 0,
      connectionOverride: order.connection_fee_override ?? null,
    });
    const estimatedFees = fee.totalEstimatedFees;
    if (estimatedFees !== null) {
      totalFees += estimatedFees;
      feeOrders += 1;
      prev.fees = Number((prev.fees + estimatedFees).toFixed(2));
      prev.feeOrders += 1;
    }
    if (hasAllCosts && acquisitionCost !== null) {
      costedOrders += 1;
      prev.costedOrders += 1;
      if (estimatedFees !== null) {
        const orderProfit = val - estimatedFees - acquisitionCost;
        totalProfit += orderProfit;
        prev.profit = Number((prev.profit + orderProfit).toFixed(2));
      }
    }
    mktMap.set(key, prev);
  }

  const salesByMarketplace = Array.from(mktMap.entries())
    .map(([marketplace, stats]) => ({
      marketplace,
      orderCount: stats.orderCount,
      revenue: stats.revenue,
      averageOrderValue:
        stats.orderCount > 0
          ? Number((stats.revenue / stats.orderCount).toFixed(2))
          : 0,
      estimatedFees:
        stats.feeOrders > 0 ? Number(stats.fees.toFixed(2)) : null,
      estimatedProfit:
        stats.costedOrders > 0 && stats.feeOrders > 0
          ? Number(stats.profit.toFixed(2))
          : null,
      costedOrders: stats.costedOrders,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  // Monthly revenue trend for valid orders (sorted oldest → newest)
  const trendMap = new Map<string, { revenue: number; orders: number }>();
  for (const order of validOrders) {
    const date = new Date(order.order_date);
    if (Number.isNaN(date.getTime())) continue;
    const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
    const prev = trendMap.get(key) ?? { revenue: 0, orders: 0 };
    prev.revenue = Number((prev.revenue + Number(order.total_value ?? 0)).toFixed(2));
    prev.orders += 1;
    trendMap.set(key, prev);
  }
  // Fill gaps between the first and last active month, and pad up to two
  // earlier zero months when the range is sparse so a single month still
  // reads as a trend instead of one oversized bar.
  const trendKeys = Array.from(trendMap.keys()).sort((a, b) => a.localeCompare(b));
  const filledKeys: string[] = [];
  if (trendKeys.length > 0) {
    const [firstYear, firstMonth] = trendKeys[0].split("-").map(Number);
    const [lastYear, lastMonth] = trendKeys[trendKeys.length - 1]
      .split("-")
      .map(Number);
    const cursor = new Date(Date.UTC(firstYear, firstMonth - 1, 1));
    const end = new Date(Date.UTC(lastYear, lastMonth - 1, 1));
    while (cursor.getTime() <= end.getTime()) {
      filledKeys.push(
        `${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, "0")}`
      );
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
    const padCount = Math.max(0, 3 - filledKeys.length);
    if (padCount > 0) {
      const padded: string[] = [];
      for (let offset = padCount; offset >= 1; offset -= 1) {
        const pad = new Date(Date.UTC(firstYear, firstMonth - 1 - offset, 1));
        padded.push(
          `${pad.getUTCFullYear()}-${String(pad.getUTCMonth() + 1).padStart(2, "0")}`
        );
      }
      filledKeys.unshift(...padded);
    }
  }
  const revenueTrend: RevenueTrendPoint[] = filledKeys.map((key) => {
    const stats = trendMap.get(key) ?? { revenue: 0, orders: 0 };
    const [year, month] = key.split("-").map(Number);
    const monthShort = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString(
      "en-US",
      { month: "short", timeZone: "UTC" }
    );
    const label = `${monthShort} '${String(year).slice(-2)}`;
    return { key, label, ...stats };
  });

  // Scanning Activity — never fabricate a percentage when totalScanned === 0
  const totalScanned = input.scans.length;
  const matchedOrInventoried = input.scans.filter(
    (s) => s.status === "matched" || s.status === "added_to_inventory"
  ).length;
  const needsReview = input.scans.filter(
    (s) => s.status === "needs_review"
  ).length;
  const failed = input.scans.filter((s) => s.status === "failed").length;
  const statusCounts = new Map<string, number>();
  for (const scan of input.scans) {
    statusCounts.set(scan.status, (statusCounts.get(scan.status) ?? 0) + 1);
  }
  const scanningByStatus = Array.from(statusCounts.entries())
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => b.count - a.count);

  return {
    inventoryByGame: sortByValueDesc(byGame),
    inventoryByRarity: sortByValueDesc(byRarity),
    inventoryByValueTier: sortByValueDesc(byTier),
    inventoryByLocation: sortByValueDesc(byLocation),
    salesByMarketplace,
    revenueTrend,
    salesTotals: {
      completedOrders: validOrders.length,
      totalRevenue: Number(totalRevenue.toFixed(2)),
      averageOrderValue:
        validOrders.length > 0
          ? Number((totalRevenue / validOrders.length).toFixed(2))
          : null,
    },
    profitSummary: {
      completedOrders: validOrders.length,
      ordersWithFeeEstimate: feeOrders,
      ordersWithCostData: costedOrders,
      ordersMissingCostData: Math.max(0, validOrders.length - costedOrders),
      totalEstimatedFees: feeOrders > 0 ? Number(totalFees.toFixed(2)) : null,
      grossProfit:
        costedOrders > 0 && feeOrders > 0 ? Number(totalProfit.toFixed(2)) : null,
    },
    inventoryAging: sortByValueDesc(byAge),
    scanningSummary: {
      totalScanned,
      matchedOrInventoried,
      needsReview,
      failed,
      measuredMatchRatePercent:
        totalScanned > 0
          ? Number(((matchedOrInventoried / totalScanned) * 100).toFixed(1))
          : null,
    },
    scanningByStatus,
  };
}
