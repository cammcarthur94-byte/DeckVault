"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AreaChart,
  BarChart3,
  Boxes,
  CircleDollarSign,
  Filter,
  LineChart,
  MapPin,
  Package,
  Percent,
  RotateCcw,
  ScanLine,
  ShoppingCart,
  Store,
  Tag,
  TrendingUp,
} from "lucide-react";
import {
  computeBusinessAnalytics,
  type AnalyticsInventoryRow,
  type AnalyticsOrderRow,
  type AnalyticsScanRow,
  type InventoryValuationMode,
} from "@/lib/analytics/reports";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import { summarizeInventory } from "@/lib/inventory/selectors";
import { MetricCard } from "@/components/shared/metric-card";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  InteractiveChartCard,
  RevenueTrendChart,
  formatChartMoney,
  type TrendChartType,
} from "@/components/analytics/charts";

type RangeKey = "30" | "90" | "365" | "all" | "custom";

const RANGE_ITEMS: Record<RangeKey, string> = {
  "30": "Last 30 days",
  "90": "Last 90 days",
  "365": "Last 12 months",
  all: "All time",
  custom: "Custom range",
};

export interface AnalyticsWorkspaceProps {
  inventory: AnalyticsInventoryRow[];
  orders: AnalyticsOrderRow[];
  scans: AnalyticsScanRow[];
  activeListings: number;
  baseCurrency: string;
  businessName: string;
}

function filterLabel(value: string): string {
  return value
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function currencyLabel(code: string): string {
  return code.toUpperCase();
}

// KPI cards show exact amounts, matching the Dashboard formatting.
function formatKpiMoney(value: number | null, currency: string): string {
  if (value === null) return "—";
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

function gameLabel(slug: string): string {
  return SUPPORTED_GAMES.find((g) => g.slug === slug)?.name ?? slug.toUpperCase();
}

export function AnalyticsWorkspace({
  inventory,
  orders,
  scans,
  activeListings,
  baseCurrency,
  businessName,
}: AnalyticsWorkspaceProps) {
  const [range, setRange] = useState<RangeKey>("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [currency, setCurrency] = useState(baseCurrency.toUpperCase());
  const [marketplace, setMarketplace] = useState("all");
  const [game, setGame] = useState("all");
  const [setFilter, setSetFilter] = useState("all");
  const [rarityFilter, setRarityFilter] = useState("all");
  const [conditionFilter, setConditionFilter] = useState("all");
  // Default to market value so Analytics matches the Dashboard KPI definition.
  // Cost basis is shown as its own card, and the selector still drives charts.
  const [valuationMode, setValuationMode] =
    useState<InventoryValuationMode>("market");
  const [trendChartType, setTrendChartType] = useState<TrendChartType>("area");
  const [trendMetric, setTrendMetric] = useState<"revenue" | "orders">("revenue");

  const currencies = useMemo(() => {
    const set = new Set<string>([baseCurrency.toUpperCase()]);
    for (const row of inventory) set.add((row.currency || baseCurrency).toUpperCase());
    for (const row of orders) set.add((row.currency || baseCurrency).toUpperCase());
    return Array.from(set).sort();
  }, [inventory, orders, baseCurrency]);

  const marketplaces = useMemo(() => {
    const set = new Set<string>();
    for (const row of orders) set.add(row.marketplace.toUpperCase());
    return Array.from(set).sort();
  }, [orders]);

  const games = useMemo(() => {
    const set = new Set<string>();
    for (const row of inventory) set.add(row.game_slug);
    return Array.from(set).sort();
  }, [inventory]);

  const sets = useMemo(() => {
    const set = new Set<string>();
    for (const row of inventory) {
      if (row.set_name && row.set_name.trim()) set.add(row.set_name.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [inventory]);

  const rarities = useMemo(() => {
    const set = new Set<string>();
    for (const row of inventory) {
      if (row.rarity && row.rarity.trim()) set.add(row.rarity.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [inventory]);

  const conditions = useMemo(() => {
    const set = new Set<string>();
    for (const row of inventory) {
      if (row.condition && row.condition.trim()) set.add(row.condition.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [inventory]);

  const bounds = useMemo(() => {
    if (range === "all") return { start: null as Date | null, end: null as Date | null };
    if (range === "custom") {
      const start = customFrom ? new Date(`${customFrom}T00:00:00`) : null;
      const end = customTo ? new Date(`${customTo}T23:59:59.999`) : null;
      return {
        start: start && !Number.isNaN(start.getTime()) ? start : null,
        end: end && !Number.isNaN(end.getTime()) ? end : null,
      };
    }
    const days = Number(range);
    const end = new Date();
    const start = new Date(end.getTime() - days * 24 * 60 * 60 * 1000);
    return { start, end };
  }, [range, customFrom, customTo]);

  const { filteredInventory, filteredOrders, filteredScans } = useMemo(() => {
    const inv = inventory.filter((row) => {
      const rowCurrency = (row.currency || baseCurrency).toUpperCase();
      if (rowCurrency !== currency) return false;
      if (game !== "all" && row.game_slug !== game) return false;
      if (setFilter !== "all" && (row.set_name ?? "") !== setFilter) return false;
      if (rarityFilter !== "all" && (row.rarity ?? "") !== rarityFilter) return false;
      if (conditionFilter !== "all" && (row.condition ?? "") !== conditionFilter) return false;
      return true;
    });
    const ords = orders.filter((row) => {
      const rowCurrency = (row.currency || baseCurrency).toUpperCase();
      if (rowCurrency !== currency) return false;
      if (marketplace !== "all" && row.marketplace.toUpperCase() !== marketplace) return false;
      if (bounds.start || bounds.end) {
        const date = new Date(row.order_date);
        if (Number.isNaN(date.getTime())) return false;
        if (bounds.start && date < bounds.start) return false;
        if (bounds.end && date > bounds.end) return false;
      }
      return true;
    });
    const scns = scans.filter((row) => {
      if (!bounds.start && !bounds.end) return true;
      if (!row.created_at) return false;
      const date = new Date(row.created_at);
      if (Number.isNaN(date.getTime())) return false;
      if (bounds.start && date < bounds.start) return false;
      if (bounds.end && date > bounds.end) return false;
      return true;
    });
    return { filteredInventory: inv, filteredOrders: ords, filteredScans: scns };
  }, [
    inventory,
    orders,
    scans,
    currency,
    game,
    setFilter,
    rarityFilter,
    conditionFilter,
    marketplace,
    bounds,
    baseCurrency,
  ]);

  const report = useMemo(
    () =>
      computeBusinessAnalytics({
        inventory: filteredInventory,
        orders: filteredOrders,
        scans: filteredScans,
        valuationMode,
      }),
    [filteredInventory, filteredOrders, filteredScans, valuationMode]
  );

  // Shared selector: same stock and valuation definitions as the Dashboard.
  const inventorySummary = useMemo(
    () => summarizeInventory(filteredInventory, currency),
    [filteredInventory, currency]
  );
  const totalUnits = inventorySummary.totalCards;
  const otherCurrencyUnits = useMemo(
    () =>
      inventory
        .filter(
          (row) =>
            (row.currency || baseCurrency).toUpperCase() !== currency &&
            (game === "all" || row.game_slug === game)
        )
        .reduce((sum, row) => sum + Number(row.quantity ?? 0), 0),
    [inventory, baseCurrency, currency, game]
  );
  const inventoryValue = useMemo(
    () => report.inventoryByGame.reduce((sum, b) => sum + b.value, 0),
    [report.inventoryByGame]
  );

  const currencyItems = useMemo(
    () => Object.fromEntries(currencies.map((c) => [c, currencyLabel(c)])),
    [currencies]
  );
  const marketplaceItems = useMemo(
    () => ({
      all: "All marketplaces",
      ...Object.fromEntries(marketplaces.map((m) => [m, m])),
    }),
    [marketplaces]
  );
  const gameItems = useMemo(
    () => ({
      all: "All games",
      ...Object.fromEntries(games.map((g) => [g, gameLabel(g)])),
    }),
    [games]
  );
  const setItems = useMemo(
    () => ({
      all: "All sets",
      ...Object.fromEntries(sets.map((s) => [s, s])),
    }),
    [sets]
  );
  const rarityItems = useMemo(
    () => ({
      all: "All rarities",
      ...Object.fromEntries(rarities.map((r) => [r, r])),
    }),
    [rarities]
  );
  const conditionItems = useMemo(
    () => ({
      all: "All conditions",
      ...Object.fromEntries(conditions.map((c) => [c, filterLabel(c)])),
    }),
    [conditions]
  );

  const filtersActive =
    range !== "all" ||
    currency !== baseCurrency.toUpperCase() ||
    marketplace !== "all" ||
    game !== "all" ||
    setFilter !== "all" ||
    rarityFilter !== "all" ||
    conditionFilter !== "all";

  function resetFilters() {
    setRange("all");
    setCustomFrom("");
    setCustomTo("");
    setCurrency(baseCurrency.toUpperCase());
    setMarketplace("all");
    setGame("all");
    setSetFilter("all");
    setRarityFilter("all");
    setConditionFilter("all");
  }

  const hasSales = report.salesTotals.completedOrders > 0;
  const hasInventory = filteredInventory.length > 0;
  const rangeLabel =
    range === "all"
      ? "All time"
      : range === "custom"
        ? `${customFrom || "Start"} → ${customTo || "Today"}`
        : RANGE_ITEMS[range];

  return (
    <div className="space-y-4">
      {/* Filter bar */}
      <Card className="shadow-xs">
        <CardContent className="flex flex-col gap-3 p-3 sm:p-4">
          <div className="flex flex-wrap items-end gap-2.5">
            <div className="grid flex-1 grid-cols-2 gap-2.5 sm:flex sm:flex-none sm:flex-wrap">
              <div className="min-w-[135px] space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground" htmlFor="analytics-range">
                  Date range
                </label>
                <Select
                  items={RANGE_ITEMS}
                  value={range}
                  onValueChange={(v) => {
                    if (v) setRange(v as RangeKey);
                  }}
                >
                  <SelectTrigger id="analytics-range" size="sm" className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(RANGE_ITEMS).map(([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-[92px] space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground" htmlFor="analytics-currency">
                  Currency
                </label>
                <Select
                  items={currencyItems}
                  value={currency}
                  onValueChange={(v) => {
                    if (v) setCurrency(v);
                  }}
                >
                  <SelectTrigger id="analytics-currency" size="sm" className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {currencies.map((c) => (
                      <SelectItem key={c} value={c}>
                        {currencyLabel(c)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-[140px] space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground" htmlFor="analytics-marketplace">
                  Marketplace
                </label>
                <Select
                  items={marketplaceItems}
                  value={marketplace}
                  onValueChange={(v) => {
                    if (v) setMarketplace(v);
                  }}
                >
                  <SelectTrigger id="analytics-marketplace" size="sm" className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All marketplaces</SelectItem>
                    {marketplaces.map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-[125px] space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground" htmlFor="analytics-game">
                  Game
                </label>
                <Select
                  items={gameItems}
                  value={game}
                  onValueChange={(v) => {
                    if (v) setGame(v);
                  }}
                >
                  <SelectTrigger id="analytics-game" size="sm" className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All games</SelectItem>
                    {games.map((g) => (
                      <SelectItem key={g} value={g}>
                        {gameLabel(g)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-[130px] space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground" htmlFor="analytics-set">
                  Set
                </label>
                <Select
                  items={setItems}
                  value={setFilter}
                  onValueChange={(v) => {
                    if (v) setSetFilter(v);
                  }}
                >
                  <SelectTrigger id="analytics-set" size="sm" className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All sets</SelectItem>
                    {sets.map((s) => (
                      <SelectItem key={s} value={s}>
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-[120px] space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground" htmlFor="analytics-rarity">
                  Rarity
                </label>
                <Select
                  items={rarityItems}
                  value={rarityFilter}
                  onValueChange={(v) => {
                    if (v) setRarityFilter(v);
                  }}
                >
                  <SelectTrigger id="analytics-rarity" size="sm" className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All rarities</SelectItem>
                    {rarities.map((r) => (
                      <SelectItem key={r} value={r}>
                        {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-[125px] space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground" htmlFor="analytics-condition">
                  Condition
                </label>
                <Select
                  items={conditionItems}
                  value={conditionFilter}
                  onValueChange={(v) => {
                    if (v) setConditionFilter(v);
                  }}
                >
                  <SelectTrigger id="analytics-condition" size="sm" className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All conditions</SelectItem>
                    {conditions.map((c) => (
                      <SelectItem key={c} value={c}>
                        {filterLabel(c)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-[148px] space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground" htmlFor="analytics-valuation">
                  Inventory Valuation
                </label>
                <Select
                  items={{
                    cost_basis: "Cost Basis (Paid)",
                    market: "Est. Market Value",
                  }}
                  value={valuationMode}
                  onValueChange={(v) => {
                    if (v === "cost_basis" || v === "market") setValuationMode(v);
                  }}
                >
                  <SelectTrigger id="analytics-valuation" size="sm" className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cost_basis">Cost Basis (Paid)</SelectItem>
                    <SelectItem value="market">Est. Market Value</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {filtersActive && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 text-xs"
                onClick={resetFilters}
              >
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                Reset filters
              </Button>
            )}
          </div>
          {range === "custom" && (
            <div className="flex flex-wrap items-end gap-2.5">
              <div className="space-y-1">
                <label htmlFor="analytics-from" className="text-[11px] font-medium text-muted-foreground">
                  From
                </label>
                <input
                  id="analytics-from"
                  type="date"
                  value={customFrom}
                  max={customTo || undefined}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="h-8 rounded-md border bg-background px-2.5 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="analytics-to" className="text-[11px] font-medium text-muted-foreground">
                  To
                </label>
                <input
                  id="analytics-to"
                  type="date"
                  value={customTo}
                  min={customFrom || undefined}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="h-8 rounded-md border bg-background px-2.5 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            </div>
          )}
          <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
            <Filter className="mt-0.5 h-3 w-3 shrink-0" />
            <span>
              {businessName} · {rangeLabel} · {currency}. Stock, cost basis, and market value
              reflect active inventory now; sales and scans follow the date range. Est. Market Value
              covers available units and Cost Basis covers on-hand units. Other currencies are never
              blended or converted.
            </span>
          </p>
        </CardContent>
      </Card>

      {/* Summary metrics — shared definitions with the Dashboard */}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <MetricCard
          compact
          label="Est. Market Value"
          value={formatKpiMoney(inventorySummary.marketValue, currency)}
          subtext={
            inventorySummary.missingMarketUnits > 0
              ? `Available units · ${inventorySummary.missingMarketUnits.toLocaleString()} unpriced unit${inventorySummary.missingMarketUnits === 1 ? "" : "s"}`
              : "Available units × estimated value"
          }
          icon={<CircleDollarSign className="h-3.5 w-3.5" />}
          tone="accent"
        />
        <MetricCard
          compact
          label="Cost Basis"
          value={formatKpiMoney(inventorySummary.costBasis, currency)}
          subtext={
            inventorySummary.missingCostUnits > 0
              ? `On-hand cost · ${inventorySummary.missingCostUnits.toLocaleString()} unit${inventorySummary.missingCostUnits === 1 ? "" : "s"} missing cost`
              : "Acquisition cost of on-hand stock"
          }
          icon={<CircleDollarSign className="h-3.5 w-3.5" />}
        />
        <MetricCard
          compact
          label="Units in Stock"
          value={totalUnits.toLocaleString()}
          subtext={
            otherCurrencyUnits > 0
              ? `${inventorySummary.uniqueItems} item${inventorySummary.uniqueItems === 1 ? "" : "s"} · ${otherCurrencyUnits} unit${otherCurrencyUnits === 1 ? "" : "s"} in other currencies hidden`
              : `${inventorySummary.uniqueItems} unique item${inventorySummary.uniqueItems === 1 ? "" : "s"}`
          }
          icon={<Boxes className="h-3.5 w-3.5" />}
        />
        <MetricCard
          compact
          label="Active Listings"
          value={activeListings.toLocaleString()}
          subtext="Distinct live marketplace listings"
          icon={<Tag className="h-3.5 w-3.5" />}
        />
        <MetricCard
          compact
          label="Orders"
          value={report.salesTotals.completedOrders.toLocaleString()}
          subtext="Excludes canceled"
          icon={<ShoppingCart className="h-3.5 w-3.5" />}
        />
        <MetricCard
          compact
          label="Revenue"
          value={formatKpiMoney(report.salesTotals.totalRevenue, currency)}
          subtext={
            report.salesTotals.averageOrderValue !== null
              ? `AOV ${formatKpiMoney(report.salesTotals.averageOrderValue, currency)}`
              : "No orders in range"
          }
          icon={<TrendingUp className="h-3.5 w-3.5" />}
          tone="success"
        />
        <MetricCard
          compact
          label="Match Rate"
          value={
            report.scanningSummary.measuredMatchRatePercent !== null
              ? `${report.scanningSummary.measuredMatchRatePercent}%`
              : "—"
          }
          subtext={
            report.scanningSummary.totalScanned > 0
              ? `${report.scanningSummary.matchedOrInventoried}/${report.scanningSummary.totalScanned} scans matched or added`
              : "No scans in range"
          }
          icon={<Percent className="h-3.5 w-3.5" />}
        />
        <MetricCard
          compact
          label="Valuation in Charts"
          value={formatKpiMoney(inventoryValue, currency)}
          subtext={
            valuationMode === "market"
              ? `Est. market value · ${inventorySummary.valuedUnits.toLocaleString()} priced unit${inventorySummary.valuedUnits === 1 ? "" : "s"}`
              : `Cost basis · ${inventorySummary.missingCostUnits.toLocaleString()} unit${inventorySummary.missingCostUnits === 1 ? "" : "s"} missing cost`
          }
          icon={<TrendingUp className="h-3.5 w-3.5" />}
        />
      </div>

      {/* Revenue trend */}
      <Card className="shadow-xs">
        <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-2 pb-2">
          <div>
            <CardTitle className="text-sm font-semibold">
              {trendMetric === "orders" ? "Order Volume Trend" : "Revenue Trend"}
            </CardTitle>
            <CardDescription className="text-xs">
              Monthly completed {trendMetric === "orders" ? "orders" : `revenue in ${currency}`} ({rangeLabel}).
            </CardDescription>
          </div>
          {report.revenueTrend.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex items-center rounded-md border bg-muted/40 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setTrendMetric("revenue")}
                className={`rounded px-2 py-0.5 font-medium transition-colors ${
                  trendMetric === "revenue"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Revenue
              </button>
              <button
                type="button"
                onClick={() => setTrendMetric("orders")}
                className={`rounded px-2 py-0.5 font-medium transition-colors ${
                  trendMetric === "orders"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Orders
              </button>
            </div>
            <div className="inline-flex items-center rounded-md border bg-muted/40 p-0.5">
              {(
                [
                  { type: "area", label: "Area", Icon: AreaChart },
                  { type: "line", label: "Line", Icon: LineChart },
                  { type: "column", label: "Columns", Icon: BarChart3 },
                ] as const
              ).map(({ type, label, Icon }) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setTrendChartType(type)}
                  title={`${label} chart`}
                  className={`rounded p-1 transition-colors ${
                    trendChartType === type
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              ))}
            </div>
            <BadgeMini>
              {report.revenueTrend.length} month{report.revenueTrend.length === 1 ? "" : "s"}
            </BadgeMini>
          </div>
          )}
        </CardHeader>
        <CardContent className="pt-1">
          {report.revenueTrend.length > 0 ? (
            <RevenueTrendChart
              data={report.revenueTrend}
              currency={currency}
              chartType={trendChartType}
              metric={trendMetric}
            />
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed bg-muted/15 px-3 py-2.5 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <TrendingUp className="h-3.5 w-3.5" />
                No completed sales in this view. Revenue trends appear after orders sync or are recorded.
              </span>
              <Button size="xs" variant="outline" nativeButton={false} render={<Link href="/orders" />}>
                View Orders
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Inventory breakdowns — each defaults to a distinct, data-appropriate visual and is editable */}
      <div className="grid gap-4 md:grid-cols-2">
        <InteractiveChartCard
          storageKey="inventory-by-game"
          defaultConfig={{
            title: "Inventory by Game",
            chartType: "donut",
            metric: "value",
            sort: "desc",
            maxItems: 8,
            palette: "multi",
          }}
          description="Share of estimated value and units by TCG. Click a slice to filter."
          currency={currency}
          data={report.inventoryByGame.map((b) => {
            const slug = b.key.toLowerCase();
            return {
              key: slug,
              label: gameLabel(slug),
              value: b.value,
              units: b.units,
            };
          })}
          activeFilterKey={game !== "all" ? game : null}
          onSelectDatum={(d) =>
            setGame((prev) => (prev === d.key ? "all" : d.key))
          }
          filterHint="Click any game slice to cross-filter the dashboard."
          emptyState={<InventoryEmpty hasFilters={filtersActive} onReset={resetFilters} />}
        />

        <InteractiveChartCard
          storageKey="inventory-by-rarity"
          defaultConfig={{
            title: "Inventory by Rarity",
            chartType: "column",
            metric: "value",
            sort: "desc",
            maxItems: 8,
            palette: "ocean",
          }}
          description="Stock distribution across verified rarities."
          currency={currency}
          data={report.inventoryByRarity.map((b) => ({
            key: b.key,
            label: b.key,
            value: b.value,
            units: b.units,
          }))}
          filterHint="Click any column or switch to Units / Donut / Treemap above."
          emptyState={<InventoryEmpty hasFilters={filtersActive} onReset={resetFilters} />}
        />

        <InteractiveChartCard
          storageKey="inventory-by-location"
          defaultConfig={{
            title: "Inventory by Location",
            chartType: "treemap",
            metric: "value",
            sort: "desc",
            maxItems: 8,
            palette: "violet",
          }}
          icon={<MapPin className="h-3.5 w-3.5 text-primary shrink-0" />}
          description="Proportional storage value & units per location."
          currency={currency}
          data={report.inventoryByLocation.map((b) => ({
            key: b.key,
            label: b.key,
            value: b.value,
            units: b.units,
          }))}
          filterHint="Click a location tile to inspect unit average & % share."
          emptyState={<InventoryEmpty hasFilters={filtersActive} onReset={resetFilters} />}
        />

        <InteractiveChartCard
          storageKey="inventory-by-value-tier"
          defaultConfig={{
            title: "Inventory by Value Tier",
            chartType: "bar",
            metric: "value",
            sort: "desc",
            maxItems: 8,
            palette: "emerald",
          }}
          description="Price brackets; unpriced cards are tracked separately."
          currency={currency}
          data={report.inventoryByValueTier.map((b) => ({
            key: b.key,
            label: b.key,
            value: b.value,
            units: b.units,
          }))}
          filterHint="Toggle Value vs Units or switch chart style via the toolbar."
          emptyState={<InventoryEmpty hasFilters={filtersActive} onReset={resetFilters} />}
        />
      </div>

      {/* Recognition + Marketplace */}
      <div className="grid gap-4 lg:grid-cols-12">
        <Card className="shadow-xs lg:col-span-5">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <div>
              <CardTitle className="text-sm font-semibold">Recognition Performance</CardTitle>
              <CardDescription className="text-xs">
                Scan outcomes in {rangeLabel.toLowerCase()}. Match Rate = scans marked Matched
                or Added to Inventory ÷ all scans. Items awaiting review count as unmatched.
              </CardDescription>
            </div>
            <Button
              size="xs"
              variant="outline"
              nativeButton={false}
              render={<Link href="/scanning" />}
            >
              <ScanLine className="mr-1 h-3 w-3" />
              Scan
            </Button>
          </CardHeader>
          <CardContent className="pt-1">
            {report.scanningSummary.totalScanned > 0 ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <MiniStat label="Total Scans" value={report.scanningSummary.totalScanned} />
                  <MiniStat
                    label="Verified"
                    value={report.scanningSummary.matchedOrInventoried}
                    tone="success"
                  />
                  <MiniStat
                    label="Needs Review"
                    value={report.scanningSummary.needsReview}
                    tone="warning"
                  />
                  <MiniStat
                    label="Failed"
                    value={report.scanningSummary.failed}
                    tone={report.scanningSummary.failed > 0 ? "danger" : "default"}
                  />
                </div>
                <div className="space-y-2">
                  {report.scanningByStatus.slice(0, 6).map((row) => {
                    const pct = Math.round((row.count / report.scanningSummary.totalScanned) * 100);
                    return (
                      <div key={row.status} className="flex items-center gap-2.5">
                        <StatusBadge status={row.status} className="w-[128px] justify-center" />
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-primary/80"
                            style={{ width: `${Math.max(3, pct)}%` }}
                          />
                        </div>
                        <span className="w-16 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
                          {row.count} · {pct}%
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <EmptyState
                compact
                icon={<ScanLine className="h-4 w-4" />}
                title="No scans in this range"
                description="Recognition outcomes appear once cards are scanned and processed."
                action={
                  <Button size="xs" nativeButton={false} render={<Link href="/scanning" />}>
                    Start Scanning
                  </Button>
                }
              />
            )}
          </CardContent>
        </Card>

        <Card className="shadow-xs lg:col-span-7">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <div>
              <CardTitle className="text-sm font-semibold flex items-center gap-1.5">
                <Store className="h-3.5 w-3.5 text-primary" />
                Marketplace Performance
              </CardTitle>
              <CardDescription className="text-xs">
                Completed orders only; canceled orders are excluded.
              </CardDescription>
            </div>
            <Button
              size="xs"
              variant="outline"
              nativeButton={false}
              render={<Link href="/marketplaces" />}
            >
              Channels
            </Button>
          </CardHeader>
          <CardContent className="pt-1">
            {report.salesByMarketplace.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[380px] text-xs">
                  <thead className="border-y bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="px-2.5 py-1.5 text-left font-medium">Marketplace</th>
                      <th className="px-2.5 py-1.5 text-right font-medium">Orders</th>
                      <th className="px-2.5 py-1.5 text-right font-medium">Revenue</th>
                      <th className="px-2.5 py-1.5 text-right font-medium">AOV</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {report.salesByMarketplace.map((row) => (
                      <tr key={row.marketplace} className="hover:bg-muted/30">
                        <td className="px-2.5 py-2 font-medium">
                          <span className="inline-flex items-center gap-1.5">
                            <Package className="h-3 w-3 text-muted-foreground" />
                            {row.marketplace}
                          </span>
                        </td>
                        <td className="px-2.5 py-2 text-right tabular-nums">{row.orderCount}</td>
                        <td className="px-2.5 py-2 text-right font-medium tabular-nums">
                          {formatChartMoney(row.revenue, currency)}
                        </td>
                        <td className="px-2.5 py-2 text-right tabular-nums text-muted-foreground">
                          {formatChartMoney(row.averageOrderValue, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                compact
                icon={<ShoppingCart className="h-4 w-4" />}
                title="No marketplace sales in this view"
                description={
                  hasSales
                    ? "No orders match the selected marketplace, currency, and date range."
                    : "Connect a marketplace channel or record orders to measure performance."
                }
                action={
                  filtersActive ? (
                    <Button size="xs" variant="outline" onClick={resetFilters}>
                      Reset filters
                    </Button>
                  ) : (
                    <Button size="xs" variant="outline" nativeButton={false} render={<Link href="/marketplaces" />}>
                      View Channels
                    </Button>
                  )
                }
              />
            )}
          </CardContent>
        </Card>
      </div>

      {!hasInventory && !hasSales && report.scanningSummary.totalScanned === 0 && (
        <p className="text-center text-[11px] text-muted-foreground">
          No activity yet for the selected filters. Data comes directly from your workspace records.
        </p>
      )}
    </div>
  );
}

function BadgeMini({ children }: { children: React.ReactNode }) {
  return (
    <span className="shrink-0 rounded-full border bg-muted/40 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
      {children}
    </span>
  );
}

function MiniStat({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: number;
  tone?: "default" | "success" | "warning" | "danger";
}) {
  const toneClass =
    tone === "success"
      ? "text-emerald-700 dark:text-emerald-300"
      : tone === "warning"
        ? "text-amber-700 dark:text-amber-300"
        : tone === "danger"
          ? "text-destructive"
          : "";
  return (
    <div className="rounded-md border p-2">
      <p className="text-[10px] text-muted-foreground">{label}</p>
      <p className={`text-base font-semibold tabular-nums ${toneClass}`}>
        {value.toLocaleString()}
      </p>
    </div>
  );
}

function InventoryEmpty({
  hasFilters,
  onReset,
}: {
  hasFilters: boolean;
  onReset: () => void;
}) {
  return (
    <EmptyState
      compact
      icon={<Boxes className="h-4 w-4" />}
      title="No inventory in this view"
      description="Add or import stock for the selected game and currency to see this breakdown."
      action={
        hasFilters ? (
          <Button size="xs" variant="outline" onClick={onReset}>
            Reset filters
          </Button>
        ) : (
          <Button size="xs" variant="outline" nativeButton={false} render={<Link href="/inventory" />}>
            Open Inventory
          </Button>
        )
      }
    />
  );
}
