"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Bookmark,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Copy,
  GitMerge,
  Download,
  History,
  Layers,
  Loader2,
  MapPin,
  Pencil,
  PencilLine,
  Plus,
  RotateCcw,
  Save,
  ScanLine,
  Search,
  Upload,
  X,
} from "lucide-react";
import {
  CURRENCY_OPTIONS,
  getDefaultGamePreference,
  orderGamesByPreference,
  type UserPreferences,
} from "@/lib/settings/preferences";
import { exportInventoryToCsv } from "@/lib/inventory/csv";
import { formatConditionLabel } from "@/components/scanning/types";
import { CsvImportDialog } from "@/components/inventory/csv-import-dialog";
import { CombineCardsDialog } from "@/components/inventory/combine-cards-dialog";
import { DuplicateManagementView } from "@/components/inventory/duplicate-management-view";
import { BulkEditDialog } from "@/components/inventory/bulk-edit-dialog";
import { LocationBreakdownDialog } from "@/components/inventory/location-breakdown-dialog";
import { ActivityHistoryDialog } from "@/components/inventory/activity-history-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { MetricCard } from "@/components/shared/metric-card";
import { TableEmptyRow } from "@/components/shared/table-empty-row";
import { CardPreview } from "@/components/shared/card-preview";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardHeader,
} from "@/components/ui/card";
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
  initialDuplicatesOpen?: boolean;
  initialSearch?: string;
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

interface SavedView {
  id: string;
  name: string;
  q: string;
  game: string;
  status: string;
  locationFilter: string;
  sort: string;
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
const SORT_ITEMS: Record<string, string> = {
  newest: "Newest",
  name: "Card Name",
  qty_desc: "Quantity (High)",
  price_desc: "Price (High)",
};
const CONDITION_ITEMS: Record<string, string> = {
  near_mint: "Near Mint",
  lightly_played: "Lightly Played",
  moderately_played: "Moderately Played",
  heavily_played: "Heavily Played",
  damaged: "Damaged",
};


function formatSummaryMoney(value: number, currency: string): string {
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

export function InventoryWorkspace({
  locations,
  businessName,
  baseCurrency,
  preferences,
  initialDuplicatesOpen = false,
  initialSearch = "",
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

  // Filters
  const [q, setQ] = useState(initialSearch);
  const [game, setGame] = useState("all");
  const [status, setStatus] = useState("all");
  const [locationFilter, setLocationFilter] = useState("all");
  const [sort, setSort] = useState("newest");

  // Selection & alerts
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [mergeItemIds, setMergeItemIds] = useState<string[]>([]);
  const [duplicatesOpen, setDuplicatesOpen] = useState(initialDuplicatesOpen);
  const [duplicatesRefresh, setDuplicatesRefresh] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Saved views (stored locally per workspace)
  const storageKey = `deckledger:inventory-views:${businessName}`;
  const [savedViews, setSavedViews] = useState<SavedView[]>([]);
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [viewName, setViewName] = useState("");

  // Inline quick edit
  const [quickEditId, setQuickEditId] = useState<string | null>(null);
  const [quickForm, setQuickForm] = useState({
    quantity: "0",
    acquisition_cost: "",
    listing_price: "",
    location_id: "none",
  });
  const [quickSaving, setQuickSaving] = useState(false);

  // Direct inline Cost Basis cell edit
  const [costEditId, setCostEditId] = useState<string | null>(null);
  const [costDraft, setCostDraft] = useState("");
  const [costSavingId, setCostSavingId] = useState<string | null>(null);

  // Dialogs
  const [importOpen, setImportOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [editItem, setEditItem] = useState<InventoryRow | null>(null);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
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

  const fetchInventory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        game,
        status,
        locationId: locationFilter,
        sort,
      });
      if (q.trim()) qs.set("q", q.trim());

      const res = await fetch(`/api/inventory?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Failed to load inventory.");
        return;
      }
      setItems(json.items ?? []);
      setTotalCount(json.totalCount ?? 0);
      if (json.summary) setSummary(json.summary);
    } catch {
      setError("Network error while loading inventory.");
    } finally {
      setLoading(false);
    }
  }, [page, game, status, locationFilter, sort, q]);

  useEffect(() => {
    let cancelled = false;
    const qs = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
      game,
      status,
      locationId: locationFilter,
      sort,
    });
    if (q.trim()) qs.set("q", q.trim());

    fetch(`/api/inventory?${qs.toString()}`)
      .then((res) => res.json().then((json) => ({ ok: res.ok, json })))
      .then(({ ok, json }) => {
        if (cancelled) return;
        if (!ok) {
          setError(json.error || "Failed to load inventory.");
          return;
        }
        setItems(json.items ?? []);
        setTotalCount(json.totalCount ?? 0);
        if (json.summary) setSummary(json.summary);
      })
      .catch(() => {
        if (!cancelled) setError("Network error while loading inventory.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [page, game, status, locationFilter, sort, q]);

  useEffect(() => {
    let timer: number | undefined;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as SavedView[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          timer = window.setTimeout(() => setSavedViews(parsed), 0);
        }
      }
    } catch {
      // Ignore unavailable or malformed local storage.
    }
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [storageKey]);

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
  const bulkMoveItems = useMemo(
    () => ({
      unassigned: "Clear Location (Unassigned)",
      ...Object.fromEntries(locations.map((loc) => [loc.id, `${loc.code} — ${loc.path}`])),
    }),
    [locations]
  );

  function clearFilters() {
    setQ("");
    setGame("all");
    setStatus("all");
    setLocationFilter("all");
    setSort("newest");
    setPage(1);
  }

  function applySavedView(view: SavedView) {
    setQ(view.q);
    setGame(view.game);
    setStatus(view.status);
    setLocationFilter(view.locationFilter);
    setSort(view.sort);
    setPage(1);
  }

  function persistViews(next: SavedView[]) {
    setSavedViews(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Ignore local storage failures; views remain in memory for this session.
    }
  }

  function handleSaveView(e: React.FormEvent) {
    e.preventDefault();
    const name = viewName.trim();
    if (!name) return;
    const view: SavedView = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      q,
      game,
      status,
      locationFilter,
      sort,
    };
    const withoutSame = savedViews.filter(
      (v) => v.name.toLowerCase() !== name.toLowerCase()
    );
    persistViews([...withoutSame, view]);
    setViewName("");
    setSaveViewOpen(false);
    setInfo(`Saved view "${name}".`);
  }

  function handleDeleteView(id: string) {
    persistViews(savedViews.filter((v) => v.id !== id));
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

  async function saveCostBasisInline(row: InventoryRow) {
    const trimmed = costDraft.trim();
    const parsed = trimmed === "" ? null : Number(trimmed);
    if (parsed !== null && (Number.isNaN(parsed) || parsed < 0)) {
      setError("Cost basis must be a valid non-negative number.");
      return;
    }
    const existing =
      row.acquisition_cost !== null ? Number(row.acquisition_cost) : null;
    if (parsed === existing) {
      setCostEditId(null);
      return;
    }
    setCostSavingId(row.id);
    setError(null);
    try {
      const res = await fetch(`/api/inventory/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          acquisition_cost: parsed,
          notes: "Updated cost basis",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not save cost basis.");
        return;
      }
      setCostEditId(null);
      setInfo(
        parsed !== null
          ? `Updated cost basis for ${row.sku} to ${formatSummaryMoney(parsed, row.currency)}.`
          : `Cleared cost basis for ${row.sku}.`
      );
      await fetchInventory();
    } finally {
      setCostSavingId(null);
    }
  }

  async function saveQuickEdit(row: InventoryRow) {
    const quantity = Math.max(0, Number(quickForm.quantity) || 0);
    if (quantity < row.reserved_quantity) {
      setError(
        `Quantity cannot be less than reserved stock (${row.reserved_quantity}) for SKU ${row.sku}.`
      );
      return;
    }
    setQuickSaving(true);
    setError(null);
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
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not save inline changes.");
        return;
      }
      setQuickEditId(null);
      setInfo(`Updated SKU ${row.sku} inline.`);
      await fetchInventory();
    } finally {
      setQuickSaving(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const allSelected =
    items.length > 0 && items.every((i) => selectedIds.has(i.id));
  const activeFilters = Boolean(
    q.trim() || game !== "all" || status !== "all" || locationFilter !== "all"
  );
  const isEmptyInventory = !loading && summary !== null && summary.totalSkus === 0;
  const matchingSavedView = savedViews.find(
    (v) =>
      v.q === q &&
      v.game === game &&
      v.status === status &&
      v.locationFilter === locationFilter &&
      v.sort === sort
  );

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
              <Button
                size="sm"
                variant="outline"
                className="h-9"
                onClick={() => setImportOpen(true)}
              >
                <Upload className="mr-1.5 h-3.5 w-3.5" />
                Import Inventory
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-9"
                onClick={() => handleExportCsv("all")}
                disabled={totalCount === 0}
              >
                <Download className="mr-1.5 h-3.5 w-3.5" />
                Export CSV
              </Button>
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
            value={formatSummaryMoney(
              summary.costBasisValue ?? summary.estimatedValue,
              summary.valueCurrency
            )}
            subtext={
              summary.missingCostBasisUnits > 0
                ? `${summary.missingCostBasisUnits.toLocaleString()} unit(s) missing cost · Est. mkt ${formatSummaryMoney(summary.estimatedMarketValue ?? 0, summary.valueCurrency)}`
                : `Total paid in ${summary.valueCurrency} · Est. mkt ${formatSummaryMoney(summary.estimatedMarketValue ?? 0, summary.valueCurrency)}`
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
        <Card className="shadow-xs">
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
      <Card className="shadow-xs">
        <CardHeader className="space-y-3 pb-3">
          {/* Filters */}
          <div className="grid gap-2 sm:grid-cols-12">
            <div className="relative sm:col-span-4">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                className="h-8 pl-8 pr-7 text-xs"
                placeholder="Search SKU, card name, set, card #..."
                aria-label="Search inventory"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
              />
              {q && (
                <button
                  type="button"
                  onClick={() => {
                    setQ("");
                    setPage(1);
                  }}
                  aria-label="Clear search"
                  className="absolute right-2 top-2 rounded-sm text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="sm:col-span-2">
              <Select
                items={gameItems}
                value={game}
                onValueChange={(v) => {
                  if (v) {
                    setGame(v);
                    setPage(1);
                  }
                }}
              >
                <SelectTrigger className="h-8 w-full text-xs" aria-label="Filter by game">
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
            <div className="sm:col-span-2">
              <Select
                items={STATUS_FILTER_ITEMS}
                value={status}
                onValueChange={(v) => {
                  if (v) {
                    setStatus(v);
                    setPage(1);
                  }
                }}
              >
                <SelectTrigger className="h-8 w-full text-xs" aria-label="Filter by listing status">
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
            <div className="sm:col-span-2">
              <Select
                items={locationItems}
                value={locationFilter}
                onValueChange={(v) => {
                  if (v) {
                    setLocationFilter(v);
                    setPage(1);
                  }
                }}
              >
                <SelectTrigger className="h-8 w-full text-xs" aria-label="Filter by location">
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
            <div className="sm:col-span-2">
              <Select
                items={SORT_ITEMS}
                value={sort}
                onValueChange={(v) => {
                  if (v) setSort(v);
                }}
              >
                <SelectTrigger className="h-8 w-full text-xs" aria-label="Sort inventory">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(SORT_ITEMS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Saved views + active filter actions */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
              <Bookmark className="h-3 w-3" />
              Saved views
            </span>
            {savedViews.length === 0 ? (
              <span className="text-[11px] text-muted-foreground">
                Save a search and filter combination for quick access.
              </span>
            ) : (
              savedViews.map((view) => {
                const isActive = matchingSavedView?.id === view.id;
                return (
                  <span
                    key={view.id}
                    className={`inline-flex items-center overflow-hidden rounded-full border text-[11px] ${
                      isActive
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "bg-background text-muted-foreground"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => applySavedView(view)}
                      className="px-2 py-0.5 font-medium hover:text-foreground"
                    >
                      {view.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteView(view.id)}
                      aria-label={`Delete saved view ${view.name}`}
                      className="px-1 py-0.5 hover:text-destructive"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                );
              })
            )}
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="h-6 text-[11px]"
              onClick={() => setSaveViewOpen(true)}
              disabled={isEmptyInventory}
            >
              <Save className="mr-1 h-3 w-3" />
              Save current view
            </Button>
            {activeFilters && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="h-6 text-[11px]"
                onClick={clearFilters}
              >
                <RotateCcw className="mr-1 h-3 w-3" />
                Clear filters
              </Button>
            )}
            <div className="ml-auto flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8"
                nativeButton={false}
                render={<Link href="/inventory/cleanup" />}
              >
                Cleanup
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8"
                nativeButton={false}
                render={<Link href="/inventory/duplicates" />}
              >
                <Copy className="mr-1.5 h-3.5 w-3.5" />
                Find Duplicates
              </Button>
            </div>
          </div>

          {/* Bulk Action Bar */}
          {selectedIds.size > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2">
              <span className="text-xs font-medium">
                {selectedIds.size} item(s) selected
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {selectedIds.size >= 2 && (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => setMergeItemIds(Array.from(selectedIds))}
                    disabled={bulkBusy}
                  >
                    <GitMerge className="mr-1 h-3 w-3" />
                    Combine Cards
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => setBulkEditOpen(true)}
                  disabled={bulkBusy}
                >
                  <PencilLine className="mr-1 h-3 w-3" />
                  Bulk Edit
                </Button>
                <Select
                  items={bulkMoveItems}
                  onValueChange={(v) => {
                    if (typeof v === "string" && v) handleBulkMove(v);
                  }}
                  disabled={bulkBusy}
                >
                  <SelectTrigger className="h-7 w-52 text-xs">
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
                  onClick={() => handleExportCsv("selected")}
                >
                  <Download className="mr-1 h-3 w-3" /> Export Selected
                </Button>
              </div>
            </div>
          )}
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto max-h-[640px] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 border-y bg-muted/95 backdrop-blur text-xs text-muted-foreground">
                <tr>
                  <th className="w-10 px-3 py-2 text-left">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={() => {
                        if (allSelected) setSelectedIds(new Set());
                        else setSelectedIds(new Set(items.map((i) => i.id)));
                      }}
                      aria-label="Select all inventory items"
                    />
                  </th>
                  <th className="px-3 py-2 text-left font-medium">SKU</th>
                  <th className="px-3 py-2 text-left font-medium">
                    Card / Set
                  </th>
                  <th className="px-3 py-2 text-left font-medium">Condition</th>
                  <th className="px-3 py-2 text-right font-medium">
                    Qty (Res)
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    Cost Basis
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    Market / List
                  </th>
                  <th className="px-3 py-2 text-left font-medium">Location</th>
                  <th className="px-3 py-2 text-left font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {loading && items.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-10 text-center">
                      <Loader2 className="h-5 w-5 animate-spin mx-auto text-muted-foreground" />
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <TableEmptyRow
                    colSpan={10}
                    icon={<Search className="h-4 w-4" />}
                    title="No inventory records match this view"
                    description="Adjust your search or filters to see more stock."
                    action={
                      activeFilters ? (
                        <Button size="xs" variant="outline" onClick={clearFilters}>
                          <RotateCcw className="mr-1 h-3 w-3" />
                          Clear filters
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  items.map((row) => {
                    const isQuickEditing = quickEditId === row.id;
                    const isExpanded = expandedIds.has(row.id);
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
                    const listings = row.marketplace_listings ?? [];
                    return (
                    <Fragment key={row.id}>
                    <tr className="hover:bg-muted/30">
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(row.id)}
                            onChange={() => {
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(row.id)) next.delete(row.id);
                                else next.add(row.id);
                                return next;
                              });
                            }}
                            aria-label={`Select ${row.sku}`}
                          />
                          <button
                            type="button"
                            onClick={() => toggleExpandedRow(row.id)}
                            className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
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
                      <td className="px-3 py-2.5 font-mono text-xs">
                        {row.sku}
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        <CardPreview
                          imageUrl={row.image_url || row.card_catalog?.image_url}
                          primaryLabel="Card Image"
                          title={row.card_name}
                          subtitle={[
                            row.game_slug.toUpperCase(),
                            row.set_name || null,
                            row.card_number ? `#${row.card_number}` : null,
                            row.finish || null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                          wrapTitle
                          hidePlaceholder
                        />
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        {formatConditionLabel(row.condition)}
                      </td>
                      <td className="px-3 py-2.5 text-right text-xs font-medium tabular-nums">
                        {isQuickEditing ? (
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
                        ) : (
                          <>
                            {row.quantity}
                            {row.reserved_quantity > 0 && (
                              <span className="font-normal text-muted-foreground">
                                {" "}
                                ({row.reserved_quantity})
                              </span>
                            )}
                          </>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-xs tabular-nums">
                        {isQuickEditing ? (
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
                        ) : costEditId === row.id ? (
                          <div className="flex items-center justify-end gap-1">
                            <Input
                              type="number"
                              step="0.01"
                              min={0}
                              placeholder="0.00"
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
                        ) : (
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
                            className="group/cost inline-flex flex-col items-end rounded px-1.5 py-0.5 -mr-1.5 hover:bg-muted transition-colors text-right"
                          >
                            {row.acquisition_cost !== null ? (
                              <>
                                <span className="font-medium text-foreground">
                                  {row.currency} $
                                  {Number(row.acquisition_cost).toFixed(2)}
                                </span>
                                {row.quantity > 1 && (
                                  <span className="text-[10px] text-muted-foreground">
                                    Total: $
                                    {(
                                      Number(row.acquisition_cost) * row.quantity
                                    ).toFixed(2)}
                                  </span>
                                )}
                              </>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded border border-dashed px-1.5 py-0.5 text-[11px] text-muted-foreground group-hover/cost:border-primary/50 group-hover/cost:text-foreground">
                                <Pencil className="h-2.5 w-2.5" />
                                Add cost
                              </span>
                            )}
                          </button>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-xs tabular-nums">
                        {isQuickEditing ? (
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
                            <span className="text-[10px] text-muted-foreground">
                              Market:{" "}
                              {row.estimated_market_value !== null
                                ? `${row.currency} $${Number(row.estimated_market_value).toFixed(2)}`
                                : "—"}
                            </span>
                          </div>
                        ) : (
                          <>
                            <p>
                              {row.estimated_market_value !== null
                                ? `${row.currency} $${Number(row.estimated_market_value).toFixed(2)}`
                                : "—"}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              List:{" "}
                              {row.listing_price !== null
                                ? `$${Number(row.listing_price).toFixed(2)}`
                                : "—"}
                            </p>
                          </>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        {isQuickEditing ? (
                          <Select
                            items={locationItems}
                            value={quickForm.location_id}
                            onValueChange={(v) => {
                              if (v) setQuickForm({ ...quickForm, location_id: v });
                            }}
                          >
                            <SelectTrigger
                              className="h-7 w-[135px] text-[11px]"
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
                        ) : allocations.length > 1 ? (
                          <span
                            className="inline-flex flex-col gap-0.5 font-mono text-[11px]"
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
                                className="inline-flex items-center gap-1"
                              >
                                <MapPin className="h-3 w-3 text-muted-foreground" />
                                {alloc.location?.code || "Unassigned"}{" "}
                                <span className="text-muted-foreground">
                                  ({alloc.quantity})
                                </span>
                              </span>
                            ))}
                            {allocations.length > 2 && (
                              <span className="text-[10px] text-muted-foreground">
                                +{allocations.length - 2} more
                              </span>
                            )}
                          </span>
                        ) : allocations.length === 1 ? (
                          <span
                            className="inline-flex items-center gap-1 font-mono text-[11px]"
                            title={allocations[0].location?.path}
                          >
                            <MapPin className="h-3 w-3 text-muted-foreground" />
                            {allocations[0].location?.code || "Unassigned"}
                          </span>
                        ) : row.location ? (
                          <span
                            className="inline-flex items-center gap-1 font-mono text-[11px]"
                            title={row.location.path}
                          >
                            <MapPin className="h-3 w-3 text-muted-foreground" />
                            {row.location.code}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge status={row.listing_status} />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {isQuickEditing ? (
                          <div className="inline-flex items-center gap-1">
                            <Button
                              size="xs"
                              disabled={quickSaving}
                              onClick={() => saveQuickEdit(row)}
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
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => openEditDialog(row)}
                            >
                              <Pencil className="mr-1 h-3 w-3" />
                              Manage
                            </Button>
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              title="Manage storage locations (transfer, split, combine)"
                              aria-label={`Manage locations for ${row.sku}`}
                              onClick={() => setLocationDialogItem(row)}
                            >
                              <MapPin className="h-3.5 w-3.5 text-muted-foreground" />
                            </Button>
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              title="View activity history"
                              aria-label={`Activity history for ${row.sku}`}
                              onClick={() => setHistoryItem(row)}
                            >
                              <History className="h-3.5 w-3.5 text-muted-foreground" />
                            </Button>
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              title="Quick edit quantity, price, and location"
                              aria-label={`Quick edit ${row.sku}`}
                              onClick={() => startQuickEdit(row)}
                            >
                              <PencilLine className="h-3.5 w-3.5 text-muted-foreground" />
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-muted/10">
                        <td colSpan={10} className="px-4 py-3">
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
                                  onClick={() => setLocationDialogItem(row)}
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
                                            {" "}— {alloc.location.path}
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
                                Marketplace status
                              </p>
                              {listings.length === 0 ? (
                                <p className="mt-1.5 text-xs text-muted-foreground">
                                  Not listed on a connected marketplace.
                                </p>
                              ) : (
                                <ul className="mt-2 space-y-1.5 text-xs">
                                  {listings.map((listing) => {
                                    const conn = Array.isArray(listing.connection)
                                      ? listing.connection[0] ?? null
                                      : listing.connection;
                                    return (
                                      <li
                                        key={listing.id}
                                        className="flex items-start justify-between gap-3"
                                      >
                                        <span>
                                          <span className="font-medium capitalize">
                                            {conn?.provider?.replace(/_/g, " ") ||
                                              "Marketplace"}
                                          </span>
                                          {conn?.account_identifier ||
                                          conn?.shop_domain ? (
                                            <span className="text-muted-foreground">
                                              {" "}
                                              · {conn.account_identifier || conn.shop_domain}
                                            </span>
                                          ) : null}
                                          <span className="block text-[11px] text-muted-foreground">
                                            {listing.title}
                                          </span>
                                        </span>
                                        <span className="shrink-0 text-right">
                                          <span className="block capitalize">
                                            {(listing.status || "unknown").replace(
                                              /_/g,
                                              " "
                                            )}
                                          </span>
                                          <span className="text-[11px] text-muted-foreground">
                                            Qty {Number(listing.quantity ?? 0)}
                                          </span>
                                        </span>
                                      </li>
                                    );
                                  })}
                                </ul>
                              )}
                            </div>
                          </div>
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
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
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

      <Dialog open={saveViewOpen} onOpenChange={setSaveViewOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Save Inventory View</DialogTitle>
            <DialogDescription>
              Save the current search, filters, and sort order for quick reuse.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveView} className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="inventory-view-name" className="text-xs">
                View name
              </Label>
              <Input
                id="inventory-view-name"
                required
                maxLength={40}
                placeholder="e.g. Unlisted Pokemon stock"
                value={viewName}
                onChange={(e) => setViewName(e.target.value)}
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              Saves: search {q.trim() ? `"${q.trim()}"` : "(empty)"}, game{" "}
              {gameItems[game] ?? game}, status{" "}
              {STATUS_FILTER_ITEMS[status] ?? status}, location{" "}
              {locationItems[locationFilter] ?? locationFilter}, sort{" "}
              {SORT_ITEMS[sort] ?? sort}. Saved views are stored in this browser
              for {businessName}.
            </p>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setSaveViewOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={!viewName.trim()}>
                <Save className="mr-1.5 h-4 w-4" />
                Save View
              </Button>
            </DialogFooter>
          </form>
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
