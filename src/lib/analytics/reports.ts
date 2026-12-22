export interface AnalyticsInventoryRow {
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
}

export interface AnalyticsOrderRow {
  marketplace: string;
  order_status: string;
  total_value: number;
  order_date: string;
  currency?: string | null;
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
  }>;
  revenueTrend: RevenueTrendPoint[];
  salesTotals: {
    completedOrders: number;
    totalRevenue: number;
    averageOrderValue: number | null;
  };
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
}): BusinessAnalyticsReport {
  const mode: InventoryValuationMode = input.valuationMode ?? "cost_basis";
  const byGame = new Map<string, BreakdownBucket>();
  const byRarity = new Map<string, BreakdownBucket>();
  const byTier = new Map<string, BreakdownBucket>();
  const byLocation = new Map<string, BreakdownBucket>();

  for (const row of input.inventory) {
    const qty = Number(row.quantity ?? 0);
    const rawUnitVal =
      mode === "market" ? row.estimated_market_value : row.acquisition_cost;
    const val = rawUnitVal !== null && rawUnitVal !== undefined ? Number(rawUnitVal) : null;
    addToBucket(byGame, row.game_slug.toUpperCase(), qty, val);
    addToBucket(byRarity, row.rarity || "Unspecified", qty, val);
    addToBucket(byTier, getValueTier(val, mode), qty, val);
    addToBucket(byLocation, row.location_path || "Unassigned", qty, val);
  }

  const sortByValueDesc = (m: Map<string, BreakdownBucket>) =>
    Array.from(m.values()).sort((a, b) => b.value - a.value || b.units - a.units);

  // Sales Overview (exclude canceled orders)
  const validOrders = input.orders.filter((o) => o.order_status !== "canceled");
  const mktMap = new Map<string, { orderCount: number; revenue: number }>();
  let totalRevenue = 0;

  for (const order of validOrders) {
    const val = Number(order.total_value ?? 0);
    totalRevenue += val;
    const key = order.marketplace.toUpperCase();
    const prev = mktMap.get(key) ?? { orderCount: 0, revenue: 0 };
    prev.orderCount += 1;
    prev.revenue = Number((prev.revenue + val).toFixed(2));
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
  const revenueTrend: RevenueTrendPoint[] = Array.from(trendMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, stats]) => {
      const [year, month] = key.split("-").map(Number);
      const label = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-US", {
        month: "short",
        year: "2-digit",
        timeZone: "UTC",
      });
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
