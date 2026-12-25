"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  Filter,
  GitMerge,
  History,
  ImageOff,
  Layers,
  Loader2,
  MapPin,
  MoreHorizontal,
  Pencil,
  PencilLine,
  Plus,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CardPreview } from "@/components/shared/card-preview";
import { ManualPriceControl } from "@/components/shared/manual-price-control";
import {
  PRICE_UNAVAILABLE_LABEL,
  getEffectivePrice,
} from "@/lib/pricing/effective-price";
import { StatusBadge } from "@/components/shared/status-badge";
import { FxIndicator } from "@/components/shared/fx-indicator";
import {
  formatCurrencyValue,
  formatWorkspaceMoney,
  getFxRate,
} from "@/lib/pricing/currency";
import { TableEmptyRow } from "@/components/shared/table-empty-row";
import { formatConditionLabel } from "@/components/scanning/types";
import {
  DEFAULT_INVENTORY_LAYOUT,
  formatConditionText,
  getInventoryColumnDef,
  getListingPriceSummary,
  getRowListings,
  hasActiveInventoryFilters,
  INVENTORY_ISSUE_OPTIONS,
  MISSING_DATA_OPTIONS,
  clampColumnWidth,
  type InventoryColumnId,
  type InventoryFilterOptions,
  type InventoryFilterState,
  type InventoryMissingDataKey,
  type InventoryIssueKey,
  type InventorySortKey,
  type InventorySortState,
  type InventoryTableLayout,
  type SavedInventoryView,
  unwrapConnection,
} from "@/lib/inventory/table";

export interface InventoryRow {
  id: string;
  sku: string;
  card_name: string;
  game_slug: string;
  set_name: string | null;
  card_number: string | null;
  printing: string | null;
  language: string;
  rarity: string | null;
  finish: string | null;
  condition: string;
  quantity: number;
  reserved_quantity: number;
  acquisition_cost: number | null;
  estimated_market_value: number | null;
  market_price?: number | null;
  manual_price?: number | null;
  price_status?: "market" | "manual" | "unavailable" | null;
  price_updated_at?: string | null;
  listing_price: number | null;
  currency: string;
  location_id: string | null;
  location: { id: string; name: string; code: string; path: string } | null;
  location_allocations?: Array<{
    location_id: string | null;
    quantity: number;
    location: { id: string; name: string; code: string; path: string } | null;
  }>;
  marketplace_listings?: Array<{
    id: string;
    connection_id: string;
    title: string;
    status: string | null;
    quantity: number | null;
    listing_price: number | null;
    currency: string | null;
    external_listing_id: string | null;
    connection:
      | {
          provider?: string | null;
          account_identifier?: string | null;
          shop_domain?: string | null;
        }
      | Array<{
          provider?: string | null;
          account_identifier?: string | null;
          shop_domain?: string | null;
        }>
      | null;
  }>;
  image_url?: string | null;
  card_catalog?: { image_url: string | null } | null;
  listing_status: string;
  created_at: string;
}

function effectivePrice(row: InventoryRow): number | null {
  return getEffectivePrice({
    manual_price: row.manual_price,
    market_price: row.market_price,
    estimated_market_value: row.estimated_market_value,
  });
}

interface LocationOption {
  id: string;
  code: string;
  path: string;
}

interface InventoryBrowserProps {
  items: InventoryRow[];
  loading: boolean;
  totalCount: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  locations: LocationOption[];
  gameItems: Record<string, string>;
  orderedGames: Array<{ slug: string; name: string }>;
  filters: InventoryFilterState;
  onFiltersChange: (next: InventoryFilterState) => void;
  sort: InventorySortState;
  onSortChange: (next: InventorySortState) => void;
  layout: InventoryTableLayout;
  setLayout: React.Dispatch<React.SetStateAction<InventoryTableLayout>>;
  baseCurrency: string;
  savedViews: SavedInventoryView[];
  onSaveView: (name: string) => void;
  onApplyView: (view: SavedInventoryView) => void;
  onDeleteView: (id: string) => void;
  selectedIds: Set<string>;
  setSelectedIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  expandedIds: Set<string>;
  onToggleExpanded: (id: string) => void;
  filterOptions: InventoryFilterOptions;
  onRefresh: () => Promise<void> | void;
  onManage: (row: InventoryRow) => void;
  onLocations: (row: InventoryRow) => void;
  onHistory: (row: InventoryRow) => void;
  onBulkEdit: () => void;
  onBulkDelete: () => void;
  onCombine: () => void;
  onBulkMove: (locationId: string) => Promise<void> | void;
  onExportSelected: () => void;
  bulkBusy: boolean;
  onError: (message: string) => void;
  onInfo: (message: string) => void;
}

const STATUS_FILTER_ITEMS: Record<string, string> = {
  all: "All Statuses",
  unlisted: "Unlisted",
  draft: "Draft",
  listed: "Listed",
  partially_listed: "Partially Listed",
  sold_out: "Sold Out",
  excluded: "Excluded",
};

const SORT_OPTIONS: Array<{ key: InventorySortKey; label: string }> = [
  { key: "date_added", label: "Date Added" },
  { key: "name", label: "Card Name" },
  { key: "sku", label: "SKU" },
  { key: "quantity", label: "Quantity" },
  { key: "market_value", label: "Market Value" },
  { key: "listing_price", label: "Listing Price" },
  { key: "cost_basis", label: "Cost Basis" },
  { key: "listing_status", label: "Listing Status" },
  { key: "location", label: "Location" },
];

function defaultDirection(key: InventorySortKey): "asc" | "desc" {
  return key === "date_added" ? "desc" : "asc";
}

function providerLabel(provider: string): string {
  const map: Record<string, string> = {
    ebay: "eBay",
    shopify: "Shopify",
    tcgplayer: "TCGplayer",
    whatnot: "Whatnot",
    mana_pool: "Mana Pool",
    misprint: "Misprint",
    square: "Square",
    wix: "Wix",
    woocommerce: "WooCommerce",
  };
  return map[provider.toLowerCase()] ?? provider;
}

function effectiveConditionLabel(condition: string): string {
  try {
    return formatConditionLabel(condition);
  } catch {
    return formatConditionText(condition);
  }
}

export function InventoryBrowser({
  items,
  loading,
  totalCount,
  page,
  pageSize,
  onPageChange,
  locations,
  gameItems,
  orderedGames,
  filters,
  onFiltersChange,
  sort,
  onSortChange,
  layout,
  setLayout,
  baseCurrency,
  savedViews,
  onSaveView,
  onApplyView,
  onDeleteView,
  selectedIds,
  setSelectedIds,
  expandedIds,
  onToggleExpanded,
  filterOptions,
  onRefresh,
  onManage,
  onLocations,
  onHistory,
  onBulkEdit,
  onBulkDelete,
  onCombine,
  onBulkMove,
  onExportSelected,
  bulkBusy,
  onError,
  onInfo,
}: InventoryBrowserProps) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [savedViewsOpen, setSavedViewsOpen] = useState(false);
  const [viewName, setViewName] = useState("");
  const savedViewsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!savedViewsOpen) return;
    function handlePointerDown(event: PointerEvent) {
      if (!savedViewsRef.current?.contains(event.target as Node)) {
        setSavedViewsOpen(false);
      }
    }
    window.addEventListener("pointerdown", handlePointerDown);
    return () => window.removeEventListener("pointerdown", handlePointerDown);
  }, [savedViewsOpen]);

  /** Formats money in the workspace currency and marks converted amounts. */
  function moneyParts(
    value: number | null | undefined,
    sourceCurrency: string | null | undefined
  ) {
    if (value === null || value === undefined || !Number.isFinite(value)) {
      return { text: "—", converted: false, fromCurrency: null as string | null };
    }
    const fx = formatWorkspaceMoney(value, {
      workspaceCurrency: baseCurrency,
      sourceCurrency,
    });
    if (fx.converted && fx.fromCurrency) {
      return {
        text: fx.text,
        converted: true,
        fromCurrency: fx.fromCurrency,
      };
    }
    if (!fx.converted && sourceCurrency) {
      // Unknown FX rate: show the stored value in its own currency.
      const rate = getFxRate(sourceCurrency, baseCurrency);
      if (rate === null) {
        return {
          text: formatCurrencyValue(value, sourceCurrency),
          converted: false,
          fromCurrency: null as string | null,
        };
      }
    }
    return { text: fx.text, converted: false, fromCurrency: null as string | null };
  }

  function moneyText(
    value: number | null | undefined,
    sourceCurrency: string | null | undefined
  ): string {
    const parts = moneyParts(value, sourceCurrency);
    return parts.converted && parts.fromCurrency
      ? `${parts.text} ≈${parts.fromCurrency}`
      : parts.text;
  }

  // Inline quick edit
  const [quickEditId, setQuickEditId] = useState<string | null>(null);
  const [quickForm, setQuickForm] = useState({
    quantity: "0",
    acquisition_cost: "",
    listing_price: "",
    location_id: "none",
  });
  const [quickSaving, setQuickSaving] = useState(false);

  // Inline cost basis edit
  const [costEditId, setCostEditId] = useState<string | null>(null);
  const [costDraft, setCostDraft] = useState("");
  const [costSavingId, setCostSavingId] = useState<string | null>(null);

  const resizeRef = useRef<{
    id: InventoryColumnId;
    startX: number;
    startWidth: number;
  } | null>(null);

  const locationItems = useMemo<Record<string, string>>(
    () => ({
      all: "All Locations",
      unassigned: "Unassigned",
      none: "Unassigned",
      ...Object.fromEntries(
        locations.map((loc) => [loc.id, `${loc.code} — ${loc.path}`])
      ),
    }),
    [locations]
  );
  const bulkMoveItems = useMemo(
    () => ({
      unassigned: "Clear Location (Unassigned)",
      ...Object.fromEntries(
        locations.map((loc) => [loc.id, `${loc.code} — ${loc.path}`])
      ),
    }),
    [locations]
  );

  const conditionItems = useMemo(() => {
    const base: Record<string, string> = { all: "All Conditions" };
    const values = new Set<string>([
      "near_mint",
      "lightly_played",
      "moderately_played",
      "heavily_played",
      "damaged",
      ...filterOptions.conditions,
    ]);
    for (const value of values) {
      base[value] = effectiveConditionLabel(value);
    }
    return base;
  }, [filterOptions.conditions]);

  const marketplaceItems = useMemo(() => {
    const base: Record<string, string> = { all: "All Marketplaces" };
    for (const provider of filterOptions.marketplaces) {
      base[provider] = providerLabel(provider);
    }
    return base;
  }, [filterOptions.marketplaces]);

  const sortItems = useMemo(
    () => Object.fromEntries(SORT_OPTIONS.map((o) => [o.key, o.label])),
    []
  );

  const visibleColumns = useMemo(
    () =>
      layout.columnOrder
        .filter((id) => layout.visibleColumns.includes(id))
        .map((id) => getInventoryColumnDef(id)),
    [layout.columnOrder, layout.visibleColumns]
  );

  const tableMinWidth = useMemo(() => {
    const colsWidth = visibleColumns.reduce(
      (sum, def) =>
        sum + (layout.columnWidths[def.id] ?? def.defaultWidth),
      0
    );
    return colsWidth + 72 + 52;
  }, [layout.columnWidths, visibleColumns]);

  const activeFilters = hasActiveInventoryFilters(filters);
  const allSelected =
    items.length > 0 && items.every((item) => selectedIds.has(item.id));
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const matchingSavedView = savedViews.find(
    (view) =>
      JSON.stringify(view.filters) === JSON.stringify(filters) &&
      view.sort.key === sort.key &&
      view.sort.direction === sort.direction
  );

  const advancedFilterCount = useMemo(() => {
    let count = 0;
    if (filters.set.trim()) count += 1;
    if (filters.condition !== "all") count += 1;
    if (filters.marketplace !== "all") count += 1;
    if (filters.priceMin.trim() || filters.priceMax.trim()) count += 1;
    if (filters.qtyMin.trim() || filters.qtyMax.trim()) count += 1;
    if (filters.rarity.trim()) count += 1;
    if (filters.finish.trim()) count += 1;
    if (filters.printing.trim()) count += 1;
    count += filters.missing.length;
    if (filters.dateFrom.trim() || filters.dateTo.trim()) count += 1;
    count += filters.issues.length;
    return count;
  }, [filters]);

  function updateFilters(patch: Partial<InventoryFilterState>) {
    onFiltersChange({ ...filters, ...patch });
  }

  function toggleArrayValue<T extends string>(current: T[], value: T): T[] {
    return current.includes(value)
      ? current.filter((entry) => entry !== value)
      : [...current, value];
  }

  function clearAllFilters() {
    onFiltersChange({
      ...filters,
      q: "",
      game: "all",
      status: "all",
      locationId: "all",
      set: "",
      condition: "all",
      marketplace: "all",
      priceMin: "",
      priceMax: "",
      qtyMin: "",
      qtyMax: "",
      rarity: "",
      finish: "",
      printing: "",
      missing: [],
      dateFrom: "",
      dateTo: "",
      issues: [],
    });
  }

  function toggleSort(key: InventorySortKey) {
    if (sort.key === key) {
      onSortChange({
        key,
        direction: sort.direction === "asc" ? "desc" : "asc",
      });
    } else {
      onSortChange({ key, direction: defaultDirection(key) });
    }
  }

  function toggleSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        for (const item of items) next.delete(item.id);
      } else {
        for (const item of items) next.add(item.id);
      }
      return next;
    });
  }

  function startResize(
    event: React.PointerEvent<HTMLSpanElement>,
    id: InventoryColumnId
  ) {
    event.preventDefault();
    event.stopPropagation();
    const startWidth =
      layout.columnWidths[id] ?? getInventoryColumnDef(id).defaultWidth;
    resizeRef.current = { id, startX: event.clientX, startWidth };
    const onMove = (ev: PointerEvent) => {
      const state = resizeRef.current;
      if (!state) return;
      const width = clampColumnWidth(
        state.id,
        state.startWidth + (ev.clientX - state.startX)
      );
      setLayout((prev) => ({
        ...prev,
        columnWidths: { ...prev.columnWidths, [state.id]: width },
      }));
    };
    const onUp = () => {
      resizeRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function toggleColumnVisibility(id: InventoryColumnId) {
    if (id === "card") return;
    setLayout((prev) => {
      const visible = prev.visibleColumns.includes(id)
        ? prev.visibleColumns.filter((col) => col !== id)
        : [...prev.visibleColumns, id];
      const ordered = prev.columnOrder.filter((col) => visible.includes(col));
      if (!ordered.includes("card")) ordered.unshift("card");
      return { ...prev, visibleColumns: ordered };
    });
  }

  function moveColumn(id: InventoryColumnId, delta: number) {
    setLayout((prev) => {
      const order = [...prev.columnOrder];
      const index = order.indexOf(id);
      const target = index + delta;
      if (index < 0 || target < 0 || target >= order.length) return prev;
      [order[index], order[target]] = [order[target], order[index]];
      return { ...prev, columnOrder: order };
    });
  }

  function resetLayout() {
    setLayout({
      density: DEFAULT_INVENTORY_LAYOUT.density,
      columnOrder: [...DEFAULT_INVENTORY_LAYOUT.columnOrder],
      visibleColumns: [...DEFAULT_INVENTORY_LAYOUT.visibleColumns],
      columnWidths: { ...DEFAULT_INVENTORY_LAYOUT.columnWidths },
    });
  }

  function startQuickEdit(row: InventoryRow) {
    setCostEditId(null);
    setQuickEditId(row.id);
    setQuickForm({
      quantity: String(row.quantity),
      acquisition_cost:
        row.acquisition_cost !== null ? String(row.acquisition_cost) : "",
      listing_price:
        row.listing_price !== null ? String(row.listing_price) : "",
      location_id: row.location_id || "none",
    });
  }

  async function saveQuickEdit(row: InventoryRow) {
    const quantity = Math.max(0, Number(quickForm.quantity) || 0);
    if (quantity < row.reserved_quantity) {
      onError(
        `Quantity cannot be less than reserved stock (${row.reserved_quantity}) for SKU ${row.sku}.`
      );
      return;
    }
    setQuickSaving(true);
    try {
      const res = await fetch(`/api/inventory/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quantity,
          acquisition_cost:
            quickForm.acquisition_cost.trim() === ""
              ? null
              : Number(quickForm.acquisition_cost),
          listing_price:
            quickForm.listing_price.trim() === ""
              ? null
              : Number(quickForm.listing_price),
          location_id:
            quickForm.location_id === "none" ? null : quickForm.location_id,
          notes: "Inline quick edit",
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onError(json.error || "Could not save inline changes.");
        return;
      }
      setQuickEditId(null);
      onInfo(`Updated SKU ${row.sku} inline.`);
      await onRefresh();
    } finally {
      setQuickSaving(false);
    }
  }

  async function saveCostBasisInline(row: InventoryRow) {
    const trimmed = costDraft.trim();
    const parsed = trimmed === "" ? null : Number(trimmed);
    if (parsed !== null && (Number.isNaN(parsed) || parsed < 0)) {
      onError("Cost basis must be a valid non-negative number.");
      return;
    }
    const existing =
      row.acquisition_cost !== null ? Number(row.acquisition_cost) : null;
    if (parsed === existing) {
      setCostEditId(null);
      return;
    }
    setCostSavingId(row.id);
    try {
      const res = await fetch(`/api/inventory/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          acquisition_cost: parsed,
          notes: "Updated cost basis",
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onError(json.error || "Could not save cost basis.");
        return;
      }
      setCostEditId(null);
      onInfo(
        parsed !== null
          ? `Updated cost basis for ${row.sku} to ${moneyText(parsed, row.currency)}.`
          : `Cleared cost basis for ${row.sku}.`
      );
      await onRefresh();
    } finally {
      setCostSavingId(null);
    }
  }

  function handleSaveView() {
    const name = viewName.trim();
    if (!name) return;
    onSaveView(name);
    setViewName("");
    setSavedViewsOpen(false);
  }

  const activeChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onRemove: () => void }> = [];
    if (filters.q.trim()) {
      chips.push({
        key: "q",
        label: `Search: "${filters.q.trim()}"`,
        onRemove: () => onFiltersChange({ ...filters, q: "" }),
      });
    }
    if (filters.game !== "all") {
      chips.push({
        key: "game",
        label: `Game: ${gameItems[filters.game] ?? filters.game}`,
        onRemove: () => onFiltersChange({ ...filters, game: "all" }),
      });
    }
    if (filters.status !== "all") {
      chips.push({
        key: "status",
        label: `Status: ${
          STATUS_FILTER_ITEMS[filters.status] ?? filters.status
        }`,
        onRemove: () => onFiltersChange({ ...filters, status: "all" }),
      });
    }
    if (filters.locationId !== "all") {
      chips.push({
        key: "location",
        label: `Location: ${
          locationItems[filters.locationId] ?? filters.locationId
        }`,
        onRemove: () => onFiltersChange({ ...filters, locationId: "all" }),
      });
    }
    if (filters.set.trim()) {
      chips.push({
        key: "set",
        label: `Set: ${filters.set.trim()}`,
        onRemove: () => onFiltersChange({ ...filters, set: "" }),
      });
    }
    if (filters.condition !== "all") {
      chips.push({
        key: "condition",
        label: `Condition: ${
          conditionItems[filters.condition] ?? filters.condition
        }`,
        onRemove: () => onFiltersChange({ ...filters, condition: "all" }),
      });
    }
    if (filters.marketplace !== "all") {
      chips.push({
        key: "marketplace",
        label: `Marketplace: ${providerLabel(filters.marketplace)}`,
        onRemove: () => onFiltersChange({ ...filters, marketplace: "all" }),
      });
    }
    if (filters.priceMin.trim() || filters.priceMax.trim()) {
      chips.push({
        key: "price",
        label: `Market value: ${
          filters.priceMin.trim() || "0"
        } – ${filters.priceMax.trim() || "any"}`,
        onRemove: () =>
          onFiltersChange({ ...filters, priceMin: "", priceMax: "" }),
      });
    }
    if (filters.qtyMin.trim() || filters.qtyMax.trim()) {
      chips.push({
        key: "qty",
        label: `Quantity: ${filters.qtyMin.trim() || "0"} – ${
          filters.qtyMax.trim() || "any"
        }`,
        onRemove: () =>
          onFiltersChange({ ...filters, qtyMin: "", qtyMax: "" }),
      });
    }
    if (filters.rarity.trim()) {
      chips.push({
        key: "rarity",
        label: `Rarity: ${filters.rarity.trim()}`,
        onRemove: () => onFiltersChange({ ...filters, rarity: "" }),
      });
    }
    if (filters.finish.trim()) {
      chips.push({
        key: "finish",
        label: `Finish: ${filters.finish.trim()}`,
        onRemove: () => onFiltersChange({ ...filters, finish: "" }),
      });
    }
    if (filters.printing.trim()) {
      chips.push({
        key: "printing",
        label: `Parallel / Printing: ${filters.printing.trim()}`,
        onRemove: () => onFiltersChange({ ...filters, printing: "" }),
      });
    }
    for (const missing of filters.missing) {
      const option = MISSING_DATA_OPTIONS.find((o) => o.value === missing);
      chips.push({
        key: `missing:${missing}`,
        label: `Missing: ${option?.label ?? missing}`,
        onRemove: () =>
          onFiltersChange({
            ...filters,
            missing: filters.missing.filter((entry) => entry !== missing),
          }),
      });
    }
    if (filters.dateFrom.trim() || filters.dateTo.trim()) {
      chips.push({
        key: "date",
        label: `Date added: ${filters.dateFrom.trim() || "any"} – ${
          filters.dateTo.trim() || "any"
        }`,
        onRemove: () =>
          onFiltersChange({ ...filters, dateFrom: "", dateTo: "" }),
      });
    }
    for (const issue of filters.issues) {
      const option = INVENTORY_ISSUE_OPTIONS.find((o) => o.value === issue);
      chips.push({
        key: `issue:${issue}`,
        label: `Issue: ${option?.label ?? issue}`,
        onRemove: () =>
          onFiltersChange({
            ...filters,
            issues: filters.issues.filter((entry) => entry !== issue),
          }),
      });
    }
    return chips;
  }, [
    conditionItems,
    filters,
    gameItems,
    locationItems,
    onFiltersChange,
  ]);

  const quickFilters: Array<{
    key: string;
    label: string;
    active: boolean;
    onClick: () => void;
  }> = [
    {
      key: "unlisted",
      label: "Unlisted",
      active: filters.status === "unlisted",
      onClick: () =>
        updateFilters({
          status: filters.status === "unlisted" ? "all" : "unlisted",
        }),
    },
    {
      key: "listed",
      label: "Listed",
      active: filters.status === "listed",
      onClick: () =>
        updateFilters({
          status: filters.status === "listed" ? "all" : "listed",
        }),
    },
    {
      key: "missing-cost",
      label: "Missing cost",
      active: filters.missing.includes("cost"),
      onClick: () =>
        updateFilters({
          missing: toggleArrayValue<InventoryMissingDataKey>(
            filters.missing,
            "cost"
          ),
        }),
    },
    {
      key: "missing-market",
      label: "Missing market value",
      active: filters.missing.includes("market"),
      onClick: () =>
        updateFilters({
          missing: toggleArrayValue<InventoryMissingDataKey>(
            filters.missing,
            "market"
          ),
        }),
    },
    {
      key: "sold-out",
      label: "Sold out",
      active: filters.issues.includes("sold_out"),
      onClick: () =>
        updateFilters({
          issues: toggleArrayValue<InventoryIssueKey>(
            filters.issues,
            "sold_out"
          ),
        }),
    },
    {
      key: "oversell",
      label: "Oversell risk",
      active: filters.issues.includes("oversell"),
      onClick: () =>
        updateFilters({
          issues: toggleArrayValue<InventoryIssueKey>(
            filters.issues,
            "oversell"
          ),
        }),
    },
    {
      key: "unassigned",
      label: "No location",
      active: filters.locationId === "unassigned",
      onClick: () =>
        updateFilters({
          locationId:
            filters.locationId === "unassigned" ? "all" : "unassigned",
        }),
    },
  ];

  function renderListingPriceCell(row: InventoryRow) {
    const summary = getListingPriceSummary(row);
    if (summary.source === "none") {
      return <span className="text-xs text-muted-foreground">Not set</span>;
    }
    const isRange = summary.entries.some((entry) => entry.min !== entry.max);
    const multipleCurrencies = summary.entries.length > 1;
    // Listing prices are stored per currency. Show them in the workspace currency.
    const lines = summary.entries.map((entry) => {
      const min = moneyParts(entry.min, entry.currency);
      const max = moneyParts(entry.max, entry.currency);
      const text = entry.min === entry.max ? min.text : `${min.text} – ${max.text}`;
      return {
        key: `${entry.currency}-${entry.min}-${entry.max}`,
        converted: min.converted,
        fromCurrency: min.fromCurrency,
        node: (
          <>
            {text}
            {min.converted && min.fromCurrency && (
              <FxIndicator from={min.fromCurrency} to={baseCurrency} />
            )}
          </>
        ),
      };
    });
    const anyConverted = lines.some((line) => line.converted);
    return (
      <div className="flex flex-col items-end gap-0.5">
        {lines.slice(0, 2).map((line) => (
          <span
            key={line.key}
            className="whitespace-nowrap font-medium tabular-nums text-foreground"
          >
            {line.node}
          </span>
        ))}
        {lines.length > 2 && (
          <span className="text-[10px] text-muted-foreground">
            +{lines.length - 2} more
          </span>
        )}
        <span className="whitespace-nowrap text-[10px] text-muted-foreground">
          {summary.source === "manual"
            ? "Manual price"
            : isRange
              ? "Price range"
              : multipleCurrencies
                ? anyConverted
                  ? "Converted"
                  : "By currency"
                : anyConverted
                  ? "Converted"
                  : "Listed price"}
        </span>
      </div>
    );
  }

  function renderExpandedDetails(row: InventoryRow) {
    const allocations =
      row.location_allocations && row.location_allocations.length > 0
        ? row.location_allocations
        : row.location && row.quantity > 0
          ? [
              {
                location_id: row.location_id,
                quantity: row.quantity,
                location: row.location,
              },
            ]
          : [];
    const listings = getRowListings(row);
    const marketEstimate =
      effectivePrice(row) !== null
        ? moneyText(effectivePrice(row), row.currency)
        : PRICE_UNAVAILABLE_LABEL;
    return (
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-lg border bg-background p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-semibold">
              <MapPin className="h-3.5 w-3.5 text-muted-foreground" />
              Location quantities
            </p>
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="h-6 text-[11px]"
              onClick={() => onLocations(row as never)}
            >
              Transfer / Split
            </Button>
          </div>
          {allocations.length === 0 ? (
            <p className="mt-1.5 text-xs text-muted-foreground">
              No stock allocated to a location.
            </p>
          ) : (
            <ul className="mt-2 space-y-1.5 text-xs">
              {allocations.map((alloc, index) => (
                <li
                  key={`${alloc.location_id ?? "none"}-${index}`}
                  className="flex items-center justify-between gap-3"
                >
                  <span>
                    <span className="font-medium">
                      {alloc.location?.code || "Unassigned"}
                    </span>
                    {alloc.location?.path ? (
                      <span className="text-muted-foreground">
                        {" "}
                        — {alloc.location.path}
                      </span>
                    ) : null}
                  </span>
                  <span className="font-medium tabular-nums">
                    {alloc.quantity} unit(s)
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="rounded-lg border bg-background p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <Layers className="h-3.5 w-3.5 text-muted-foreground" />
            Marketplace pricing
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Market estimate (not a listing price): {marketEstimate}
          </p>
          {listings.length === 0 ? (
            <p className="mt-1.5 text-xs text-muted-foreground">
              Not listed on a connected marketplace.
            </p>
          ) : (
            <ul className="mt-2 space-y-2 text-xs">
              {listings.map((listing) => {
                const conn = unwrapConnection(listing.connection);
                return (
                  <li
                    key={listing.id}
                    className="flex items-start justify-between gap-3"
                  >
                    <span className="min-w-0">
                      <span className="font-medium capitalize">
                        {conn?.provider?.replace(/_/g, " ") || "Marketplace"}
                      </span>
                      {conn?.account_identifier || conn?.shop_domain ? (
                        <span className="text-muted-foreground">
                          {" "}
                          · {conn.account_identifier || conn.shop_domain}
                        </span>
                      ) : null}
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {listing.title}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block font-medium tabular-nums">
                        {moneyText(
                          listing.listing_price === null ||
                            listing.listing_price === undefined
                            ? null
                            : Number(listing.listing_price),
                          listing.currency || row.currency
                        )}
                      </span>
                      <span className="block text-[11px] capitalize text-muted-foreground">
                        {(listing.status || "unknown").replace(/_/g, " ")} · Qty{" "}
                        {Number(listing.quantity ?? 0)}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    );
  }

  function renderActionsCell(row: InventoryRow, compact = false) {
    const isQuickEditing = quickEditId === row.id;
    if (isQuickEditing) {
      return (
        <div className="inline-flex items-center gap-1">
          <Button
            size="xs"
            disabled={quickSaving}
            onClick={() => void saveQuickEdit(row)}
          >
            {quickSaving ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <Save className="mr-1 h-3 w-3" />
            )}
            Save
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={quickSaving}
            onClick={() => setQuickEditId(null)}
          >
            <X className="mr-1 h-3 w-3" />
            Cancel
          </Button>
        </div>
      );
    }
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={`Actions for ${row.sku}`}
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuLabel className="text-[10px] uppercase tracking-wider">
            {compact ? row.sku : "Item actions"}
          </DropdownMenuLabel>
          <DropdownMenuItem onClick={() => onManage(row)}>
            <Pencil className="h-3.5 w-3.5" />
            Manage / Edit
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => startQuickEdit(row)}>
            <PencilLine className="h-3.5 w-3.5" />
            Quick edit
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => onLocations(row)}>
            <MapPin className="h-3.5 w-3.5" />
            Locations
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onHistory(row)}>
            <History className="h-3.5 w-3.5" />
            Activity history
          </DropdownMenuItem>
          {compact && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                render={
                  <Link
                    href={`/listings/create?inventoryItemId=${encodeURIComponent(row.id)}`}
                  />
                }
              >
                <Plus className="h-3.5 w-3.5" />
                Create listing
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  function renderCell(columnId: InventoryColumnId, row: InventoryRow) {
    const isQuickEditing = quickEditId === row.id;
    switch (columnId) {
      case "card": {
        const imageUrl = row.image_url || row.card_catalog?.image_url || null;
        return (
          <div className="flex min-w-0 items-center gap-2">
            <CardPreview
              imageUrl={imageUrl}
              primaryLabel="Card Image"
              title={row.card_name}
              subtitle={[
                row.game_slug.toUpperCase(),
                row.set_name || null,
                row.card_number ? `#${row.card_number}` : null,
                row.finish || null,
                row.printing || null,
              ]
                .filter(Boolean)
                .join(" · ")}
              wrapTitle={false}
              className="min-w-0 flex-1"
            />
          </div>
        );
      }
      case "sku":
        return (
          <span
            className="block truncate font-mono text-[11px] text-foreground"
            title={row.sku}
          >
            {row.sku}
          </span>
        );
      case "condition":
        return (
          <span className="whitespace-nowrap text-xs">
            {effectiveConditionLabel(row.condition)}
          </span>
        );
      case "quantity":
        if (isQuickEditing) {
          return (
            <Input
              type="number"
              min={row.reserved_quantity}
              aria-label={`Quantity for ${row.sku}`}
              className="ml-auto h-7 w-16 text-right text-xs"
              value={quickForm.quantity}
              onChange={(e) =>
                setQuickForm({ ...quickForm, quantity: e.target.value })
              }
            />
          );
        }
        return (
          <div className="whitespace-nowrap text-right">
            <span className="font-medium tabular-nums">{row.quantity}</span>
            {row.reserved_quantity > 0 && (
              <span className="ml-1 text-[10px] text-muted-foreground">
                ({row.reserved_quantity} res)
              </span>
            )}
          </div>
        );
      case "market_value":
        if (isQuickEditing) {
          return (
            <div className="flex flex-col items-end gap-1">
              <Input
                type="number"
                step="0.01"
                min={0}
                placeholder="Listing price"
                aria-label={`Listing price for ${row.sku}`}
                className="h-7 w-24 text-right text-xs"
                value={quickForm.listing_price}
                onChange={(e) =>
                  setQuickForm({ ...quickForm, listing_price: e.target.value })
                }
              />
              <span className="whitespace-nowrap text-[10px] text-muted-foreground">
                Market:{" "}
                {effectivePrice(row) !== null
                  ? moneyText(effectivePrice(row), row.currency)
                  : PRICE_UNAVAILABLE_LABEL}
              </span>
            </div>
          );
        }
        return (
          <ManualPriceControl
            target="inventory_item"
            itemId={row.id}
            manualPrice={row.manual_price}
            marketPrice={row.market_price}
            legacyPrice={row.estimated_market_value}
            currency={row.currency}
            onSaved={onRefresh}
          />
        );
      case "listing_price":
        return <div className="text-right">{renderListingPriceCell(row)}</div>;
      case "cost_basis":
        if (isQuickEditing) {
          return (
            <Input
              type="number"
              step="0.01"
              min={0}
              placeholder="Cost paid"
              aria-label={`Cost basis for ${row.sku}`}
              className="ml-auto h-7 w-24 text-right text-xs"
              value={quickForm.acquisition_cost}
              onChange={(e) =>
                setQuickForm({
                  ...quickForm,
                  acquisition_cost: e.target.value,
                })
              }
            />
          );
        }
        if (costEditId === row.id) {
          return (
            <div className="flex items-center justify-end gap-1">
              <Input
                type="number"
                step="0.01"
                min={0}
                placeholder="Not set"
                aria-label={`Cost basis for ${row.sku}`}
                className="h-7 w-24 text-right text-xs"
                value={costDraft}
                autoFocus
                disabled={costSavingId === row.id}
                onChange={(e) => setCostDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void saveCostBasisInline(row);
                  } else if (e.key === "Escape") {
                    setCostEditId(null);
                  }
                }}
                onBlur={() => void saveCostBasisInline(row)}
              />
            </div>
          );
        }
        return (
          <button
            type="button"
            onClick={() => {
              setQuickEditId(null);
              setCostEditId(row.id);
              setCostDraft(
                row.acquisition_cost !== null
                  ? String(row.acquisition_cost)
                  : ""
              );
            }}
            title="Click to enter acquisition cost / cost basis"
            className="group/cost inline-flex flex-col items-end rounded px-1.5 py-0.5 -mr-1.5 text-right transition-colors hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {row.acquisition_cost !== null ? (
              (() => {
                const unit = moneyParts(row.acquisition_cost, row.currency);
                const total = moneyParts(
                  Number(row.acquisition_cost) * row.quantity,
                  row.currency
                );
                return (
                  <>
                    <span className="whitespace-nowrap font-medium tabular-nums text-foreground">
                      {unit.text}
                      {unit.converted && unit.fromCurrency && (
                        <FxIndicator from={unit.fromCurrency} to={baseCurrency} />
                      )}
                    </span>
                    {row.quantity > 1 && (
                      <span className="whitespace-nowrap text-[10px] tabular-nums text-muted-foreground">
                        Total: {total.text}
                        {total.converted && total.fromCurrency && (
                          <FxIndicator from={total.fromCurrency} to={baseCurrency} />
                        )}
                      </span>
                    )}
                  </>
                );
              })()
            ) : (
              <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-muted-foreground group-hover/cost:text-foreground">
                Not set
                <Pencil className="h-2.5 w-2.5 opacity-0 group-hover/cost:opacity-100" />
              </span>
            )}
          </button>
        );
      case "location": {
        const allocations =
          row.location_allocations && row.location_allocations.length > 0
            ? row.location_allocations
            : row.location && row.quantity > 0
              ? [
                  {
                    location_id: row.location_id,
                    quantity: row.quantity,
                    location: row.location,
                  },
                ]
              : [];
        if (isQuickEditing) {
          return (
            <Select
              items={locationItems}
              value={quickForm.location_id}
              onValueChange={(v) => {
                if (v) setQuickForm({ ...quickForm, location_id: v });
              }}
            >
              <SelectTrigger
                className="h-7 w-[130px] text-[11px]"
                aria-label={`Location for ${row.sku}`}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Unassigned</SelectItem>
                {locations.map((loc) => (
                  <SelectItem key={loc.id} value={loc.id}>
                    {loc.code} — {loc.path}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          );
        }
        if (allocations.length > 0) {
          return (
            <span
              className="flex flex-wrap items-center gap-1"
              title={allocations
                .map(
                  (alloc) =>
                    `${alloc.location?.code || "Unassigned"}: ${alloc.quantity}`
                )
                .join(" · ")}
            >
              {allocations.slice(0, 2).map((alloc, index) => (
                <span
                  key={`${alloc.location_id ?? "none"}-${index}`}
                  className="inline-flex items-center gap-0.5 whitespace-nowrap rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10px] leading-none"
                >
                  <MapPin className="h-2.5 w-2.5 shrink-0 text-muted-foreground" />
                  {alloc.location?.code || "Unassigned"}
                  <span className="text-muted-foreground">
                    ×{alloc.quantity}
                  </span>
                </span>
              ))}
              {allocations.length > 2 && (
                <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none text-muted-foreground">
                  +{allocations.length - 2}
                </span>
              )}
            </span>
          );
        }
        if (row.location) {
          return (
            <span
              className="inline-flex items-center gap-0.5 whitespace-nowrap rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10px] leading-none"
              title={row.location.path}
            >
              <MapPin className="h-2.5 w-2.5 shrink-0 text-muted-foreground" />
              {row.location.code}
            </span>
          );
        }
        return <span className="text-xs text-muted-foreground">Not set</span>;
      }
      case "status":
        return (
          <span className="inline-flex whitespace-nowrap">
            <StatusBadge status={row.listing_status} />
          </span>
        );
      default:
        return null;
    }
  }

  const rowPadding = layout.density === "comfortable" ? "py-2.5" : "py-1.5";

  return (
    <>
      <Card className="gap-0">
        <CardHeader className="space-y-2.5 pb-3 pt-(--card-spacing)">
          {/* Primary filter bar */}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-12">
            <div className="relative sm:col-span-2 lg:col-span-2">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                className="h-8 pl-8 pr-7 text-xs"
                placeholder="Search SKU, card name, set, card #..."
                aria-label="Search inventory"
                value={filters.q}
                onChange={(e) => updateFilters({ q: e.target.value })}
              />
              {filters.q && (
                <button
                  type="button"
                  onClick={() => updateFilters({ q: "" })}
                  aria-label="Clear search"
                  className="absolute right-2 top-2 rounded-sm text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="lg:col-span-2">
              <Select
                items={gameItems}
                value={filters.game}
                onValueChange={(v) => v && updateFilters({ game: v })}
              >
                <SelectTrigger
                  className="h-8 w-full text-xs"
                  aria-label="Filter by game"
                >
                  <SelectValue placeholder="Game" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Games</SelectItem>
                  {orderedGames.map((g) => (
                    <SelectItem key={g.slug} value={g.slug}>
                      {g.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="lg:col-span-2">
              <Select
                items={STATUS_FILTER_ITEMS}
                value={filters.status}
                onValueChange={(v) => v && updateFilters({ status: v })}
              >
                <SelectTrigger
                  className="h-8 w-full text-xs"
                  aria-label="Filter by listing status"
                >
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(STATUS_FILTER_ITEMS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="lg:col-span-2">
              <Select
                items={locationItems}
                value={filters.locationId}
                onValueChange={(v) => v && updateFilters({ locationId: v })}
              >
                <SelectTrigger
                  className="h-8 w-full text-xs"
                  aria-label="Filter by location"
                >
                  <SelectValue placeholder="Location" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Locations</SelectItem>
                  <SelectItem value="unassigned">Unassigned</SelectItem>
                  {locations.map((loc) => (
                    <SelectItem key={loc.id} value={loc.id}>
                      {loc.code} — {loc.path}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="lg:col-span-2">
              <Select
                items={sortItems}
                value={sort.key}
                onValueChange={(v) => {
                  if (!v) return;
                  const key = v as InventorySortKey;
                  onSortChange({
                    key,
                    direction:
                      sort.key === key ? sort.direction : defaultDirection(key),
                  });
                }}
              >
                <SelectTrigger
                  className="h-8 w-full text-xs"
                  aria-label="Sort inventory"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SORT_OPTIONS.map((option) => (
                    <SelectItem key={option.key} value={option.key}>
                      Sort: {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-1.5 lg:col-span-2 lg:justify-end">
              <Button
                type="button"
                size="sm"
                variant={advancedOpen ? "secondary" : "outline"}
                className="h-8 whitespace-nowrap px-2 text-xs"
                onClick={() => setAdvancedOpen((open) => !open)}
                aria-expanded={advancedOpen}
              >
                <SlidersHorizontal className="mr-1 h-3.5 w-3.5" />
                Advanced
                {advancedFilterCount > 0 && (
                  <span className="ml-1 rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">
                    {advancedFilterCount}
                  </span>
                )}
              </Button>
              <div className="relative" ref={savedViewsRef}>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 whitespace-nowrap px-2 text-xs"
                  aria-haspopup="menu"
                  aria-expanded={savedViewsOpen}
                  onClick={() => setSavedViewsOpen((open) => !open)}
                >
                  <Bookmark className="mr-1 h-3.5 w-3.5" />
                  Saved Views
                  <ChevronDown className="ml-1 h-3 w-3" />
                </Button>
                {savedViewsOpen && (
                  <div
                    role="menu"
                    aria-label="Saved Views"
                    className="animate-soft-panel-in absolute right-0 top-full z-50 mt-1 w-64 rounded-xl border border-border/60 bg-popover p-2 text-popover-foreground shadow-lg"
                  >
                    <p className="px-1 pb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                      Saved Views
                    </p>
                    {savedViews.length > 0 ? (
                      <div className="max-h-48 space-y-0.5 overflow-y-auto">
                        {savedViews.map((view) => {
                          const isActive = matchingSavedView?.id === view.id;
                          return (
                            <div
                              key={view.id}
                              className={`flex items-center justify-between gap-1 rounded-md px-1.5 py-1 hover:bg-accent/50 ${
                                isActive ? "bg-primary/10" : ""
                              }`}
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  onApplyView(view);
                                  setSavedViewsOpen(false);
                                }}
                                className={`min-w-0 flex-1 truncate text-left text-xs font-medium hover:text-primary ${
                                  isActive ? "text-primary" : ""
                                }`}
                                title="Apply saved view"
                              >
                                {view.name}
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteView(view.id)}
                                aria-label={`Delete saved view ${view.name}`}
                                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="px-1.5 pb-1 text-[11px] text-muted-foreground">
                        No saved views yet. Save the current search and filters below.
                      </p>
                    )}
                    <div className="mt-1.5 flex items-center gap-1 border-t pt-1.5">
                      <input
                        value={viewName}
                        onChange={(e) => setViewName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleSaveView();
                          }
                        }}
                        maxLength={40}
                        placeholder="Name this view…"
                        aria-label="Saved view name"
                        className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-[11px] shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={!viewName.trim()}
                        onClick={handleSaveView}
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
                size="icon"
                variant="outline"
                className="h-8 w-8"
                onClick={() => setColumnsOpen(true)}
                aria-label="Customize columns"
                title="Columns & layout"
              >
                <Columns3 className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          {/* Advanced filters panel */}
          {advancedOpen && (
            <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <Label htmlFor="inv-filter-set" className="text-[11px]">
                    Set
                  </Label>
                  <Input
                    id="inv-filter-set"
                    list="inventory-set-options"
                    className="h-8 text-xs"
                    placeholder="e.g. Base Set"
                    value={filters.set}
                    onChange={(e) => updateFilters({ set: e.target.value })}
                  />
                  <datalist id="inventory-set-options">
                    {filterOptions.sets.map((set) => (
                      <option key={set} value={set} />
                    ))}
                  </datalist>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px]">Condition</Label>
                  <Select
                    items={conditionItems}
                    value={filters.condition}
                    onValueChange={(v) => v && updateFilters({ condition: v })}
                  >
                    <SelectTrigger className="h-8 w-full text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(conditionItems).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px]">Marketplace</Label>
                  <Select
                    items={marketplaceItems}
                    value={filters.marketplace}
                    onValueChange={(v) => v && updateFilters({ marketplace: v })}
                  >
                    <SelectTrigger className="h-8 w-full text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(marketplaceItems).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px]">
                    Market value range
                  </Label>
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      aria-label="Minimum market value"
                      placeholder="Min"
                      className="h-8 text-xs"
                      value={filters.priceMin}
                      onChange={(e) => updateFilters({ priceMin: e.target.value })}
                    />
                    <span className="text-xs text-muted-foreground">–</span>
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      aria-label="Maximum market value"
                      placeholder="Max"
                      className="h-8 text-xs"
                      value={filters.priceMax}
                      onChange={(e) => updateFilters({ priceMax: e.target.value })}
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px]">Quantity range</Label>
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      min={0}
                      step="1"
                      aria-label="Minimum quantity"
                      placeholder="Min"
                      className="h-8 text-xs"
                      value={filters.qtyMin}
                      onChange={(e) => updateFilters({ qtyMin: e.target.value })}
                    />
                    <span className="text-xs text-muted-foreground">–</span>
                    <Input
                      type="number"
                      min={0}
                      step="1"
                      aria-label="Maximum quantity"
                      placeholder="Max"
                      className="h-8 text-xs"
                      value={filters.qtyMax}
                      onChange={(e) => updateFilters({ qtyMax: e.target.value })}
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="inv-filter-rarity" className="text-[11px]">
                    Rarity
                  </Label>
                  <Input
                    id="inv-filter-rarity"
                    list="inventory-rarity-options"
                    className="h-8 text-xs"
                    placeholder="e.g. Rare Holo"
                    value={filters.rarity}
                    onChange={(e) => updateFilters({ rarity: e.target.value })}
                  />
                  <datalist id="inventory-rarity-options">
                    {filterOptions.rarities.map((rarity) => (
                      <option key={rarity} value={rarity} />
                    ))}
                  </datalist>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="inv-filter-finish" className="text-[11px]">
                    Finish
                  </Label>
                  <Input
                    id="inv-filter-finish"
                    list="inventory-finish-options"
                    className="h-8 text-xs"
                    placeholder="e.g. holo, foil"
                    value={filters.finish}
                    onChange={(e) => updateFilters({ finish: e.target.value })}
                  />
                  <datalist id="inventory-finish-options">
                    {filterOptions.finishes.map((finish) => (
                      <option key={finish} value={finish} />
                    ))}
                  </datalist>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="inv-filter-printing" className="text-[11px]">
                    Parallel / Printing
                  </Label>
                  <Input
                    id="inv-filter-printing"
                    list="inventory-printing-options"
                    className="h-8 text-xs"
                    placeholder="e.g. 1st Edition"
                    value={filters.printing}
                    onChange={(e) => updateFilters({ printing: e.target.value })}
                  />
                  <datalist id="inventory-printing-options">
                    {filterOptions.printings.map((printing) => (
                      <option key={printing} value={printing} />
                    ))}
                  </datalist>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px]">Date added</Label>
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="date"
                      aria-label="Date added from"
                      className="h-8 text-xs"
                      value={filters.dateFrom}
                      onChange={(e) => updateFilters({ dateFrom: e.target.value })}
                    />
                    <span className="text-xs text-muted-foreground">–</span>
                    <Input
                      type="date"
                      aria-label="Date added to"
                      className="h-8 text-xs"
                      value={filters.dateTo}
                      onChange={(e) => updateFilters({ dateTo: e.target.value })}
                    />
                  </div>
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label className="text-[11px]">Missing data</Label>
                  <div className="flex flex-wrap gap-x-3 gap-y-1">
                    {MISSING_DATA_OPTIONS.map((option) => (
                      <label
                        key={option.value}
                        className="flex cursor-pointer items-center gap-1.5 text-[11px]"
                      >
                        <input
                          type="checkbox"
                          checked={filters.missing.includes(option.value)}
                          onChange={() =>
                            updateFilters({
                              missing: toggleArrayValue<InventoryMissingDataKey>(
                                filters.missing,
                                option.value
                              ),
                            })
                          }
                        />
                        {option.label}
                      </label>
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5 lg:col-span-2">
                  <Label className="text-[11px]">Inventory issues</Label>
                  <div className="flex flex-wrap gap-x-3 gap-y-1">
                    {INVENTORY_ISSUE_OPTIONS.map((option) => (
                      <label
                        key={option.value}
                        className="flex cursor-pointer items-center gap-1.5 text-[11px]"
                      >
                        <input
                          type="checkbox"
                          checked={filters.issues.includes(option.value)}
                          onChange={() =>
                            updateFilters({
                              issues: toggleArrayValue<InventoryIssueKey>(
                                filters.issues,
                                option.value
                              ),
                            })
                          }
                        />
                        {option.label}
                      </label>
                    ))}
                  </div>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="h-7 text-[11px]"
                  onClick={() =>
                    updateFilters({
                      set: "",
                      condition: "all",
                      marketplace: "all",
                      priceMin: "",
                      priceMax: "",
                      qtyMin: "",
                      qtyMax: "",
                      rarity: "",
                      finish: "",
                      printing: "",
                      missing: [],
                      dateFrom: "",
                      dateTo: "",
                      issues: [],
                    })
                  }
                >
                  <RotateCcw className="mr-1 h-3 w-3" />
                  Reset advanced filters
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="h-7 text-[11px]"
                  onClick={() => setAdvancedOpen(false)}
                >
                  Done
                </Button>
              </div>
            </div>
          )}

          {/* Quick filters + saved views */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
              <Filter className="h-3 w-3" />
              Quick
            </span>
            {quickFilters.map((quick) => (
              <button
                key={quick.key}
                type="button"
                onClick={quick.onClick}
                aria-pressed={quick.active}
                className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  quick.active
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                {quick.label}
              </button>
            ))}
            {activeFilters && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="h-6 text-[11px]"
                onClick={clearAllFilters}
              >
                <RotateCcw className="mr-1 h-3 w-3" />
                Clear all filters
              </Button>
            )}
          </div>

          {/* Active filter chips */}
          {activeChips.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {activeChips.map((chip) => (
                <span
                  key={chip.key}
                  className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/5 px-2 py-0.5 text-[11px] text-foreground"
                >
                  {chip.label}
                  <button
                    type="button"
                    onClick={chip.onRemove}
                    aria-label={`Remove filter ${chip.label}`}
                    className="rounded-full p-0.5 hover:bg-muted hover:text-destructive"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </span>
              ))}
              <button
                type="button"
                onClick={clearAllFilters}
                className="text-[11px] font-medium text-primary hover:underline"
              >
                Clear all
              </button>
            </div>
          )}

          {/* Bulk action bar */}
          {selectedIds.size > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium">
                  {selectedIds.size} item(s) selected
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                  Clear selection
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {selectedIds.size >= 2 && (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={onCombine}
                    disabled={bulkBusy}
                  >
                    <GitMerge className="mr-1 h-3 w-3" />
                    Combine Cards
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="outline"
                  onClick={onBulkEdit}
                  disabled={bulkBusy}
                >
                  <PencilLine className="mr-1 h-3 w-3" />
                  Bulk Edit Prices / Fields
                </Button>
                <Select
                  items={bulkMoveItems}
                  onValueChange={(v) => {
                    if (typeof v === "string" && v) void onBulkMove(v);
                  }}
                  disabled={bulkBusy}
                >
                  <SelectTrigger className="h-7 w-48 text-xs">
                    <SelectValue placeholder="Move selected to location..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unassigned">
                      Clear Location (Unassigned)
                    </SelectItem>
                    {locations.map((loc) => (
                      <SelectItem key={loc.id} value={loc.id}>
                        {loc.code} — {loc.path}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  size="xs"
                  variant="outline"
                  nativeButton={false}
                  render={
                    <Link
                      href={
                        selectedIds.size === 1
                          ? `/listings/create?inventoryItemId=${encodeURIComponent(
                              Array.from(selectedIds)[0]
                            )}`
                          : "/listings/create"
                      }
                    />
                  }
                >
                  <Plus className="mr-1 h-3 w-3" />
                  Create Listings
                </Button>
                <Button size="xs" variant="outline" onClick={onExportSelected}>
                  <Download className="mr-1 h-3 w-3" />
                  Export Selected
                </Button>
                <Button
                  size="xs"
                  variant="destructive"
                  onClick={onBulkDelete}
                  disabled={bulkBusy}
                >
                  <Trash2 className="mr-1 h-3 w-3" />
                  Delete Inventory
                </Button>
              </div>
            </div>
          )}
        </CardHeader>

        <CardContent className="p-0">
          {/* Desktop table */}
          <div className="table-scroll hidden max-h-[70vh] overflow-y-auto md:block">
            <table
              className="w-full table-fixed border-separate border-spacing-0 text-xs"
              style={{ minWidth: tableMinWidth }}
            >
              <colgroup>
                <col style={{ width: 72 }} />
                {visibleColumns.map((def) => (
                  <col
                    key={def.id}
                    style={{
                      width: layout.columnWidths[def.id] ?? def.defaultWidth,
                    }}
                  />
                ))}
                <col style={{ width: 52 }} />
              </colgroup>
              <thead className="sticky top-0 z-20 border-y bg-muted/95 text-[11px] text-muted-foreground backdrop-blur">
                <tr>
                  <th className="border-b bg-muted/95 px-2 py-2 text-left">
                    <div className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={toggleSelectAll}
                        aria-label="Select all inventory items on this page"
                      />
                    </div>
                  </th>
                  {visibleColumns.map((def) => {
                    const isSorted = sort.key === def.sortKey;
                    return (
                      <th
                        key={def.id}
                        scope="col"
                        aria-sort={
                          isSorted
                            ? sort.direction === "asc"
                              ? "ascending"
                              : "descending"
                            : "none"
                        }
                        className={`group relative select-none border-b bg-muted/95 px-2 py-2 font-medium ${
                          def.align === "right" ? "text-right" : "text-left"
                        }`}
                      >
                        {def.sortKey ? (
                          <button
                            type="button"
                            onClick={() => toggleSort(def.sortKey!)}
                            className={`inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-sm hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                              def.align === "right" ? "flex-row-reverse" : ""
                            }`}
                            title={`Sort by ${def.label}`}
                          >
                            <span className="truncate">{def.label}</span>
                            {isSorted ? (
                              sort.direction === "asc" ? (
                                <ArrowUp className="h-3 w-3 shrink-0" />
                              ) : (
                                <ArrowDown className="h-3 w-3 shrink-0" />
                              )
                            ) : (
                              <ArrowUpDown className="h-3 w-3 shrink-0 opacity-40 group-hover:opacity-70" />
                            )}
                          </button>
                        ) : (
                          <span className="whitespace-nowrap">{def.label}</span>
                        )}
                        <span
                          role="separator"
                          aria-orientation="vertical"
                          aria-label={`Resize ${def.label} column`}
                          onPointerDown={(e) => startResize(e, def.id)}
                          className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize touch-none select-none hover:bg-primary/40"
                        />
                      </th>
                    );
                  })}
                  <th className="border-b bg-muted/95 px-2 py-2 text-right">
                    <span className="sr-only">Actions</span>
                    <MoreHorizontal className="ml-auto h-3.5 w-3.5" />
                  </th>
                </tr>
              </thead>
              <tbody>
                {loading && items.length === 0 ? (
                  <tr>
                    <td
                      colSpan={visibleColumns.length + 2}
                      className="py-10 text-center"
                    >
                      <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <TableEmptyRow
                    colSpan={visibleColumns.length + 2}
                    icon={<Search className="h-4 w-4" />}
                    title="No inventory records match this view"
                    description="Adjust your search or filters to see more stock."
                    action={
                      activeFilters ? (
                        <Button size="xs" variant="outline" onClick={clearAllFilters}>
                          <RotateCcw className="mr-1 h-3 w-3" />
                          Clear filters
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  items.map((row) => {
                    const isExpanded = expandedIds.has(row.id);
                    return (
                      <Fragment key={row.id}>
                        <tr
                          className={`group/row align-middle transition-colors hover:bg-muted/30 ${
                            selectedIds.has(row.id) ? "bg-primary/5" : ""
                          }`}
                        >
                          <td className={`px-2 ${rowPadding} align-middle`}>
                            <div className="flex items-center gap-0.5">
                              <input
                                type="checkbox"
                                checked={selectedIds.has(row.id)}
                                onChange={() => toggleSelected(row.id)}
                                aria-label={`Select ${row.sku}`}
                              />
                              <button
                                type="button"
                                onClick={() => onToggleExpanded(row.id)}
                                className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                aria-label={
                                  isExpanded
                                    ? `Hide locations and marketplace details for ${row.sku}`
                                    : `Show locations and marketplace details for ${row.sku}`
                                }
                                aria-expanded={isExpanded}
                              >
                                {isExpanded ? (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </td>
                          {visibleColumns.map((def) => (
                            <td
                              key={def.id}
                              className={`overflow-hidden px-2 ${rowPadding} align-middle ${
                                def.align === "right" ? "text-right" : "text-left"
                              }`}
                            >
                              {renderCell(def.id, row)}
                            </td>
                          ))}
                          <td className={`px-2 ${rowPadding} text-right align-middle`}>
                            {renderActionsCell(row)}
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr className="bg-muted/10">
                            <td
                              colSpan={visibleColumns.length + 2}
                              className="border-b px-4 py-3"
                            >
                              {renderExpandedDetails(row)}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile simplified layout */}
          <div className="divide-y md:hidden">
            {loading && items.length === 0 ? (
              <div className="py-10 text-center">
                <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : items.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-muted-foreground">
                <p className="font-medium text-foreground">
                  No inventory records match this view
                </p>
                <p className="mt-1">Adjust your search or filters to see more stock.</p>
                {activeFilters && (
                  <Button
                    size="xs"
                    variant="outline"
                    className="mt-3"
                    onClick={clearAllFilters}
                  >
                    <RotateCcw className="mr-1 h-3 w-3" />
                    Clear filters
                  </Button>
                )}
              </div>
            ) : (
              items.map((row) => {
                const isExpanded = expandedIds.has(row.id);
                const imageUrl =
                  row.image_url || row.card_catalog?.image_url || null;
                return (
                  <div
                    key={row.id}
                    className={`space-y-2 px-3 py-3 ${
                      selectedIds.has(row.id) ? "bg-primary/5" : ""
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={selectedIds.has(row.id)}
                        onChange={() => toggleSelected(row.id)}
                        aria-label={`Select ${row.sku}`}
                      />
                      {imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={imageUrl}
                          alt={row.card_name}
                          className="h-12 w-9 shrink-0 rounded border object-cover"
                        />
                      ) : (
                        <div className="flex h-12 w-9 shrink-0 items-center justify-center rounded border bg-muted/70 text-muted-foreground">
                          <ImageOff className="h-4 w-4" aria-hidden="true" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold" title={row.card_name}>
                          {row.card_name}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {[
                            row.game_slug.toUpperCase(),
                            row.set_name || null,
                            row.card_number ? `#${row.card_number}` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        <p className="truncate font-mono text-[11px] text-muted-foreground">
                          {row.sku} · {effectiveConditionLabel(row.condition)}
                        </p>
                      </div>
                      {renderActionsCell(row, true)}
                    </div>
                    <div className="grid grid-cols-3 gap-2 pl-5 text-[11px]">
                      <div>
                        <p className="text-muted-foreground">Qty</p>
                        <p className="whitespace-nowrap font-medium tabular-nums">
                          {row.quantity}
                          {row.reserved_quantity > 0
                            ? ` (${row.reserved_quantity} res)`
                            : ""}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-muted-foreground">Listing price</p>
                        <p className="whitespace-nowrap font-medium tabular-nums">
                          {getListingPriceSummary(row).source === "none"
                            ? "Not set"
                            : getListingPriceSummary(row)
                                .entries.map((entry) => {
                                  const min = moneyParts(entry.min, entry.currency);
                                  const max = moneyParts(entry.max, entry.currency);
                                  return entry.min === entry.max
                                    ? min.text
                                    : `${min.text} – ${max.text}`;
                                })
                                .join(" · ")}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-muted-foreground">Market / Cost</p>
                        <p className="whitespace-nowrap tabular-nums">
                          {effectivePrice(row) !== null
                            ? moneyText(effectivePrice(row), row.currency)
                            : PRICE_UNAVAILABLE_LABEL}
                        </p>
                        <p className="whitespace-nowrap tabular-nums text-muted-foreground">
                          {moneyText(row.acquisition_cost, row.currency)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between pl-5">
                      <StatusBadge status={row.listing_status} />
                      <button
                        type="button"
                        onClick={() => onToggleExpanded(row.id)}
                        aria-expanded={isExpanded}
                        className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        {isExpanded ? "Hide details" : "Details"}
                        {isExpanded ? (
                          <ChevronDown className="h-3 w-3" />
                        ) : (
                          <ChevronRight className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                    {isExpanded && (
                      <div className="pt-1">{renderExpandedDetails(row)}</div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between border-t px-4 py-3 text-xs text-muted-foreground">
            <span>
              Page {page} of {totalPages} ({totalCount} total)
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                size="xs"
                variant="outline"
                disabled={page <= 1}
                onClick={() => onPageChange(Math.max(1, page - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => onPageChange(Math.min(totalPages, page + 1))}
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Customize columns dialog */}
      <Dialog open={columnsOpen} onOpenChange={setColumnsOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Customize inventory table</DialogTitle>
            <DialogDescription>
              Show, hide, or reorder columns, change density, and reset the
              layout. Preferences are saved for your user.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs">Density</Label>
              <div className="flex gap-1.5">
                {(["compact", "comfortable"] as const).map((density) => (
                  <Button
                    key={density}
                    type="button"
                    size="xs"
                    variant={
                      layout.density === density ? "default" : "outline"
                    }
                    onClick={() =>
                      setLayout((prev) => ({ ...prev, density }))
                    }
                  >
                    {density === "compact" ? "Compact" : "Comfortable"}
                  </Button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Columns</Label>
              <ul className="space-y-1">
                {layout.columnOrder.map((id, index) => {
                  const def = getInventoryColumnDef(id);
                  const visible = layout.visibleColumns.includes(id);
                  return (
                    <li
                      key={id}
                      className="flex items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-xs"
                    >
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={visible}
                          disabled={!def.hideable}
                          onChange={() => toggleColumnVisibility(id)}
                        />
                        {def.label}
                      </label>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          disabled={index === 0}
                          aria-label={`Move ${def.label} up`}
                          onClick={() => moveColumn(id, -1)}
                        >
                          <ArrowUp className="h-3 w-3" />
                        </Button>
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          disabled={index === layout.columnOrder.length - 1}
                          aria-label={`Move ${def.label} down`}
                          onClick={() => moveColumn(id, 1)}
                        >
                          <ArrowDown className="h-3 w-3" />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={resetLayout}
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              Reset to default layout
            </Button>
            <Button type="button" onClick={() => setColumnsOpen(false)}>
              <Check className="mr-1.5 h-3.5 w-3.5" />
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </>
  );
}
