"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ChevronDown,
  CircleDollarSign,
  Download,
  History,
  Layers,
  Loader2,
  MapPin,
  Plus,
  ScanLine,
  Upload,
} from "lucide-react";
import {
  CURRENCY_OPTIONS,
  getDefaultGamePreference,
  orderGamesByPreference,
  type UserPreferences,
} from "@/lib/settings/preferences";
import { exportInventoryToCsv } from "@/lib/inventory/csv";
import { CsvImportDialog } from "@/components/inventory/csv-import-dialog";
import { CombineCardsDialog } from "@/components/inventory/combine-cards-dialog";
import { DuplicateManagementView } from "@/components/inventory/duplicate-management-view";
import { BulkEditDialog } from "@/components/inventory/bulk-edit-dialog";
import {
  DeleteInventoryDialog,
  type DeleteInventoryResult,
} from "@/components/inventory/delete-inventory-dialog";
import { LocationBreakdownDialog } from "@/components/inventory/location-breakdown-dialog";
import { ActivityHistoryDialog } from "@/components/inventory/activity-history-dialog";
import { InventoryBrowser } from "@/components/inventory/inventory-browser";
import {
  buildInventorySearchParams,
  DEFAULT_INVENTORY_FILTERS,
  DEFAULT_INVENTORY_LAYOUT,
  DEFAULT_INVENTORY_SORT,
  normalizeInventoryTableLayout,
  normalizePersistedInventoryState,
  type InventoryFilterOptions,
  type InventoryFilterState,
  type InventoryMissingDataKey,
  type InventorySortState,
  type InventoryTableLayout,
  type SavedInventoryView,
} from "@/lib/inventory/table";
import { PageHeader } from "@/components/shared/page-header";
import { MetricCard } from "@/components/shared/metric-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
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
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatWorkspaceMoney, normalizeCurrency } from "@/lib/pricing/currency";

interface LocationOption {
  id: string;
  code: string;
  path: string;
}

interface InventoryRow {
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

interface MovementRow {
  id: string;
  quantity_delta: number;
  movement_type: string;
  notes: string | null;
  created_at: string;
  from_location: { code: string; path: string } | null;
  to_location: { code: string; path: string } | null;
}

interface InventoryWorkspaceProps {
  locations: LocationOption[];
  businessName: string;
  baseCurrency: string;
  preferences: UserPreferences;
  userId?: string;
  initialDuplicatesOpen?: boolean;
  initialSearch?: string;
  initialMissing?: InventoryMissingDataKey[];
}

interface InventorySummary {
  totalSkus: number;
  totalUnits: number;
  costBasisValue: number;
  missingCostBasisUnits: number;
  estimatedValue: number;
  estimatedMarketValue: number;
  unpricedUnits: number;
  unassignedSkus: number;
  listedSkus: number;
  valueCurrency: string;
}

/** Subtle FX marker for text-only contexts (for example metric subtext). */
function fxMarker(sourceCurrency: string, workspaceCurrency: string): string {
  return normalizeCurrency(sourceCurrency) === normalizeCurrency(workspaceCurrency)
    ? ""
    : ` ≈${normalizeCurrency(sourceCurrency)}`;
}

const CONDITION_ITEMS: Record<string, string> = {
  near_mint: "Near Mint",
  lightly_played: "Lightly Played",
  moderately_played: "Moderately Played",
  heavily_played: "Heavily Played",
  damaged: "Damaged",
};


export function InventoryWorkspace({
  locations,
  businessName,
  baseCurrency,
  preferences,
  userId = "anonymous",
  initialDuplicatesOpen = false,
  initialSearch = "",
  initialMissing = [],
}: InventoryWorkspaceProps) {
  const orderedGames = orderGamesByPreference(preferences.preferredGames);
  const gameItems = useMemo<Record<string, string>>(
    () => ({
      all: "All Games",
      ...Object.fromEntries(orderedGames.map((g) => [g.slug, g.name])),
    }),
    [orderedGames]
  );
  const preferredLocationId =
    preferences.defaultInventoryLocationId &&
    locations.some((loc) => loc.id === preferences.defaultInventoryLocationId)
      ? preferences.defaultInventoryLocationId
      : "none";
  const defaultFormGame = (() => {
    const preferred = getDefaultGamePreference(preferences);
    if (preferred !== "auto") return preferred;
    if (preferences.preferredGames.length > 0)
      return preferences.preferredGames[0];
    return "pokemon";
  })();
  const [items, setItems] = useState<InventoryRow[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [summary, setSummary] = useState<InventorySummary | null>(null);
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [loading, setLoading] = useState(true);

  // Filters, sorting, and table layout (persisted per user + workspace)
  const storageKey = `deckledger:inventory-table:v2:${userId}:${businessName}`;
  const legacyViewsKey = `deckledger:inventory-views:${businessName}`;
  const [filters, setFilters] = useState<InventoryFilterState>(() => ({
    ...DEFAULT_INVENTORY_FILTERS,
    q: initialSearch,
    missing: [...initialMissing],
  }));
  const [sort, setSort] = useState<InventorySortState>(DEFAULT_INVENTORY_SORT);
  const [layout, setLayout] = useState<InventoryTableLayout>(
    DEFAULT_INVENTORY_LAYOUT
  );
  const [savedViews, setSavedViews] = useState<SavedInventoryView[]>([]);
  const [filterOptions, setFilterOptions] = useState<InventoryFilterOptions>({
    marketplaces: [],
    conditions: [],
    sets: [],
    rarities: [],
    finishes: [],
    printings: [],
  });
  const [prefsReady, setPrefsReady] = useState(false);

  // Selection & alerts
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [mergeItemIds, setMergeItemIds] = useState<string[]>([]);
  const [duplicatesOpen, setDuplicatesOpen] = useState(initialDuplicatesOpen);
  const [duplicatesRefresh, setDuplicatesRefresh] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Dialogs
  const [importOpen, setImportOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [editItem, setEditItem] = useState<InventoryRow | null>(null);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [locationDialogItem, setLocationDialogItem] = useState<InventoryRow | null>(null);
  const [historyItem, setHistoryItem] = useState<InventoryRow | null>(null);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [loadingMovements, setLoadingMovements] = useState(false);

  // Add card form (starts from the user's inventory preferences)
  const [addForm, setAddForm] = useState({
    card_name: "",
    game_slug: defaultFormGame,
    set_name: "",
    card_number: "",
    rarity: "",
    finish: "",
    condition: preferences.defaultCondition,
    quantity: "1",
    acquisition_cost: "",
    estimated_market_value: "",
    listing_price: "",
    location_id: preferredLocationId,
    currency: preferences.defaultCurrency || baseCurrency,
  });
  const [saving, setSaving] = useState(false);

  // Edit form
  const [editForm, setEditForm] = useState({
    quantity: "0",
    listing_price: "",
    acquisition_cost: "",
    condition: "near_mint",
    location_id: "none",
    notes: "",
  });

  const queryString = useMemo(
    () =>
      buildInventorySearchParams({ filters, sort, page, pageSize }).toString(),
    [filters, sort, page]
  );

  const fetchInventory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/inventory?${queryString}`);
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Failed to load inventory.");
        return;
      }
      setItems(json.items ?? []);
      setTotalCount(json.totalCount ?? 0);
      if (json.summary) setSummary(json.summary);
      if (json.filterOptions) setFilterOptions(json.filterOptions);
    } catch {
      setError("Network error while loading inventory.");
    } finally {
      setLoading(false);
    }
  }, [queryString]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const res = await fetch(`/api/inventory?${queryString}`);
      const json = await res.json().catch(() => ({}));
      if (cancelled) return;
      if (!res.ok) {
        setError(json.error || "Failed to load inventory.");
        setLoading(false);
        return;
      }
      setItems(json.items ?? []);
      setTotalCount(json.totalCount ?? 0);
      if (json.summary) setSummary(json.summary);
      if (json.filterOptions) setFilterOptions(json.filterOptions);
      setLoading(false);
    };
    run().catch(() => {
      if (!cancelled) {
        setError("Network error while loading inventory.");
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [queryString]);

  // Load persisted filters, sort, layout, saved views, and legacy saved views.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      let legacyViews: SavedInventoryView[] = [];
      try {
        const raw = window.localStorage.getItem(storageKey);
        if (raw) {
          const persisted = normalizePersistedInventoryState(JSON.parse(raw));
          if (!initialSearch && initialMissing.length === 0) setFilters(persisted.filters);
          setSort(persisted.sort);
          setLayout(persisted.layout);
          if (persisted.savedViews.length > 0) setSavedViews(persisted.savedViews);
        }
        const legacyRaw = window.localStorage.getItem(legacyViewsKey);
        if (legacyRaw) {
          const parsed = JSON.parse(legacyRaw) as Array<{
            id?: string;
            name?: string;
            q?: string;
            game?: string;
            status?: string;
            locationFilter?: string;
            sort?: string;
          }>;
          if (Array.isArray(parsed)) {
            legacyViews = parsed
              .filter((v) => v && typeof v.name === "string")
              .map((v, index) => {
                const legacySort = String(v.sort ?? "newest");
                return {
                  id: v.id || `legacy-${index}`,
                  name: String(v.name),
                  filters: {
                    ...DEFAULT_INVENTORY_FILTERS,
                    q: String(v.q ?? ""),
                    game: String(v.game ?? "all"),
                    status: String(v.status ?? "all"),
                    locationId: String(v.locationFilter ?? "all"),
                  },
                  sort:
                    legacySort === "newest"
                      ? { key: "date_added" as const, direction: "desc" as const }
                      : legacySort === "name"
                        ? { key: "name" as const, direction: "asc" as const }
                        : legacySort === "qty_desc"
                          ? { key: "quantity" as const, direction: "desc" as const }
                          : legacySort === "price_desc"
                            ? { key: "market_value" as const, direction: "desc" as const }
                            : { key: "date_added" as const, direction: "desc" as const },
                  layout: DEFAULT_INVENTORY_LAYOUT,
                } satisfies SavedInventoryView;
              });
            if (legacyViews.length > 0) {
              setSavedViews((prev) => {
                const names = new Set(prev.map((v) => v.name.toLowerCase()));
                return [...prev, ...legacyViews.filter((v) => !names.has(v.name.toLowerCase()))];
              });
            }
          }
        }
      } catch {
        // Ignore unavailable or malformed local storage.
      }
      setPrefsReady(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [storageKey, legacyViewsKey, initialSearch, initialMissing.length]);

  // Persist preferences and saved views per user + workspace.
  useEffect(() => {
    if (!prefsReady) return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          storageKey,
          JSON.stringify({ filters, sort, layout, savedViews })
        );
      } catch {
        // Ignore local storage failures; preferences remain in memory.
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [prefsReady, storageKey, filters, sort, layout, savedViews]);

  useEffect(() => {
    if (!info) return;
    const timer = window.setTimeout(() => setInfo(null), 4500);
    return () => window.clearTimeout(timer);
  }, [info]);

  async function handleAddCard(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          card_name: addForm.card_name,
          game_slug: addForm.game_slug,
          set_name: addForm.set_name || null,
          card_number: addForm.card_number || null,
          rarity: addForm.rarity || null,
          finish: addForm.finish || null,
          condition: addForm.condition,
          quantity: Math.max(0, Number(addForm.quantity) || 0),
          acquisition_cost: addForm.acquisition_cost
            ? Number(addForm.acquisition_cost)
            : null,
          estimated_market_value: addForm.estimated_market_value
            ? Number(addForm.estimated_market_value)
            : null,
          listing_price: addForm.listing_price
            ? Number(addForm.listing_price)
            : null,
          currency: addForm.currency || baseCurrency,
          location_id:
            addForm.location_id === "none" ? null : addForm.location_id,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Failed to add inventory item.");
        return;
      }
      setAddOpen(false);
      setAddForm((prev) => ({
        ...prev,
        card_name: "",
        set_name: "",
        card_number: "",
        quantity: "1",
      }));
      setInfo(`Added "${json.item.card_name}" (SKU: ${json.item.sku}).`);
      await fetchInventory();
    } finally {
      setSaving(false);
    }
  }

  async function openEditDialog(row: InventoryRow) {
    setEditItem(row);
    setEditForm({
      quantity: String(row.quantity),
      listing_price:
        row.listing_price !== null ? String(row.listing_price) : "",
      acquisition_cost:
        row.acquisition_cost !== null ? String(row.acquisition_cost) : "",
      condition: row.condition,
      location_id: row.location_id || "none",
      notes: "",
    });
    setLoadingMovements(true);
    try {
      const res = await fetch(`/api/inventory/${row.id}`);
      if (res.ok) {
        const json = await res.json();
        setMovements(json.movements ?? []);
      }
    } finally {
      setLoadingMovements(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editItem) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/inventory/${editItem.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quantity: Math.max(0, Number(editForm.quantity) || 0),
          listing_price: editForm.listing_price
            ? Number(editForm.listing_price)
            : null,
          acquisition_cost: editForm.acquisition_cost
            ? Number(editForm.acquisition_cost)
            : null,
          condition: editForm.condition,
          location_id:
            editForm.location_id === "none" ? null : editForm.location_id,
          notes: editForm.notes.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not update item.");
        return;
      }
      setEditItem(null);
      setInfo(`Updated SKU ${editItem.sku}.`);
      await fetchInventory();
    } finally {
      setSaving(false);
    }
  }

  async function handleBulkDelete(result: DeleteInventoryResult) {
    setDeleteOpen(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of result.deletedIds) next.delete(id);
      return next;
    });
    const deletedText = `Deleted ${result.deletedCount} item(s) from inventory${
      result.listingsEnded > 0
        ? ` and took down ${result.listingsEnded} marketplace listing(s)`
        : ""
    }.`;
    if (result.failed.length > 0) {
      const failedText = result.failed
        .map((f) => `${f.sku || "Item"}: ${f.error}`)
        .join(" · ");
      setInfo(`${deletedText}`);
      setError(`Some items were not deleted. ${failedText}`);
    } else {
      setError(null);
      setInfo(deletedText);
    }
    await fetchInventory();
  }

  async function handleBulkMove(targetLocationId: string) {
    if (selectedIds.size === 0) return;
    setBulkBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/inventory/bulk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemIds: Array.from(selectedIds),
          targetLocationId:
            targetLocationId === "unassigned" ? null : targetLocationId,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Bulk move failed.");
        return;
      }
      setSelectedIds(new Set());
      setInfo(`Moved ${json.movedCount} item(s) to new location.`);
      await fetchInventory();
    } finally {
      setBulkBusy(false);
    }
  }

  function toggleExpandedRow(itemId: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }

  function handleCardsCombined(result: {
    canonicalInventoryItemId: string;
    combinedQuantity: number;
    groupsCombined?: number;
    duplicateRequest?: boolean;
    sync?: {
      ok: boolean;
      queued: number;
      completed: number;
      failed: number;
      error?: string;
    };
  }) {
    setMergeItemIds([]);
    setSelectedIds(new Set());
    setError(null);
    setInfo(
      result.groupsCombined && result.groupsCombined > 1
        ? `Combined ${result.groupsCombined} duplicate groups successfully.`
        : "Cards combined successfully."
    );
    setDuplicatesRefresh((value) => value + 1);
    if (result.sync && !result.sync.ok) {
      setError(
        `Cards combined, but marketplace synchronization needs attention: ${
          result.sync.error ||
          "one or more marketplace quantity updates failed. Retry from marketplace Sync Activity."
        }`
      );
    }
    void fetchInventory();
  }

  async function handleExportCsv(mode: "selected" | "all") {
    let targetRows = items;
    if (mode === "selected") {
      targetRows = items.filter((i) => selectedIds.has(i.id));
    } else {
      const res = await fetch("/api/inventory?page=1&pageSize=100");
      if (res.ok) {
        const json = await res.json();
        targetRows = json.items ?? items;
      }
    }

    const csv = exportInventoryToCsv(
      targetRows.map((r) => ({
        sku: r.sku,
        game_slug: r.game_slug,
        card_name: r.card_name,
        set_name: r.set_name,
        card_number: r.card_number,
        language: r.language,
        rarity: r.rarity,
        finish: r.finish,
        condition: r.condition,
        quantity: r.quantity,
        acquisition_cost: r.acquisition_cost,
        estimated_market_value: r.estimated_market_value,
        listing_price: r.listing_price,
        currency: r.currency,
        location_code: r.location?.code ?? "",
      }))
    );

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `deckledger-inventory-${mode}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const locationItems = useMemo<Record<string, string>>(
    () => ({
      all: "All Locations",
      unassigned: "Unassigned",
      none: "Unassigned",
      ...Object.fromEntries(locations.map((loc) => [loc.id, `${loc.code} — ${loc.path}`])),
    }),
    [locations]
  );
  function handleFiltersChange(next: InventoryFilterState) {
    setFilters(next);
    setPage(1);
  }

  function handleSortChange(next: InventorySortState) {
    setSort(next);
    setPage(1);
  }

  function handleSaveView(name: string) {
    const view: SavedInventoryView = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      filters,
      sort,
      layout,
    };
    setSavedViews((prev) => [
      ...prev.filter((v) => v.name.toLowerCase() !== name.toLowerCase()),
      view,
    ]);
    setInfo(`Saved view "${name}".`);
  }

  function handleApplyView(view: SavedInventoryView) {
    setFilters({ ...DEFAULT_INVENTORY_FILTERS, ...view.filters });
    setSort(view.sort);
    if (view.layout) setLayout(normalizeInventoryTableLayout(view.layout));
    setPage(1);
  }

  function handleDeleteView(id: string) {
    setSavedViews((prev) => prev.filter((v) => v.id !== id));
  }

  const isEmptyInventory = !loading && summary !== null && summary.totalSkus === 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inventory"
        description={`${businessName} · ${totalCount.toLocaleString()} SKU record(s) with movement audit ledger and CSV import/export.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Inventory" },
        ]}
        actions={
          !isEmptyInventory ? (
            <div className="flex flex-wrap gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button size="sm" variant="outline" className="h-9">
                      <Upload className="mr-1.5 h-3.5 w-3.5" />
                      Import / Export
                      <ChevronDown className="ml-1 h-3 w-3" />
                    </Button>
                  }
                />
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem onClick={() => setImportOpen(true)}>
                    <Upload className="h-3.5 w-3.5" />
                    Import Inventory
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={totalCount === 0}
                    onClick={() => void handleExportCsv("all")}
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export CSV
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                size="sm"
                variant="outline"
                className="h-9"
                nativeButton={false}
                render={<Link href="/listings/studio" />}
              >
                <Layers className="mr-1.5 h-3.5 w-3.5" />
                Listing Studio
              </Button>
              <Button size="sm" className="h-9" onClick={() => setAddOpen(true)}>
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                Add Card
              </Button>
            </div>
          ) : undefined
        }
      />

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
      {info && (
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription className="text-xs">{info}</AlertDescription>
        </Alert>
      )}

      {duplicatesOpen ? (
        <DuplicateManagementView
          locations={locations}
          refreshToken={duplicatesRefresh}
          onBack={() => setDuplicatesOpen(false)}
          onReviewCombine={(ids) => setMergeItemIds(ids)}
          onInventoryChanged={async () => {
            await fetchInventory();
          }}
        />
      ) : (
      <>
      {!isEmptyInventory && summary && (
        <section aria-label="Inventory summary" className="grid grid-cols-2 gap-2.5 xl:grid-cols-4">
          <MetricCard
            compact
            label="Total SKUs"
            value={summary.totalSkus.toLocaleString()}
            subtext={`${summary.listedSkus.toLocaleString()} listed or partially listed`}
            icon={<Layers className="h-3.5 w-3.5" />}
          />
          <MetricCard
            compact
            label="Units in Stock"
            value={summary.totalUnits.toLocaleString()}
            subtext="Total quantity on hand"
            icon={<Boxes className="h-3.5 w-3.5" />}
            tone="accent"
          />
          <MetricCard
            compact
            label="Inventory Value (Cost Basis)"
            value={
              formatWorkspaceMoney(
                summary.costBasisValue ?? summary.estimatedValue,
                { workspaceCurrency: baseCurrency, sourceCurrency: summary.valueCurrency }
              ).text
            }
            subtext={
              `${
                summary.missingCostBasisUnits > 0
                  ? `${summary.missingCostBasisUnits.toLocaleString()} unit(s) missing cost · `
                  : `Total paid · `
              }Est. mkt ${
                formatWorkspaceMoney(summary.estimatedMarketValue ?? 0, {
                  workspaceCurrency: baseCurrency,
                  sourceCurrency: summary.valueCurrency,
                }).text
              }${fxMarker(summary.valueCurrency, baseCurrency)}${
                summary.unpricedUnits > 0
                  ? ` (excludes ${summary.unpricedUnits.toLocaleString()} unpriced card${summary.unpricedUnits === 1 ? "" : "s"})`
                  : ""
              }`
            }
            icon={<CircleDollarSign className="h-3.5 w-3.5" />}
            tone="success"
          />
          <MetricCard
            compact
            label="Unassigned Locations"
            value={summary.unassignedSkus.toLocaleString()}
            subtext={
              summary.unassignedSkus > 0
                ? "SKUs without a storage location"
                : "All SKUs have a location"
            }
            icon={<MapPin className="h-3.5 w-3.5" />}
            tone={summary.unassignedSkus > 0 ? "warning" : "default"}
          />
        </section>
      )}

      {isEmptyInventory ? (
        <Card>
          <CardContent className="p-6 sm:p-10">
            <div className="mx-auto max-w-lg text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Layers className="h-6 w-6" />
              </div>
              <h3 className="text-lg font-semibold tracking-tight">
                Your inventory is ready.
              </h3>
              <p className="mx-auto mt-1.5 max-w-md text-xs text-muted-foreground sm:text-sm">
                Bring in your existing stock or capture cards with your phone. Every
                item gets a unique SKU and logged movement history.
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" onClick={() => setImportOpen(true)}>
                  <Upload className="mr-1.5 h-4 w-4" />
                  Import Inventory
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  nativeButton={false}
                  render={<Link href="/scanning" />}
                >
                  <ScanLine className="mr-1.5 h-4 w-4" />
                  Start Scanning
                </Button>
                <Button size="sm" variant="outline" onClick={() => setAddOpen(true)}>
                  <Plus className="mr-1.5 h-4 w-4" />
                  Add Card
                </Button>
              </div>
              <p className="mt-4 text-[11px] text-muted-foreground">
                CSV imports keep location codes, quantities, pricing, and movement
                records in sync. Unverified scans are never added automatically.
              </p>
            </div>
          </CardContent>
        </Card>
      ) : (
      <InventoryBrowser
        items={items}
        loading={loading}
        totalCount={totalCount}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        locations={locations}
        gameItems={gameItems}
        orderedGames={orderedGames}
        filters={filters}
        onFiltersChange={handleFiltersChange}
        sort={sort}
        onSortChange={handleSortChange}
        layout={layout}
        setLayout={setLayout}
        baseCurrency={baseCurrency}
        savedViews={savedViews}
        onSaveView={handleSaveView}
        onApplyView={handleApplyView}
        onDeleteView={handleDeleteView}
        selectedIds={selectedIds}
        setSelectedIds={setSelectedIds}
        expandedIds={expandedIds}
        onToggleExpanded={toggleExpandedRow}
        filterOptions={filterOptions}
        onRefresh={fetchInventory}
        onManage={(row) => void openEditDialog(row)}
        onLocations={setLocationDialogItem}
        onHistory={setHistoryItem}
        onBulkEdit={() => setBulkEditOpen(true)}
        onBulkDelete={() => setDeleteOpen(true)}
        onCombine={() => setMergeItemIds(Array.from(selectedIds))}
        onBulkMove={(locationId) => void handleBulkMove(locationId)}
        onExportSelected={() => void handleExportCsv("selected")}
        bulkBusy={bulkBusy}
        onError={setError}
        onInfo={setInfo}
      />
      )}
      </>
      )}

      {/* Add Card Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add Inventory Record</DialogTitle>
            <DialogDescription>
              A unique SKU is generated automatically and stock entry is logged
              in the movement ledger.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAddCard} className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Card Name</Label>
                <Input
                  required
                  className="h-8 text-xs"
                  value={addForm.card_name}
                  onChange={(e) =>
                    setAddForm({ ...addForm, card_name: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Game</Label>
                <Select
                  items={gameItems}
                  value={addForm.game_slug}
                  onValueChange={(v) => {
                    if (v) setAddForm({ ...addForm, game_slug: v });
                  }}
                >
                  <SelectTrigger className="h-8 text-xs w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {orderedGames.map((g) => (
                      <SelectItem key={g.slug} value={g.slug}>
                        {g.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Set</Label>
                <Input
                  className="h-8 text-xs"
                  value={addForm.set_name}
                  onChange={(e) =>
                    setAddForm({ ...addForm, set_name: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Card #</Label>
                <Input
                  className="h-8 text-xs"
                  value={addForm.card_number}
                  onChange={(e) =>
                    setAddForm({ ...addForm, card_number: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Quantity</Label>
                <Input
                  type="number"
                  min={0}
                  required
                  className="h-8 text-xs"
                  value={addForm.quantity}
                  onChange={(e) =>
                    setAddForm({ ...addForm, quantity: e.target.value })
                  }
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Condition</Label>
                <Select
                  items={CONDITION_ITEMS}
                  value={addForm.condition}
                  onValueChange={(v) => {
                    if (v) setAddForm({ ...addForm, condition: v });
                  }}
                >
                  <SelectTrigger className="h-8 text-xs w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="near_mint">Near Mint</SelectItem>
                    <SelectItem value="lightly_played">
                      Lightly Played
                    </SelectItem>
                    <SelectItem value="moderately_played">
                      Moderately Played
                    </SelectItem>
                    <SelectItem value="heavily_played">
                      Heavily Played
                    </SelectItem>
                    <SelectItem value="damaged">Damaged</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Location</Label>
                <Select
                  items={locationItems}
                  value={addForm.location_id}
                  onValueChange={(v) => {
                    if (v) setAddForm({ ...addForm, location_id: v });
                  }}
                >
                  <SelectTrigger className="h-8 text-xs w-full">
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
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Currency</Label>
                <Select
                  items={Object.fromEntries(
                    CURRENCY_OPTIONS.map((option) => [
                      option.value,
                      option.value,
                    ])
                  )}
                  value={addForm.currency}
                  onValueChange={(v) => {
                    if (v) setAddForm({ ...addForm, currency: v });
                  }}
                >
                  <SelectTrigger className="h-8 text-xs w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CURRENCY_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.value}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Acq. Cost ({addForm.currency})</Label>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  className="h-8 text-xs"
                  value={addForm.acquisition_cost}
                  onChange={(e) =>
                    setAddForm({ ...addForm, acquisition_cost: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Market Value</Label>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  className="h-8 text-xs"
                  value={addForm.estimated_market_value}
                  onChange={(e) =>
                    setAddForm({
                      ...addForm,
                      estimated_market_value: e.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Listing Price</Label>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  className="h-8 text-xs"
                  value={addForm.listing_price}
                  onChange={(e) =>
                    setAddForm({ ...addForm, listing_price: e.target.value })
                  }
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !addForm.card_name.trim()}>
                {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                Save Record
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit & Movement History Dialog */}
      <Dialog
        open={editItem !== null}
        onOpenChange={(open) => {
          if (!open) setEditItem(null);
        }}
      >
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editItem?.card_name}</DialogTitle>
            <DialogDescription>
              SKU: <code className="font-mono">{editItem?.sku}</code> · Adjust
              stock, transfer location, or inspect audit movement history.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveEdit} className="space-y-3">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Quantity</Label>
                <Input
                  type="number"
                  min={editItem?.reserved_quantity ?? 0}
                  className="h-8 text-xs"
                  value={editForm.quantity}
                  onChange={(e) =>
                    setEditForm({ ...editForm, quantity: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Acq. Cost</Label>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  className="h-8 text-xs"
                  value={editForm.acquisition_cost}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      acquisition_cost: e.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Listing Price</Label>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  className="h-8 text-xs"
                  value={editForm.listing_price}
                  onChange={(e) =>
                    setEditForm({ ...editForm, listing_price: e.target.value })
                  }
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Condition</Label>
                <Select
                  items={CONDITION_ITEMS}
                  value={editForm.condition}
                  onValueChange={(v) => {
                    if (v) setEditForm({ ...editForm, condition: v });
                  }}
                >
                  <SelectTrigger className="h-8 text-xs w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="near_mint">Near Mint</SelectItem>
                    <SelectItem value="lightly_played">
                      Lightly Played
                    </SelectItem>
                    <SelectItem value="moderately_played">
                      Moderately Played
                    </SelectItem>
                    <SelectItem value="heavily_played">
                      Heavily Played
                    </SelectItem>
                    <SelectItem value="damaged">Damaged</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Location</Label>
                <Select
                  items={locationItems}
                  value={editForm.location_id}
                  onValueChange={(v) => {
                    if (v) setEditForm({ ...editForm, location_id: v });
                  }}
                >
                  <SelectTrigger className="h-8 text-xs w-full">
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
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Movement / Audit Note (optional)</Label>
              <Input
                className="h-8 text-xs"
                placeholder="Reason for stock change or move..."
                value={editForm.notes}
                onChange={(e) =>
                  setEditForm({ ...editForm, notes: e.target.value })
                }
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditItem(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                Save Changes
              </Button>
            </DialogFooter>
          </form>

          {/* Movement Ledger */}
          <div className="border-t pt-3 space-y-2">
            <h4 className="text-xs font-semibold flex items-center gap-1.5">
              <History className="h-3.5 w-3.5" />
              Inventory Movement History
            </h4>
            {loadingMovements ? (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            ) : movements.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No movement history recorded yet.
              </p>
            ) : (
              <div className="max-h-40 overflow-y-auto space-y-1.5">
                {movements.map((mv) => (
                  <div
                    key={mv.id}
                    className="flex items-center justify-between rounded border px-2.5 py-1.5 text-[11px]"
                  >
                    <div>
                      <span className="font-medium capitalize">
                        {mv.movement_type.replace("_", " ")}
                      </span>
                      {mv.quantity_delta !== 0 && (
                        <span className="ml-1.5 font-mono">
                          ({mv.quantity_delta > 0 ? "+" : ""}
                          {mv.quantity_delta})
                        </span>
                      )}
                      {mv.notes && (
                        <span className="ml-1.5 text-muted-foreground">
                          — {mv.notes}
                        </span>
                      )}
                    </div>
                    <span className="text-muted-foreground shrink-0">
                      {new Date(mv.created_at).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <CsvImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={fetchInventory}
        initialLocationId={preferredLocationId}
      />

      {mergeItemIds.length >= 2 && (
        <CombineCardsDialog
          key={mergeItemIds.join(",")}
          open
          itemIds={mergeItemIds}
          locations={locations}
          confirmLabel={duplicatesOpen ? "Combine Selected Cards" : undefined}
          onClose={() => setMergeItemIds([])}
          onMerged={handleCardsCombined}
        />
      )}

      <BulkEditDialog
        open={bulkEditOpen}
        itemIds={Array.from(selectedIds)}
        listedCount={
          items.filter(
            (i) =>
              selectedIds.has(i.id) &&
              (i.listing_status === "listed" ||
                i.listing_status === "partially_listed")
          ).length
        }
        locations={locations}
        onClose={() => setBulkEditOpen(false)}
        onApplied={async (count) => {
          setSelectedIds(new Set());
          setInfo(`Updated ${count} inventory record(s).`);
          await fetchInventory();
        }}
      />

      <DeleteInventoryDialog
        open={deleteOpen}
        items={items
          .filter((i) => selectedIds.has(i.id))
          .map((i) => ({ id: i.id, sku: i.sku, card_name: i.card_name }))}
        listedCount={
          items.filter(
            (i) =>
              selectedIds.has(i.id) &&
              ((i.marketplace_listings ?? []).some((l) =>
                ["draft", "publishing", "active", "error"].includes(
                  String(l.status ?? "")
                )
              ) ||
                i.listing_status === "listed" ||
                i.listing_status === "partially_listed" ||
                i.listing_status === "draft")
          ).length
        }
        onClose={() => setDeleteOpen(false)}
        onDeleted={handleBulkDelete}
      />

      <LocationBreakdownDialog
        key={locationDialogItem?.id ?? "closed"}
        item={locationDialogItem}
        locations={locations}
        onClose={() => setLocationDialogItem(null)}
        onUpdated={async () => {
          setInfo("Storage locations updated.");
          await fetchInventory();
        }}
      />

      <ActivityHistoryDialog
        item={historyItem}
        onClose={() => setHistoryItem(null)}
      />
    </div>
  );
}
