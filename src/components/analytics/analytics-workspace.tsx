"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AreaChart,
  ArrowRight,
  BarChart3,
  Bookmark,
  Boxes,
  ChevronDown,
  CircleDollarSign,
  Download,
  Filter,
  LineChart,
  MapPin,
  Package,
  Percent,
  RotateCcw,
  Save,
  ScanLine,
  ShoppingCart,
  Store,
  Tag,
  TrendingUp,
  Trash2,
} from "lucide-react";
import {
  computeBusinessAnalytics,
  type AnalyticsInventoryRow,
  type AnalyticsOrderRow,
  type AnalyticsScanRow,
  type InventoryValuationMode,
} from "@/lib/analytics/reports";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import {
  pickInventoryDisplayCurrency,
  summarizeInventory,
} from "@/lib/inventory/selectors";
import { formatCurrencyValue } from "@/lib/pricing/currency";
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
import { cn } from "@/lib/utils";

type RangeKey = "30" | "90" | "180" | "365" | "all" | "custom";
type AnalyticsTab = "overview" | "sales" | "inventory" | "marketplaces" | "scanning";

const RANGE_ITEMS: Record<RangeKey, string> = {
  "30": "Last 30 days",
  "90": "Last 90 days",
  "180": "Last 6 months",
  "365": "Last 12 months",
  all: "All time",
  custom: "Custom range",
};

const TABS: Array<{ id: AnalyticsTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "sales", label: "Sales & Profit" },
  { id: "inventory", label: "Inventory" },
  { id: "marketplaces", label: "Marketplaces" },
  { id: "scanning", label: "Scanning" },
];

export interface AnalyticsMarketplaceRow {
  id: string;
  provider: string;
  accountLabel: string;
  status: string;
  activeListings: number;
  lastSyncedAt: string | null;
}

export interface AnalyticsWorkspaceProps {
  inventory: AnalyticsInventoryRow[];
  orders: AnalyticsOrderRow[];
  scans: AnalyticsScanRow[];
  activeListings: number;
  marketplaces?: AnalyticsMarketplaceRow[];
  baseCurrency: string;
  businessName: string;
}

interface SavedAnalyticsFilter {
  id: string;
  name: string;
  range: RangeKey;
  customFrom: string;
  customTo: string;
  currency: string;
  marketplace: string;
  game: string;
  setFilter: string;
  rarityFilter: string;
  conditionFilter: string;
  valuationMode: InventoryValuationMode;
}

const SAVED_FILTERS_KEY = "deckledger.analytics.savedFilters.v1";

function filterLabel(value: string): string {
  return value
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function currencyLabel(code: string): string {
  return code.toUpperCase();
}

function formatKpiMoney(value: number | null, currency: string): string {
  if (value === null) return "—";
  return formatCurrencyValue(value, currency);
}

function gameLabel(slug: string): string {
  return SUPPORTED_GAMES.find((g) => g.slug === slug)?.name ?? slug.toUpperCase();
}

function DeltaBadge({ percent }: { percent: number | null }) {
  if (percent === null || !Number.isFinite(percent)) return null;
  const up = percent >= 0;
  return (
    <span
      title="Change versus the previous period of the same length"
      className={cn(
        "inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums",
        up
          ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
          : "bg-destructive/10 text-destructive"
      )}
    >
      {up ? "▲" : "▼"} {Math.abs(percent).toFixed(1)}%
    </span>
  );
}

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function csvEscape(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function downloadCsv(filename: string, rows: Array<Array<unknown>>) {
  const content = rows.map((row) => row.map(csvEscape).join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF" + content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function formatSyncTime(iso: string | null): string {
  if (!iso) return "Never synced";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Never synced";
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  });
}

export function AnalyticsWorkspace({
  inventory,
  orders,
  scans,
  activeListings,
  marketplaces = [],
  baseCurrency,
  businessName,
}: AnalyticsWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<AnalyticsTab>("overview");
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [range, setRange] = useState<RangeKey>("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const defaultCurrency = useMemo(
    () => pickInventoryDisplayCurrency(baseCurrency, inventory, orders),
    [baseCurrency, inventory, orders]
  );
  const [currency, setCurrency] = useState(() => defaultCurrency.toUpperCase());
  const [marketplace, setMarketplace] = useState("all");
  const [game, setGame] = useState("all");
  const [setFilter, setSetFilter] = useState("all");
  const [rarityFilter, setRarityFilter] = useState("all");
  const [conditionFilter, setConditionFilter] = useState("all");
  const [valuationMode, setValuationMode] =
    useState<InventoryValuationMode>("market");
  const [trendChartType, setTrendChartType] = useState<TrendChartType>("area");
  const [trendMetric, setTrendMetric] = useState<"revenue" | "orders">("revenue");
  const [savedFilters, setSavedFilters] = useState<SavedAnalyticsFilter[]>([]);
  const [saveName, setSaveName] = useState("");
  const [savedViewsOpen, setSavedViewsOpen] = useState(false);
  const [hiddenCurrencyOpen, setHiddenCurrencyOpen] = useState(false);
  const [topCardsMode, setTopCardsMode] = useState<"valued" | "moving">("valued");
  const savedViewsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!savedViewsOpen) return;
    function handlePointerDown(event: MouseEvent) {
      if (savedViewsRef.current && !savedViewsRef.current.contains(event.target as Node)) {
        setSavedViewsOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setSavedViewsOpen(false);
    }
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [savedViewsOpen]);

  // Read browser storage after mount so server and client render the same HTML.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const raw = window.localStorage.getItem(SAVED_FILTERS_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as SavedAnalyticsFilter[];
        if (Array.isArray(parsed)) setSavedFilters(parsed.slice(0, 20));
      } catch {
        // Ignore malformed or unavailable storage.
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  function persistSavedFilters(next: SavedAnalyticsFilter[]) {
    setSavedFilters(next);
    try {
      window.localStorage.setItem(SAVED_FILTERS_KEY, JSON.stringify(next));
    } catch {
      // Storage may be unavailable; filters still apply for this session.
    }
  }

  const currencies = useMemo(() => {
    const set = new Set<string>([baseCurrency.toUpperCase()]);
    for (const row of inventory) set.add((row.currency || baseCurrency).toUpperCase());
    for (const row of orders) set.add((row.currency || baseCurrency).toUpperCase());
    return Array.from(set).sort();
  }, [inventory, orders, baseCurrency]);

  const marketplacesInData = useMemo(() => {
    const set = new Set<string>();
    for (const row of orders) set.add(row.marketplace.toUpperCase());
    for (const row of marketplaces) set.add(row.provider.toUpperCase());
    return Array.from(set).sort();
  }, [orders, marketplaces]);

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
    const selectedCurrency = currency.toUpperCase();
    const inv = inventory.filter((row) => {
      const rowCurrency = (row.currency || baseCurrency).trim().toUpperCase();
      if (rowCurrency !== selectedCurrency) return false;
      if (game !== "all" && row.game_slug !== game) return false;
      if (setFilter !== "all" && (row.set_name ?? "") !== setFilter) return false;
      if (rarityFilter !== "all" && (row.rarity ?? "") !== rarityFilter) return false;
      if (conditionFilter !== "all" && (row.condition ?? "") !== conditionFilter) return false;
      return true;
    });
    const ords = orders.filter((row) => {
      const rowCurrency = (row.currency || baseCurrency).trim().toUpperCase();
      if (rowCurrency !== selectedCurrency) return false;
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

  const inventorySummary = useMemo(
    () => summarizeInventory(filteredInventory, currency),
    [filteredInventory, currency]
  );
  // Units in Stock uses available units so it matches the totals in the
  // Inventory by Game and Inventory by Location charts. On-hand and reserved
  // units are shown in the card subtext.
  const totalUnits = inventorySummary.availableCards;
  const onHandUnits = inventorySummary.totalCards;
  const reservedUnits = Math.max(0, onHandUnits - totalUnits);
  const listedRatePercent =
    totalUnits > 0 ? Math.round((activeListings / totalUnits) * 100) : null;
  const hiddenCurrencyUnits = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of inventory) {
      const rowCurrency = (row.currency || baseCurrency).trim().toUpperCase();
      if (rowCurrency === currency.toUpperCase()) continue;
      if (game !== "all" && row.game_slug !== game) continue;
      const units = Math.max(0, Math.floor(Number(row.quantity ?? 0)));
      if (units > 0) map.set(rowCurrency, (map.get(rowCurrency) ?? 0) + units);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [inventory, baseCurrency, currency, game]);
  const otherCurrencyUnits = hiddenCurrencyUnits.reduce(
    (sum, [, units]) => sum + units,
    0
  );

  const currencyItems = useMemo(
    () => Object.fromEntries(currencies.map((c) => [c, currencyLabel(c)])),
    [currencies]
  );
  const marketplaceItems = useMemo(
    () => ({
      all: "All marketplaces",
      ...Object.fromEntries(marketplacesInData.map((m) => [m, m])),
    }),
    [marketplacesInData]
  );
  const gameItems = useMemo(
    () => ({
      all: "All games",
      ...Object.fromEntries(games.map((g) => [g, gameLabel(g)])),
    }),
    [games]
  );
  const setItems = useMemo(
    () => ({ all: "All sets", ...Object.fromEntries(sets.map((s) => [s, s])) }),
    [sets]
  );
  const rarityItems = useMemo(
    () => ({ all: "All rarities", ...Object.fromEntries(rarities.map((r) => [r, r])) }),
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
    currency !== defaultCurrency ||
    marketplace !== "all" ||
    game !== "all" ||
    setFilter !== "all" ||
    rarityFilter !== "all" ||
    conditionFilter !== "all";

  function resetFilters() {
    setRange("all");
    setCustomFrom("");
    setCustomTo("");
    setCurrency(defaultCurrency);
    setMarketplace("all");
    setGame("all");
    setSetFilter("all");
    setRarityFilter("all");
    setConditionFilter("all");
  }

  function saveCurrentFilter() {
    const name = saveName.trim();
    if (!name) return;
    const entry: SavedAnalyticsFilter = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      range,
      customFrom,
      customTo,
      currency,
      marketplace,
      game,
      setFilter,
      rarityFilter,
      conditionFilter,
      valuationMode,
    };
    persistSavedFilters([entry, ...savedFilters].slice(0, 12));
    setSaveName("");
  }

  function applySavedFilter(entry: SavedAnalyticsFilter) {
    setRange(entry.range);
    setCustomFrom(entry.customFrom || "");
    setCustomTo(entry.customTo || "");
    setCurrency((entry.currency || baseCurrency).toUpperCase());
    setMarketplace(entry.marketplace || "all");
    setGame(entry.game || "all");
    setSetFilter(entry.setFilter || "all");
    setRarityFilter(entry.rarityFilter || "all");
    setConditionFilter(entry.conditionFilter || "all");
    setValuationMode(entry.valuationMode === "cost_basis" ? "cost_basis" : "market");
  }

  const hasSales = report.salesTotals.completedOrders > 0;
  const hasInventory = filteredInventory.length > 0;

  // Previous-period comparison for the same currency, marketplace, and length.
  // Hidden for All time because there is no earlier period to compare.
  const previousTotals = useMemo(() => {
    if (range === "all" || !bounds.start || !bounds.end) return null;
    const span = bounds.end.getTime() - bounds.start.getTime();
    if (span <= 0) return null;
    const prevStart = bounds.start.getTime() - span;
    const selectedCurrency = currency.toUpperCase();
    const prevOrders = orders.filter((row) => {
      const rowCurrency = (row.currency || baseCurrency).trim().toUpperCase();
      if (rowCurrency !== selectedCurrency) return false;
      if (marketplace !== "all" && row.marketplace.toUpperCase() !== marketplace) {
        return false;
      }
      const ts = new Date(row.order_date).getTime();
      if (!Number.isFinite(ts)) return false;
      return ts >= prevStart && ts < bounds.start!.getTime();
    });
    const prev = computeBusinessAnalytics({
      inventory: [],
      orders: prevOrders,
      scans: [],
    });
    return {
      revenue: prev.salesTotals.totalRevenue,
      profit: prev.profitSummary.grossProfit,
    };
  }, [range, bounds, orders, currency, marketplace, baseCurrency]);

  const revenueDeltaPercent =
    previousTotals && previousTotals.revenue > 0 && hasSales
      ? ((report.salesTotals.totalRevenue - previousTotals.revenue) /
          previousTotals.revenue) *
        100
      : null;
  const profitDeltaPercent =
    previousTotals &&
    previousTotals.profit !== null &&
    previousTotals.profit > 0 &&
    report.profitSummary.grossProfit !== null
      ? ((report.profitSummary.grossProfit - previousTotals.profit) /
          previousTotals.profit) *
        100
      : null;
  const grossMarginPercent =
    hasSales && report.profitSummary.grossProfit !== null
      ? (report.profitSummary.grossProfit / report.salesTotals.totalRevenue) * 100
      : null;

  const topValuedCards = useMemo(() => {
    return filteredInventory
      .map((row) => {
        const available = Math.max(
          0,
          Math.floor(Number(row.quantity ?? 0)) -
            Math.floor(Number(row.reserved_quantity ?? 0))
        );
        const unitValue = row.estimated_market_value;
        return {
          row,
          available,
          unitValue,
          totalValue: unitValue !== null ? unitValue * available : 0,
        };
      })
      .filter((entry) => entry.available > 0 && entry.unitValue !== null)
      .sort((a, b) => b.totalValue - a.totalValue || b.available - a.available)
      .slice(0, 5);
  }, [filteredInventory]);

  const topMovingCards = useMemo(() => {
    const completed = new Set(["shipped", "completed"]);
    const map = new Map<
      string,
      {
        key: string;
        name: string;
        game: string;
        condition: string;
        units: number;
        revenue: number;
        inventoryItemId: string | null;
      }
    >();
    for (const order of filteredOrders) {
      if (!completed.has(String(order.order_status ?? "").trim().toLowerCase())) {
        continue;
      }
      for (const item of order.items ?? []) {
        const name = item.card_name?.trim();
        if (!name) continue;
        const key = item.inventory_item_id || name.toLowerCase();
        const prev = map.get(key) ?? {
          key,
          name,
          game: item.game_slug ?? "",
          condition: item.condition ?? "",
          units: 0,
          revenue: 0,
          inventoryItemId: item.inventory_item_id ?? null,
        };
        const units = Number(item.quantity ?? 0);
        prev.units += units;
        prev.revenue += units * Number(item.unit_price ?? 0);
        map.set(key, prev);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.revenue - a.revenue || b.units - a.units)
      .slice(0, 5);
  }, [filteredOrders]);

  const recentOrders = useMemo(
    () =>
      [...filteredOrders]
        .sort(
          (a, b) =>
            new Date(b.order_date).getTime() -
            new Date(a.order_date).getTime()
        )
        .slice(0, 5),
    [filteredOrders]
  );
  const rangeLabel =
    range === "all"
      ? "All time"
      : range === "custom"
        ? `${customFrom || "Start"} → ${customTo || "Today"}`
        : RANGE_ITEMS[range];

  function handleExportCsv() {
    const stamp = new Date().toISOString().slice(0, 10);
    if (activeTab === "inventory") {
      const rows: Array<Array<unknown>> = [
        [
          "Game",
          "Set",
          "Rarity",
          "Condition",
          "Finish",
          "On-hand",
          "Reserved",
          "Available",
          "Unit Cost",
          "Unit Market Value",
          "Location",
          "Currency",
          "Created At",
        ],
        ...filteredInventory.map((row) => {
          const onHand = Number(row.quantity ?? 0);
          const reserved = Number(row.reserved_quantity ?? 0);
          return [
            row.game_slug,
            row.set_name ?? "",
            row.rarity ?? "",
            row.condition ?? "",
            row.finish ?? "",
            onHand,
            reserved,
            Math.max(0, onHand - reserved),
            row.acquisition_cost ?? "",
            row.estimated_market_value ?? "",
            row.location_path ?? "",
            (row.currency || baseCurrency).toUpperCase(),
            row.created_at ?? "",
          ];
        }),
      ];
      downloadCsv(`deckledger-inventory-analytics-${stamp}.csv`, rows);
      return;
    }
    if (activeTab === "scanning") {
      const rows: Array<Array<unknown>> = [
        [
          "Status",
          "Scans",
          "Share %",
          "Match Rate %",
          "Total Scans",
          "Verified",
          "Needs Review",
          "Failed",
        ],
        ...report.scanningByStatus.map((row) => [
          row.status,
          row.count,
          report.scanningSummary.totalScanned > 0
            ? Number(((row.count / report.scanningSummary.totalScanned) * 100).toFixed(1))
            : 0,
          report.scanningSummary.measuredMatchRatePercent ?? "",
          report.scanningSummary.totalScanned,
          report.scanningSummary.matchedOrInventoried,
          report.scanningSummary.needsReview,
          report.scanningSummary.failed,
        ]),
      ];
      downloadCsv(`deckledger-scanning-analytics-${stamp}.csv`, rows);
      return;
    }
    if (activeTab === "marketplaces") {
      const rows: Array<Array<unknown>> = [
        [
          "Marketplace",
          "Orders",
          "Revenue",
          "AOV",
          "Estimated Fees",
          "Estimated Profit",
          "Orders With Cost Data",
          "Currency",
        ],
        ...report.salesByMarketplace.map((row) => [
          row.marketplace,
          row.orderCount,
          row.revenue,
          row.averageOrderValue,
          row.estimatedFees ?? "",
          row.estimatedProfit ?? "",
          row.costedOrders,
          currency,
        ]),
      ];
      downloadCsv(`deckledger-marketplace-analytics-${stamp}.csv`, rows);
      return;
    }
    if (activeTab === "sales") {
      const rows: Array<Array<unknown>> = [
        [
          "Marketplace",
          "Orders",
          "Revenue",
          "AOV",
          "Estimated Fees",
          "Estimated Profit",
          "Orders With Cost Data",
          "Currency",
        ],
        ...report.salesByMarketplace.map((row) => [
          row.marketplace,
          row.orderCount,
          row.revenue,
          row.averageOrderValue,
          row.estimatedFees ?? "",
          row.estimatedProfit ?? "",
          row.costedOrders,
          currency,
        ]),
      ];
      downloadCsv(`deckledger-sales-profit-${stamp}.csv`, rows);
      return;
    }
    const rows: Array<Array<unknown>> = [
      ["Metric", "Value", "Currency"],
      ["Inventory Value", inventorySummary.marketValue ?? "", currency],
      ["Cost Basis", inventorySummary.costBasis ?? "", currency],
      ["Units in Stock (available)", totalUnits, ""],
      ["Units On Hand", onHandUnits, ""],
      ["Units Hidden In Other Currencies", otherCurrencyUnits, ""],
      ["Active Listings", activeListings, ""],
      ["Orders", report.salesTotals.completedOrders, ""],
      ["Revenue", report.salesTotals.totalRevenue, currency],
      ["Estimated Fees", report.profitSummary.totalEstimatedFees ?? "", currency],
      ["Gross Profit", report.profitSummary.grossProfit ?? "", currency],
      ["Match Rate %", report.scanningSummary.measuredMatchRatePercent ?? "", ""],
    ];
    downloadCsv(`deckledger-analytics-overview-${stamp}.csv`, rows);
  }

  const salesTable = (
    <Card className="shadow-xs">
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
        <div>
          <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
            <Store className="h-3.5 w-3.5 text-primary" />
            Sales by Marketplace
          </CardTitle>
          <CardDescription className="text-xs">
            Completed orders only; canceled orders are excluded. Fees are estimates from verified
            schedules and profit requires cost data on every order item.
          </CardDescription>
        </div>
        <Button size="xs" variant="outline" nativeButton={false} render={<Link href="/marketplaces" />}>
          Channels
        </Button>
      </CardHeader>
      <CardContent className="pt-1">
        {report.salesByMarketplace.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-xs">
              <thead className="border-y bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-2.5 py-1.5 text-left font-medium">Marketplace</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">Orders</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">Revenue</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">AOV</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">Est. Fees</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">Est. Profit</th>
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
                    <td className="px-2.5 py-2 text-right tabular-nums">
                      {row.estimatedFees !== null
                        ? formatChartMoney(row.estimatedFees, currency)
                        : "—"}
                    </td>
                    <td className="px-2.5 py-2 text-right tabular-nums">
                      {row.estimatedProfit !== null
                        ? formatChartMoney(row.estimatedProfit, currency)
                        : "—"}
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
  );

  const revenueTrendCard = (
    <Card className="shadow-xs">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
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
            <div
              className="inline-flex items-center rounded-xl border bg-muted/40 p-0.5 text-[11px]"
              role="group"
              aria-label="Trend series"
            >
              {(["revenue", "orders"] as const).map((metric) => (
                <button
                  key={metric}
                  type="button"
                  onClick={() => setTrendMetric(metric)}
                  aria-pressed={trendMetric === metric}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg px-2 py-1 font-medium capitalize transition-all duration-200 ease-out",
                    trendMetric === metric
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <span
                    className={cn(
                      "h-2 w-2 rounded-full transition-opacity duration-200",
                      metric === "revenue" ? "bg-blue-500" : "bg-emerald-500",
                      trendMetric === metric ? "opacity-100" : "opacity-50"
                    )}
                  />
                  {metric}
                </button>
              ))}
            </div>
            <div className="inline-flex items-center rounded-xl border bg-muted/40 p-0.5">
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
                  aria-pressed={trendChartType === type}
                  className={cn(
                    "rounded-lg p-1.5 transition-all duration-200 ease-out",
                    trendChartType === type
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              ))}
            </div>
          </div>
        )}
      </CardHeader>
      <CardContent className="pt-1">
        {report.revenueTrend.length > 0 ? (
          <div className="animate-soft-panel-in min-w-0">
            <RevenueTrendChart
              data={report.revenueTrend}
              currency={currency}
              chartType={trendChartType}
              metric={trendMetric}
            />
          </div>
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
  );

  const scanningCard = (
    <Card className="shadow-xs">
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
        <div>
          <CardTitle className="text-sm font-semibold">Recognition Performance</CardTitle>
          <CardDescription className="text-xs">
            Scan outcomes in {rangeLabel.toLowerCase()}. Match Rate = scans marked Matched or Added
            to Inventory ÷ all scans. Items awaiting review count as unmatched.
          </CardDescription>
        </div>
        <Button size="xs" variant="outline" nativeButton={false} render={<Link href="/scanning" />}>
          <ScanLine className="mr-1 h-3 w-3" />
          Scan
        </Button>
      </CardHeader>
      <CardContent className="pt-1">
        {report.scanningSummary.totalScanned > 0 ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <MiniStat label="Total Scans" value={report.scanningSummary.totalScanned} />
              <MiniStat label="Verified" value={report.scanningSummary.matchedOrInventoried} tone="success" />
              <MiniStat label="Needs Review" value={report.scanningSummary.needsReview} tone="warning" />
              <MiniStat
                label="Failed"
                value={report.scanningSummary.failed}
                tone={report.scanningSummary.failed > 0 ? "danger" : "default"}
              />
            </div>
            <div className="space-y-2">
              {report.scanningByStatus.slice(0, 8).map((row) => {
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
            <p className="rounded-md border border-dashed bg-muted/15 px-2.5 py-2 text-[11px] text-muted-foreground">
              Accuracy insight: {report.scanningSummary.needsReview} scan
              {report.scanningSummary.needsReview === 1 ? "" : "s"} still need review and{" "}
              {report.scanningSummary.failed} failed. Resolve review items in Scanning to raise match
              rate; failed scans are kept in the denominator.
            </p>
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
  );

  return (
    <div className="space-y-3.5">
      {/* Tab navigation */}
      <div
        role="tablist"
        aria-label="Analytics sections"
        className="grid grid-cols-3 gap-1 rounded-lg border bg-muted/30 p-1 sm:flex"
      >
        {TABS.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              "w-full shrink-0 rounded-md px-3 py-1.5 text-center text-xs font-medium transition-colors sm:w-auto",
              activeTab === tab.id
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Compact filter bar */}
      <Card className="shadow-xs">
        <CardContent className="space-y-2.5 p-3">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[130px] space-y-1">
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
            <div className="min-w-[86px] space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground" htmlFor="analytics-currency">
                Currency
                {currency !== baseCurrency.toUpperCase() && (
                  <span className="ml-1 font-normal">
                    · workspace {baseCurrency.toUpperCase()}
                  </span>
                )}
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
            <div className="min-w-[130px] space-y-1">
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
                  {marketplacesInData.map((m) => (
                    <SelectItem key={m} value={m}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-[115px] space-y-1">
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
            <div className="flex flex-1 flex-wrap items-center justify-end gap-1.5">
              <div className="relative" ref={savedViewsRef}>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  aria-haspopup="menu"
                  aria-expanded={savedViewsOpen}
                  onClick={() => setSavedViewsOpen((v) => !v)}
                >
                  <Bookmark className="mr-1.5 h-3.5 w-3.5" />
                  Saved Views
                  <ChevronDown className="ml-1 h-3 w-3" />
                </Button>
                {savedViewsOpen && (
                  <div
                    role="menu"
                    aria-label="Saved Views"
                    className="absolute right-0 top-full z-50 mt-1 w-64 rounded-lg bg-popover p-2 text-popover-foreground shadow-md ring-1 ring-foreground/10"
                  >
                    <p className="px-1 pb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                      Saved Views
                    </p>
                    {savedFilters.length > 0 ? (
                      <div className="max-h-48 space-y-0.5 overflow-y-auto">
                        {savedFilters.map((entry) => (
                          <div
                            key={entry.id}
                            className="flex items-center justify-between gap-1 rounded-md px-1.5 py-1 hover:bg-accent/50"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                applySavedFilter(entry);
                                setSavedViewsOpen(false);
                              }}
                              className="min-w-0 flex-1 truncate text-left text-xs font-medium hover:text-primary"
                              title="Apply saved filter"
                            >
                              {entry.name}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                persistSavedFilters(
                                  savedFilters.filter((f) => f.id !== entry.id)
                                )
                              }
                              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive"
                              aria-label={`Delete saved filter ${entry.name}`}
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="px-1.5 pb-1 text-[11px] text-muted-foreground">
                        No saved views yet.
                      </p>
                    )}
                    <div className="mt-1.5 flex items-center gap-1 border-t pt-1.5">
                      <input
                        value={saveName}
                        onChange={(e) => setSaveName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            saveCurrentFilter();
                            setSavedViewsOpen(false);
                          }
                        }}
                        placeholder="Name this filter view…"
                        aria-label="Saved filter name"
                        className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-[11px] shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          saveCurrentFilter();
                          setSavedViewsOpen(false);
                        }}
                        disabled={!saveName.trim()}
                      >
                        <Save className="mr-1 h-3 w-3" />
                        Save
                      </Button>
                    </div>
                  </div>
                )}
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={() => setShowMoreFilters((v) => !v)}
              >
                <Filter className="mr-1.5 h-3.5 w-3.5" />
                {showMoreFilters ? "Hide filters" : "More filters"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={handleExportCsv}
              >
                <Download className="mr-1.5 h-3.5 w-3.5" />
                Export CSV
              </Button>
              {filtersActive && (
                <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" onClick={resetFilters}>
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                  Reset
                </Button>
              )}
            </div>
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

          {showMoreFilters && (
            <div className="grid gap-2.5 border-t pt-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground" htmlFor="analytics-set">
                  Set
                </label>
                <Select items={setItems} value={setFilter} onValueChange={(v) => { if (v) setSetFilter(v); }}>
                  <SelectTrigger id="analytics-set" size="sm" className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All sets</SelectItem>
                    {sets.map((s) => (
                      <SelectItem key={s} value={s}>{s}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground" htmlFor="analytics-rarity">
                  Rarity
                </label>
                <Select items={rarityItems} value={rarityFilter} onValueChange={(v) => { if (v) setRarityFilter(v); }}>
                  <SelectTrigger id="analytics-rarity" size="sm" className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All rarities</SelectItem>
                    {rarities.map((r) => (
                      <SelectItem key={r} value={r}>{r}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground" htmlFor="analytics-condition">
                  Condition
                </label>
                <Select items={conditionItems} value={conditionFilter} onValueChange={(v) => { if (v) setConditionFilter(v); }}>
                  <SelectTrigger id="analytics-condition" size="sm" className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All conditions</SelectItem>
                    {conditions.map((c) => (
                      <SelectItem key={c} value={c}>{filterLabel(c)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground" htmlFor="analytics-valuation">
                  Inventory Valuation
                </label>
                <Select
                  items={{ cost_basis: "Cost Basis (Paid)", market: "Est. Market Value" }}
                  value={valuationMode}
                  onValueChange={(v) => { if (v === "cost_basis" || v === "market") setValuationMode(v); }}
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
          )}

        </CardContent>
      </Card>

      {/* OVERVIEW */}
      {activeTab === "overview" && (
        <div className="space-y-3.5">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
            <MetricCard
              compact
              label="Est. Market Value"
              value={formatKpiMoney(inventorySummary.marketValue, currency)}
              subtext={
                inventorySummary.missingMarketUnits > 0 ? (
                  <>
                    Available units ·{" "}
                    <Link
                      href="/inventory?missing=market"
                      className="font-medium text-primary hover:underline"
                      title="Open Inventory filtered to cards with no market value"
                    >
                      {inventorySummary.missingMarketUnits.toLocaleString()} unpriced
                    </Link>
                  </>
                ) : (
                  `${inventorySummary.uniqueItems} item${inventorySummary.uniqueItems === 1 ? "" : "s"}`
                )
              }
              icon={<CircleDollarSign className="h-3.5 w-3.5" />}
              tone="accent"
            />
            <MetricCard
              compact
              label="Revenue"
              value={
                hasSales
                  ? formatKpiMoney(report.salesTotals.totalRevenue, currency)
                  : "—"
              }
              badge={<DeltaBadge percent={revenueDeltaPercent} />}
              subtext={
                report.salesTotals.averageOrderValue !== null
                  ? `${report.salesTotals.completedOrders} orders · AOV ${formatKpiMoney(report.salesTotals.averageOrderValue, currency)}`
                  : "No completed orders in range"
              }
              icon={<TrendingUp className="h-3.5 w-3.5" />}
              tone="accent"
            />
            <MetricCard
              compact
              label="Net Profit"
              value={
                report.profitSummary.grossProfit !== null
                  ? formatKpiMoney(report.profitSummary.grossProfit, currency)
                  : "—"
              }
              badge={
                <>
                  {grossMarginPercent !== null && (
                    <span className="inline-flex items-center rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
                      {grossMarginPercent.toFixed(1)}% margin
                    </span>
                  )}
                  <DeltaBadge percent={profitDeltaPercent} />
                </>
              }
              subtext={
                report.profitSummary.completedOrders > 0
                  ? `${report.profitSummary.ordersWithCostData} of ${report.profitSummary.completedOrders} orders costed`
                  : "No completed orders in range"
              }
              icon={<Percent className="h-3.5 w-3.5" />}
              tone={report.profitSummary.grossProfit !== null ? "success" : "default"}
              title="Net profit = revenue − estimated fees − acquisition cost"
            />
            <div className="relative">
              <MetricCard
                compact
                label="Units in Stock"
                value={totalUnits.toLocaleString()}
                subtext={
                  hiddenCurrencyUnits.length > 0 ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setHiddenCurrencyOpen((v) => !v)}
                        aria-expanded={hiddenCurrencyOpen}
                        className="text-left font-medium text-primary hover:underline"
                        title="Show which units are excluded by the currency filter"
                      >
                        {otherCurrencyUnits.toLocaleString()} unit
                        {otherCurrencyUnits === 1 ? "" : "s"} hidden in another
                        currency
                      </button>
                      {reservedUnits > 0 && ` · ${reservedUnits.toLocaleString()} reserved`}
                    </>
                  ) : reservedUnits > 0 ? (
                    `${reservedUnits.toLocaleString()} reserved · ${onHandUnits.toLocaleString()} on hand`
                  ) : (
                    "Available units by game and location"
                  )
                }
                icon={<Boxes className="h-3.5 w-3.5" />}
              />
              {hiddenCurrencyOpen && hiddenCurrencyUnits.length > 0 && (
                <div
                  role="dialog"
                  aria-label="Units hidden by currency filter"
                  className="absolute left-2 right-2 top-[calc(100%+4px)] z-30 rounded-lg border bg-popover p-2.5 text-[11px] text-popover-foreground shadow-md"
                >
                  <p className="font-semibold">Hidden by the currency filter</p>
                  <p className="mt-0.5 text-muted-foreground">
                    Analytics shows one currency at a time and never converts
                    values. Change Currency to include these units.
                  </p>
                  <ul className="mt-1.5 space-y-0.5">
                    {hiddenCurrencyUnits.map(([code, units]) => (
                      <li key={code} className="flex justify-between gap-2">
                        <span className="font-medium">{code}</span>
                        <span className="tabular-nums">
                          {units.toLocaleString()} unit{units === 1 ? "" : "s"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <MetricCard
              compact
              label="Active Listings"
              value={activeListings.toLocaleString()}
              subtext={
                <div className="space-y-0.5">
                  <p>
                    {listedRatePercent !== null
                      ? `${listedRatePercent}% of stock listed`
                      : "No available stock"}
                  </p>
                  <Link
                    href="/marketplaces"
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    {marketplaces.length} connected account
                    {marketplaces.length === 1 ? "" : "s"}
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              }
              icon={<Tag className="h-3.5 w-3.5" />}
            />
          </div>
          {revenueTrendCard}
          <div className="grid gap-3.5 md:grid-cols-2">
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
              description="Share of estimated value and available units by TCG. Click a slice to filter."
              currency={currency}
              data={report.inventoryByGame.map((b) => {
                const slug = b.key.toLowerCase();
                return { key: slug, label: gameLabel(slug), value: b.value, units: b.units };
              })}
              activeFilterKey={game !== "all" ? game : null}
              onSelectDatum={(d) => setGame((prev) => (prev === d.key ? "all" : d.key))}
              filterHint="Click any game slice to filter the analysis."
              emptyState={<InventoryEmpty hasFilters={filtersActive} onReset={resetFilters} />}
            />
            <InteractiveChartCard
              storageKey="inventory-by-location"
              defaultConfig={{
                title: "Inventory by Location",
                chartType: "bar",
                metric: "value",
                sort: "desc",
                maxItems: 8,
                palette: "ocean",
              }}
              icon={<MapPin className="h-3.5 w-3.5 shrink-0 text-primary" />}
              description="Storage value and available units per location."
              currency={currency}
              data={report.inventoryByLocation.map((b) => ({
                key: b.key,
                label: b.key,
                value: b.value,
                units: b.units,
              }))}
              filterHint="Click a location bar to inspect share and average value."
              emptyState={<InventoryEmpty hasFilters={filtersActive} onReset={resetFilters} />}
            />
          </div>

          {/* Actionable insights: top cards and recent orders */}
          <div className="grid gap-3.5 md:grid-cols-2">
            <Card className="shadow-xs">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
                <div>
                  <CardTitle className="text-sm font-semibold">
                    {topCardsMode === "valued"
                      ? "Top Valued Cards"
                      : "Top Moving Cards"}
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {topCardsMode === "valued"
                      ? "Highest stock value in this view. Click a card to open it in Inventory."
                      : "Best selling cards by revenue in this view. Click a card to open it in Inventory."}
                  </CardDescription>
                </div>
                <div className="inline-flex items-center rounded-md border bg-muted/40 p-0.5 text-[11px]">
                  {(
                    [
                      { id: "valued", label: "By value" },
                      { id: "moving", label: "By sales" },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => setTopCardsMode(option.id)}
                      className={cn(
                        "rounded px-2 py-0.5 font-medium transition-colors",
                        topCardsMode === option.id
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </CardHeader>
              <CardContent className="pt-1">
                {topCardsMode === "valued" ? (
                  topValuedCards.length > 0 ? (
                    <div className="divide-y">
                      {topValuedCards.map(({ row, available, unitValue, totalValue }) => {
                        const name =
                          row.card_name || row.set_name || row.sku || "Unnamed card";
                        const meta = [
                          row.game_slug ? gameLabel(row.game_slug) : null,
                          row.condition ? filterLabel(row.condition) : null,
                          row.location_path || "Unassigned",
                        ]
                          .filter(Boolean)
                          .join(" · ");
                        const href = `/inventory?q=${encodeURIComponent(
                          row.sku || row.card_name || ""
                        )}`;
                        return (
                          <Link
                            key={row.id ?? `${name}-${row.set_name ?? ""}`}
                            href={href}
                            className="flex items-center justify-between gap-3 py-2 first:pt-0.5 last:pb-0.5 hover:text-primary"
                          >
                            <span className="min-w-0">
                              <span className="block truncate text-xs font-medium">
                                {name}
                              </span>
                              <span className="block truncate text-[10px] text-muted-foreground">
                                {meta}
                              </span>
                            </span>
                            <span className="shrink-0 text-right">
                              <span className="block text-xs font-semibold tabular-nums">
                                {formatChartMoney(totalValue, currency)}
                              </span>
                              <span className="block text-[10px] tabular-nums text-muted-foreground">
                                {available.toLocaleString()}u ·{" "}
                                {formatChartMoney(unitValue ?? 0, currency)}/u
                              </span>
                            </span>
                          </Link>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="py-6 text-center text-xs text-muted-foreground">
                      No priced stock in this view.
                    </p>
                  )
                ) : topMovingCards.length > 0 ? (
                  <div className="divide-y">
                    {topMovingCards.map((card) => {
                      const meta = [
                        card.game ? gameLabel(card.game) : null,
                        card.condition ? filterLabel(card.condition) : null,
                        `${card.units.toLocaleString()} sold`,
                      ]
                        .filter(Boolean)
                        .join(" · ");
                      return (
                        <Link
                          key={card.key}
                          href={`/inventory?q=${encodeURIComponent(card.name)}`}
                          className="flex items-center justify-between gap-3 py-2 first:pt-0.5 last:pb-0.5 hover:text-primary"
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-xs font-medium">
                              {card.name}
                            </span>
                            <span className="block truncate text-[10px] text-muted-foreground">
                              {meta}
                            </span>
                          </span>
                          <span className="shrink-0 text-xs font-semibold tabular-nums">
                            {formatChartMoney(card.revenue, currency)}
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                ) : (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    No completed card sales in this view.
                  </p>
                )}
              </CardContent>
            </Card>

            <Card className="shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                <div>
                  <CardTitle className="text-sm font-semibold">Recent Orders</CardTitle>
                  <CardDescription className="text-xs">
                    Latest 5 orders in this view.
                  </CardDescription>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  nativeButton={false}
                  render={<Link href="/orders" />}
                >
                  View all
                  <ArrowRight className="ml-1 h-3 w-3" />
                </Button>
              </CardHeader>
              <CardContent className="pt-1">
                {recentOrders.length > 0 ? (
                  <div className="divide-y">
                    {recentOrders.map((order, index) => (
                      <div
                        key={order.id ?? `${order.marketplace}-${order.order_date}-${index}`}
                        className="flex items-center justify-between gap-2 py-2 first:pt-0.5 last:pb-0.5"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">
                            {order.marketplace}
                          </span>
                          <span className="truncate text-[11px] text-muted-foreground">
                            {formatShortDate(order.order_date)}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <StatusBadge status={order.order_status} />
                          <span className="w-24 text-right text-xs font-semibold tabular-nums">
                            {formatChartMoney(order.total_value, currency)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    No orders in this view.
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* SALES & PROFIT */}
      {activeTab === "sales" && (
        <div className="space-y-3.5">
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
            <MetricCard
              compact
              label="Revenue"
              value={
                hasSales
                  ? formatKpiMoney(report.salesTotals.totalRevenue, currency)
                  : "—"
              }
              subtext={`${report.salesTotals.completedOrders} completed order${report.salesTotals.completedOrders === 1 ? "" : "s"}`}
              icon={<TrendingUp className="h-3.5 w-3.5" />}
              tone={hasSales ? "success" : "default"}
            />
            <MetricCard
              compact
              label="Average Order Value"
              value={formatKpiMoney(report.salesTotals.averageOrderValue, currency)}
              subtext="Completed and shipped orders only"
              icon={<ShoppingCart className="h-3.5 w-3.5" />}
            />
            <MetricCard
              compact
              label="Estimated Fees"
              value={formatKpiMoney(report.profitSummary.totalEstimatedFees, currency)}
              subtext={
                report.profitSummary.completedOrders > 0
                  ? `${report.profitSummary.ordersWithFeeEstimate} of ${report.profitSummary.completedOrders} orders rated`
                  : "No orders in range"
              }
              icon={<Percent className="h-3.5 w-3.5" />}
            />
            <MetricCard
              compact
              label="Gross Profit"
              value={formatKpiMoney(report.profitSummary.grossProfit, currency)}
              subtext={
                report.profitSummary.ordersWithCostData > 0
                  ? `${report.profitSummary.ordersWithCostData} of ${report.profitSummary.completedOrders} orders costed`
                  : "Needs order item costs"
              }
              icon={<CircleDollarSign className="h-3.5 w-3.5" />}
              tone={report.profitSummary.grossProfit !== null ? "success" : "default"}
            />
            <MetricCard
              compact
              label="Cost Data Coverage"
              value={`${report.profitSummary.ordersWithCostData}/${report.profitSummary.completedOrders}`}
              subtext={
                report.profitSummary.ordersMissingCostData > 0
                  ? `${report.profitSummary.ordersMissingCostData} order${report.profitSummary.ordersMissingCostData === 1 ? "" : "s"} missing cost`
                  : "All orders costed"
              }
              icon={<Package className="h-3.5 w-3.5" />}
            />
          </div>
          {revenueTrendCard}
          {salesTable}
          <p className="text-[11px] text-muted-foreground">
            Estimated fees use verified marketplace fee schedules for the order currency and treat
            shipping as $0 unless recorded on the order. Gross profit = revenue − estimated fees −
            acquisition cost, and is shown only for orders where every linked item has a recorded
            cost. Missing data is never estimated.
          </p>
        </div>
      )}

      {/* INVENTORY */}
      {activeTab === "inventory" && (
        <div className="space-y-3.5">
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <MetricCard
              compact
              label="Est. Market Value"
              value={formatKpiMoney(inventorySummary.marketValue, currency)}
              subtext={
                inventorySummary.missingMarketUnits > 0
                  ? `Available units · ${inventorySummary.missingMarketUnits.toLocaleString()} unpriced`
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
                  ? `${inventorySummary.missingCostUnits.toLocaleString()} unit${inventorySummary.missingCostUnits === 1 ? "" : "s"} missing cost`
                  : "Acquisition cost of on-hand stock"
              }
              icon={<CircleDollarSign className="h-3.5 w-3.5" />}
            />
            <MetricCard
              compact
              label="Units in Stock"
              value={totalUnits.toLocaleString()}
              subtext={`${inventorySummary.uniqueItems} unique item${inventorySummary.uniqueItems === 1 ? "" : "s"}`}
              icon={<Boxes className="h-3.5 w-3.5" />}
            />
            <MetricCard
              compact
              label="Chart Basis"
              value={valuationMode === "market" ? "Market" : "Cost"}
              subtext="Change in More filters"
              icon={<TrendingUp className="h-3.5 w-3.5" />}
            />
          </div>
          {!hasInventory ? (
            <Card className="shadow-xs">
              <CardContent className="pt-4">
                <InventoryEmpty hasFilters={filtersActive} onReset={resetFilters} />
              </CardContent>
            </Card>
          ) : (
            <>
              <div className="grid gap-3.5 md:grid-cols-2">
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
                  description={`Stock distribution by rarity valued at ${valuationMode === "market" ? "estimated market value" : "cost basis"}.`}
                  currency={currency}
                  data={report.inventoryByRarity.map((b) => ({
                    key: b.key,
                    label: b.key,
                    value: b.value,
                    units: b.units,
                  }))}
                  filterHint="Click a column or switch metric/chart style in the toolbar."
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
                  description="Price brackets; unpriced or uncosted cards are tracked separately."
                  currency={currency}
                  data={report.inventoryByValueTier.map((b) => ({
                    key: b.key,
                    label: b.key,
                    value: b.value,
                    units: b.units,
                  }))}
                  filterHint="Toggle Value vs Units or change chart style in the toolbar."
                  emptyState={<InventoryEmpty hasFilters={filtersActive} onReset={resetFilters} />}
                />
                <InteractiveChartCard
                  storageKey="inventory-aging"
                  defaultConfig={{
                    title: "Inventory Aging",
                    chartType: "column",
                    metric: "units",
                    sort: "desc",
                    maxItems: 8,
                    palette: "sunset",
                  }}
                  description="Available units grouped by days since the item was added to inventory."
                  currency={currency}
                  data={report.inventoryAging.map((b) => ({
                    key: b.key,
                    label: b.key,
                    value: b.value,
                    units: b.units,
                  }))}
                  filterHint="Aging is based on each inventory record's created date; unknown dates are shown separately."
                  emptyState={<InventoryEmpty hasFilters={filtersActive} onReset={resetFilters} />}
                />
                <Card className="shadow-xs">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-semibold">Aging Summary</CardTitle>
                    <CardDescription className="text-xs">
                      Exact units, share, and value by age bucket.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="pt-1">
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[300px] text-xs">
                        <thead className="border-y bg-muted/40 text-muted-foreground">
                          <tr>
                            <th className="px-2.5 py-1.5 text-left font-medium">Age</th>
                            <th className="px-2.5 py-1.5 text-right font-medium">Available Units</th>
                            <th className="px-2.5 py-1.5 text-right font-medium">Value</th>
                            <th className="px-2.5 py-1.5 text-right font-medium">Share</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {report.inventoryAging.map((row) => {
                            const totalAgingUnits = report.inventoryAging.reduce(
                              (sum, b) => sum + b.units,
                              0
                            );
                            const share =
                              totalAgingUnits > 0
                                ? Math.round((row.units / totalAgingUnits) * 100)
                                : 0;
                            return (
                              <tr key={row.key} className="hover:bg-muted/30">
                                <td className="px-2.5 py-2 font-medium">{row.key}</td>
                                <td className="px-2.5 py-2 text-right tabular-nums">
                                  {row.units.toLocaleString()}
                                </td>
                                <td className="px-2.5 py-2 text-right tabular-nums">
                                  {formatChartMoney(row.value, currency)}
                                </td>
                                <td className="px-2.5 py-2 text-right tabular-nums text-muted-foreground">
                                  {share}%
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </>
          )}
        </div>
      )}

      {/* MARKETPLACES */}
      {activeTab === "marketplaces" && (
        <div className="space-y-3.5">
          <Card className="shadow-xs">
            <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
              <div>
                <CardTitle className="text-sm font-semibold">Connected Accounts</CardTitle>
                <CardDescription className="text-xs">
                  Connection status, active listings, and last successful sync from database records.
                </CardDescription>
              </div>
              <Button size="xs" variant="outline" nativeButton={false} render={<Link href="/marketplaces" />}>
                Manage
              </Button>
            </CardHeader>
            <CardContent className="pt-1">
              {marketplaces.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[520px] text-xs">
                    <thead className="border-y bg-muted/40 text-muted-foreground">
                      <tr>
                        <th className="px-2.5 py-1.5 text-left font-medium">Marketplace</th>
                        <th className="px-2.5 py-1.5 text-left font-medium">Account</th>
                        <th className="px-2.5 py-1.5 text-left font-medium">Status</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">Active Listings</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">Last Sync</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {marketplaces.map((conn) => (
                        <tr key={conn.id} className="hover:bg-muted/30">
                          <td className="px-2.5 py-2 font-medium">{conn.provider.toUpperCase()}</td>
                          <td className="max-w-[220px] truncate px-2.5 py-2 text-muted-foreground">
                            {conn.accountLabel}
                          </td>
                          <td className="px-2.5 py-2">
                            <StatusBadge status={conn.status} />
                          </td>
                          <td className="px-2.5 py-2 text-right tabular-nums">
                            {conn.activeListings.toLocaleString()}
                          </td>
                          <td className="px-2.5 py-2 text-right text-muted-foreground">
                            {formatSyncTime(conn.lastSyncedAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState
                  compact
                  icon={<Store className="h-4 w-4" />}
                  title="No marketplaces connected"
                  description="Connect eBay, Shopify, or another supported channel to sync listings and orders."
                  action={
                    <Button size="xs" nativeButton={false} render={<Link href="/marketplaces" />}>
                      Connect Marketplace
                    </Button>
                  }
                />
              )}
            </CardContent>
          </Card>
          {salesTable}
        </div>
      )}

      {/* SCANNING */}
      {activeTab === "scanning" && (
        <div className="grid gap-3.5 lg:grid-cols-12">
          <div className="lg:col-span-7">{scanningCard}</div>
          <Card className="shadow-xs lg:col-span-5">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">Scanning Accuracy</CardTitle>
              <CardDescription className="text-xs">
                Measured only from real scan records in the selected date range.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5 pt-1">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-md border p-2.5">
                  <p className="text-[10px] text-muted-foreground">Match Rate</p>
                  <p className="text-lg font-semibold tabular-nums">
                    {report.scanningSummary.measuredMatchRatePercent !== null
                      ? `${report.scanningSummary.measuredMatchRatePercent}%`
                      : "—"}
                  </p>
                </div>
                <div className="rounded-md border p-2.5">
                  <p className="text-[10px] text-muted-foreground">Unreviewed Scans</p>
                  <p className="text-lg font-semibold tabular-nums">
                    {report.scanningSummary.needsReview.toLocaleString()}
                  </p>
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {report.scanningSummary.totalScanned > 0
                  ? `${report.scanningSummary.matchedOrInventoried} of ${report.scanningSummary.totalScanned} scans were matched or added to inventory. Review outstanding items to improve accuracy.`
                  : "No scan outcomes exist for this range, so accuracy is shown as unavailable instead of zero."}
              </p>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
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
