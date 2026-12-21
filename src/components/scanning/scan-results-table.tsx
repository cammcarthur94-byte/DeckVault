"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Boxes,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  Eye,
  Filter,
  Loader2,
  MapPin,
  Pencil,
  RotateCcw,
  ScanLine,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import {
  buildScanResultsCsv,
  computeImportSummary,
  formatConditionLabel,
  formatFinishLabel,
  formatPriceSourceShort,
  formatRarityLabel,
  isFinishUnconfirmed,
  resolveDisplayRecognitionStatus,
  resolveEffectiveCardFields,
  type InventoryLocationOption,
  type ScanItemRecord,
} from "@/components/scanning/types";
import { AddToInventoryDialog } from "@/components/scanning/add-to-inventory-dialog";
import { BulkEditDialog } from "@/components/scanning/bulk-edit-dialog";
import { InlineEditDialog } from "@/components/scanning/inline-edit-dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import { CardPreview } from "@/components/shared/card-preview";
import {
  TableEmptyContent,
  TableEmptyRow,
} from "@/components/shared/table-empty-row";
import { useToast } from "@/components/shared/toast-provider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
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

export type SortColumn =
  | "created"
  | "card"
  | "game"
  | "set"
  | "number"
  | "language"
  | "rarity"
  | "finish"
  | "condition"
  | "price"
  | "status";

type ToggleableColumnKey =
  | "game"
  | "set"
  | "number"
  | "language"
  | "rarity"
  | "finish"
  | "condition"
  | "price";

const DEFAULT_COLUMN_WIDTHS: Record<string, number> = {
  select: 32,
  card: 176,
  game: 80,
  set: 96,
  number: 64,
  language: 84,
  rarity: 80,
  finish: 70,
  condition: 96,
  price: 100,
  status: 100,
  actions: 152,
};

const STATUS_FILTER_LABELS: Record<string, string> = {
  all: "All Statuses",
  identified: "Identified",
  suggestions: "Suggestions Available",
  needs_review: "Needs Review",
  unidentified: "Unidentified",
  in_inventory: "In Inventory",
  processing_error: "Processing Error",
};

function getGameDisplayName(slug: string): string {
  if (!slug) return "—";
  return (
    SUPPORTED_GAMES.find((g) => g.slug === slug)?.name ??
    slug.toUpperCase()
  );
}

function isFoilFinish(finish: string): boolean {
  const f = finish.toLowerCase();
  return (
    (f.includes("holo") || f.includes("foil") || f.includes("etched")) &&
    !f.includes("non-foil") &&
    !f.includes("nonfoil")
  );
}

const TOGGLEABLE_COLUMNS: Array<{ key: ToggleableColumnKey; label: string }> = [
  { key: "game", label: "Game" },
  { key: "set", label: "Set" },
  { key: "number", label: "Card #" },
  { key: "language", label: "Language" },
  { key: "rarity", label: "Rarity" },
  { key: "finish", label: "Finish" },
  { key: "condition", label: "Condition" },
  { key: "price", label: "Market Price" },
];

interface ScanResultsTableProps {
  sessionName: string;
  items: ScanItemRecord[];
  onRefresh: () => Promise<void> | void;
  onReviewItem: (item: ScanItemRecord) => void;
  onDeleteItem: (itemId: string) => Promise<void> | void;
}

export function ScanResultsTable({
  sessionName,
  items,
  onRefresh,
  onReviewItem,
  onDeleteItem,
}: ScanResultsTableProps) {
  const { notify } = useToast();

  // Locations (loaded once for Add All / Assign Location / Bulk Edit)
  const [locations, setLocations] = useState<InventoryLocationOption[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/locations")
      .then((res) => (res.ok ? res.json() : { locations: [] }))
      .then((json) => {
        if (!cancelled) setLocations(json.locations ?? []);
      })
      .catch(() => {
        if (!cancelled) setLocations([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Search & column-specific filters
  const [searchText, setSearchText] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [gameFilter, setGameFilter] = useState<string>("all");
  const [setFilter, setSetFilter] = useState<string>("all");
  const [languageFilter, setLanguageFilter] = useState<string>("all");
  const [rarityFilter, setRarityFilter] = useState<string>("all");
  const [finishFilter, setFinishFilter] = useState<string>("all");
  const [conditionFilter, setConditionFilter] = useState<string>("all");

  // Sorting
  const [sortCol, setSortCol] = useState<SortColumn>("created");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  // Pagination
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Column visibility & resizing
  const [visibleCols, setVisibleCols] = useState<
    Record<ToggleableColumnKey, boolean>
  >({
    game: true,
    set: true,
    number: true,
    language: true,
    rarity: true,
    finish: true,
    condition: true,
    price: true,
  });
  const [showColMenu, setShowColMenu] = useState(false);
  const [colWidths, setColWidths] = useState<Record<string, number>>(
    DEFAULT_COLUMN_WIDTHS
  );
  const colMenuRef = useRef<HTMLDivElement | null>(null);

  // Selection & dialogs
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [addDialogMode, setAddDialogMode] = useState<"all" | "selected" | null>(
    null
  );
  const [bulkDialogMode, setBulkDialogMode] = useState<
    "edit" | "location" | null
  >(null);
  const [editingItem, setEditingItem] = useState<ScanItemRecord | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  // Close column menu on outside click
  useEffect(() => {
    if (!showColMenu) return;
    function handleOutside(e: MouseEvent) {
      if (
        colMenuRef.current &&
        !colMenuRef.current.contains(e.target as Node)
      ) {
        setShowColMenu(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [showColMenu]);

  const [updatingFinishId, setUpdatingFinishId] = useState<string | null>(null);

  async function handleQuickFinishChange(itemId: string, nextFinish: string) {
    if (!nextFinish) return;
    setUpdatingFinishId(itemId);
    try {
      const res = await fetch(`/api/scanning/items/${itemId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ finishOverride: nextFinish }),
      });
      if (!res.ok) {
        notify({ variant: "error", title: "Could not update finish." });
        return;
      }
      notify({
        variant: "success",
        title: `Finish updated to ${formatFinishLabel(nextFinish)}`,
      });
      onRefresh();
    } finally {
      setUpdatingFinishId(null);
    }
  }

  // Derive active selections against current items without mutating state in an effect
  const activeSelectedIds = useMemo(() => {
    const validIds = new Set(items.map((i) => i.id));
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (validIds.has(id)) next.add(id);
    }
    return next;
  }, [items, selectedIds]);

  // Precompute resolved display rows for fast filter/sort
  const enrichedRows = useMemo(() => {
    return items.map((item) => ({
      item,
      fields: resolveEffectiveCardFields(item),
      status: resolveDisplayRecognitionStatus(item),
    }));
  }, [items]);

  // Unique values for column filters
  const filterOptions = useMemo(() => {
    const games = new Set<string>();
    const sets = new Set<string>();
    const languages = new Set<string>();
    const rarities = new Set<string>();
    const finishes = new Set<string>();
    const conditions = new Set<string>();

    for (const r of enrichedRows) {
      if (r.fields.gameSlug) games.add(r.fields.gameSlug);
      if (r.fields.setName) sets.add(r.fields.setName);
      if (r.fields.language) languages.add(r.fields.language);
      if (r.fields.rarity) rarities.add(r.fields.rarity);
      if (r.fields.finish) finishes.add(r.fields.finish);
      if (r.fields.condition) conditions.add(r.fields.condition);
    }

    return {
      games: Array.from(games).sort(),
      sets: Array.from(sets).sort(),
      languages: Array.from(languages).sort(),
      rarities: Array.from(rarities).sort(),
      finishes: Array.from(finishes).sort(),
      conditions: Array.from(conditions).sort(),
    };
  }, [enrichedRows]);

  const activeFilterCount = [
    statusFilter !== "all",
    gameFilter !== "all",
    setFilter !== "all",
    languageFilter !== "all",
    rarityFilter !== "all",
    finishFilter !== "all",
    conditionFilter !== "all",
  ].filter(Boolean).length;

  function clearAllFilters() {
    setSearchText("");
    setStatusFilter("all");
    setGameFilter("all");
    setSetFilter("all");
    setLanguageFilter("all");
    setRarityFilter("all");
    setFinishFilter("all");
    setConditionFilter("all");
    setPage(1);
  }

  // Filter & sort
  const filteredRows = useMemo(() => {
    const q = searchText.trim().toLowerCase();

    const filtered = enrichedRows.filter(({ item, fields, status }) => {
      if (statusFilter !== "all" && status.key !== statusFilter) return false;
      if (gameFilter !== "all" && fields.gameSlug !== gameFilter) return false;
      if (setFilter !== "all" && fields.setName !== setFilter) return false;
      if (languageFilter !== "all" && fields.language !== languageFilter)
        return false;
      if (rarityFilter !== "all" && fields.rarity !== rarityFilter) return false;
      if (finishFilter !== "all" && fields.finish !== finishFilter) return false;
      if (conditionFilter !== "all" && fields.condition !== conditionFilter)
        return false;

      if (!q) return true;
      const hay = [
        fields.cardName,
        fields.gameSlug,
        fields.setName,
        fields.cardNumber,
        fields.language,
        fields.rarity,
        fields.finish,
        formatConditionLabel(fields.condition),
        status.label,
        item.price_source,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (sortCol) {
        case "card":
          return a.fields.cardName.localeCompare(b.fields.cardName) * dir;
        case "game":
          return a.fields.gameSlug.localeCompare(b.fields.gameSlug) * dir;
        case "set":
          return a.fields.setName.localeCompare(b.fields.setName) * dir;
        case "number":
          return (
            a.fields.cardNumber.localeCompare(b.fields.cardNumber, undefined, {
              numeric: true,
            }) * dir
          );
        case "language":
          return a.fields.language.localeCompare(b.fields.language) * dir;
        case "rarity":
          return a.fields.rarity.localeCompare(b.fields.rarity) * dir;
        case "finish":
          return a.fields.finish.localeCompare(b.fields.finish) * dir;
        case "condition":
          return (
            formatConditionLabel(a.fields.condition).localeCompare(
              formatConditionLabel(b.fields.condition)
            ) * dir
          );
        case "price":
          return (
            ((a.item.market_price_snapshot ?? -1) -
              (b.item.market_price_snapshot ?? -1)) *
            dir
          );
        case "status":
          return a.status.label.localeCompare(b.status.label) * dir;
        case "created":
        default:
          return a.item.created_at.localeCompare(b.item.created_at) * dir;
      }
    });
  }, [
    enrichedRows,
    searchText,
    statusFilter,
    gameFilter,
    setFilter,
    languageFilter,
    rarityFilter,
    finishFilter,
    conditionFilter,
    sortCol,
    sortDir,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * pageSize;
  const pagedRows = filteredRows.slice(pageStart, pageStart + pageSize);

  const sessionImportSummary = useMemo(
    () => computeImportSummary(items),
    [items]
  );

  const statusCounts = useMemo(() => {
    const counts = {
      all: enrichedRows.length,
      identified: 0,
      suggestions: 0,
      needs_review: 0,
      unidentified: 0,
      in_inventory: 0,
      processing_error: 0,
      processing: 0,
    };
    let estValue = 0;
    let pricedCount = 0;
    for (const r of enrichedRows) {
      counts[r.status.key] += 1;
      if (r.item.market_price_snapshot !== null) {
        estValue += Number(r.item.market_price_snapshot) * r.fields.quantity;
        pricedCount += 1;
      }
    }
    return { counts, estValue, pricedCount };
  }, [enrichedRows]);

  const totalTableWidth = useMemo(() => {
    let w =
      colWidths.select +
      colWidths.card +
      colWidths.status +
      colWidths.actions;
    for (const col of TOGGLEABLE_COLUMNS) {
      if (visibleCols[col.key]) {
        w += colWidths[col.key] ?? 120;
      }
    }
    return w;
  }, [colWidths, visibleCols]);

  const selectedItems = useMemo(
    () => items.filter((i) => activeSelectedIds.has(i.id)),
    [items, activeSelectedIds]
  );
  const selectedImportSummary = useMemo(
    () => computeImportSummary(selectedItems),
    [selectedItems]
  );

  const allFilteredSelected =
    filteredRows.length > 0 &&
    filteredRows.every((r) => activeSelectedIds.has(r.item.id));

  function toggleSort(col: SortColumn) {
    if (sortCol === col) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(col);
      setSortDir(col === "price" ? "desc" : "asc");
    }
    setPage(1);
  }

  function toggleSelectAllFiltered() {
    if (allFilteredSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredRows.map((r) => r.item.id)));
    }
  }

  function toggleOne(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleExportCsv(targetItems: ScanItemRecord[]) {
    if (targetItems.length === 0) return;
    const csv = buildScanResultsCsv(targetItems);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${sessionName || "scan-session"}-results.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleQuickConfirmSuggestion(item: ScanItemRecord) {
    const fields = resolveEffectiveCardFields(item);
    const card = fields.topCandidate?.card;
    if (!card) {
      onReviewItem(item);
      return;
    }
    setConfirmingId(item.id);
    try {
      const res = await fetch(`/api/scanning/items/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          matchedCatalogId: card.id,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify({
          variant: "error",
          title: "Could not confirm suggestion",
          description: json.error || "Try opening the Review dialog.",
        });
        return;
      }
      notify({
        variant: "success",
        title: `Confirmed "${card.card_name}"`,
        description: "Card is now verified and eligible for inventory import.",
      });
      await onRefresh();
    } catch {
      notify({
        variant: "error",
        title: "Network error while confirming match",
      });
    } finally {
      setConfirmingId(null);
    }
  }

  const startResize = useCallback(
    (colKey: string, e: React.MouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startWidth = colWidths[colKey] ?? 120;

      function onMove(moveEvent: MouseEvent) {
        const delta = moveEvent.clientX - startX;
        const nextWidth = Math.max(68, Math.min(420, startWidth + delta));
        setColWidths((prev) => ({ ...prev, [colKey]: nextWidth }));
      }
      function onUp() {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
      }

      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    },
    [colWidths]
  );

  function renderSortIcon(col: SortColumn) {
    if (sortCol !== col) {
      return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    }
    return sortDir === "asc" ? (
      <ArrowUp className="h-3 w-3 text-primary" />
    ) : (
      <ArrowDown className="h-3 w-3 text-primary" />
    );
  }

  const visibleColCount =
    4 + Object.values(visibleCols).filter(Boolean).length;

  return (
    <>
      <Card className="shadow-xs max-w-full overflow-hidden">
        <CardHeader className="space-y-3">
          {/* Top Header Row: Title + Add All to Inventory + Export CSV */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <CardTitle className="text-base flex flex-wrap items-center gap-2">
                Scan Results ({filteredRows.length}
                {filteredRows.length !== items.length ? ` of ${items.length}` : ""})
                {sessionImportSummary.eligible > 0 && (
                  <Badge variant="secondary" className="text-[10px] font-normal">
                    {sessionImportSummary.eligible} ready for inventory
                  </Badge>
                )}
                {statusCounts.pricedCount > 0 && (
                  <Badge
                    variant="outline"
                    className="text-[10px] font-medium tabular-nums"
                  >
                    Est. Value: ${statusCounts.estValue.toFixed(2)}
                  </Badge>
                )}
              </CardTitle>
              <CardDescription className="text-xs">
                Confirm uncertain suggestions, edit attributes inline, or push
                verified cards into inventory in bulk.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                className="h-8 text-xs"
                disabled={items.length === 0}
                onClick={() => setAddDialogMode("all")}
              >
                <Boxes className="mr-1.5 h-3.5 w-3.5" />
                Add All to Inventory
                {sessionImportSummary.eligible > 0
                  ? ` (${sessionImportSummary.eligible})`
                  : ""}
              </Button>

              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                disabled={filteredRows.length === 0}
                onClick={() =>
                  handleExportCsv(filteredRows.map((r) => r.item))
                }
              >
                <Download className="mr-1.5 h-3.5 w-3.5" />
                Export CSV
              </Button>
            </div>
          </div>

          {/* Contextual Bulk Action Toolbar (shown when rows are selected) */}
          {activeSelectedIds.size > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2">
              <div className="flex items-center gap-2 text-xs">
                <Badge variant="default" className="text-[11px] tabular-nums">
                  {activeSelectedIds.size} selected
                </Badge>
                <span className="text-muted-foreground hidden sm:inline">
                  {selectedImportSummary.eligible} eligible for inventory
                  {selectedImportSummary.needsReview > 0
                    ? ` · ${selectedImportSummary.needsReview} need review`
                    : ""}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  onClick={() => setAddDialogMode("selected")}
                >
                  <Boxes className="mr-1 h-3 w-3" />
                  Add Selected to Inventory
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => setBulkDialogMode("location")}
                >
                  <MapPin className="mr-1 h-3 w-3" />
                  Assign Location
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => setBulkDialogMode("edit")}
                >
                  <Pencil className="mr-1 h-3 w-3" />
                  Edit Selected
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => handleExportCsv(selectedItems)}
                >
                  <Download className="mr-1 h-3 w-3" />
                  Export Selected
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setSelectedIds(new Set())}
                >
                  <X className="mr-1 h-3 w-3" />
                  Deselect All
                </Button>
              </div>
            </div>
          )}

          {/* Quick Status Filter Pills */}
          {items.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: "all", label: "All", count: statusCounts.counts.all },
                  {
                    key: "identified",
                    label: "Identified",
                    count: statusCounts.counts.identified,
                  },
                  {
                    key: "suggestions",
                    label: "Suggestions",
                    count: statusCounts.counts.suggestions,
                  },
                  {
                    key: "needs_review",
                    label: "Needs Review",
                    count: statusCounts.counts.needs_review,
                  },
                  {
                    key: "unidentified",
                    label: "Unidentified",
                    count: statusCounts.counts.unidentified,
                  },
                  {
                    key: "in_inventory",
                    label: "In Inventory",
                    count: statusCounts.counts.in_inventory,
                  },
                ] as const
              )
                .filter((tab) => tab.key === "all" || tab.count > 0)
                .map((tab) => {
                  const active = statusFilter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => {
                        setStatusFilter(tab.key);
                        setPage(1);
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        active
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border bg-transparent text-muted-foreground hover:text-foreground hover:bg-muted/40"
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className="tabular-nums opacity-75">
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
            </div>
          )}

          {/* Search, Status Quick Filter, Column Filters Toggle & Column Visibility */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="h-3.5 w-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
              <Input
                className="pl-8 h-8 text-xs"
                placeholder="Search card name, game, set, #, language, rarity, finish..."
                value={searchText}
                onChange={(e) => {
                  setSearchText(e.target.value);
                  setPage(1);
                }}
              />
            </div>

            <Select
              value={statusFilter}
              onValueChange={(v) => {
                if (v) {
                  setStatusFilter(v);
                  setPage(1);
                }
              }}
            >
              <SelectTrigger className="h-8 text-xs w-44">
                <SelectValue>
                  {STATUS_FILTER_LABELS[statusFilter] ?? "All Statuses"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="identified">Identified</SelectItem>
                <SelectItem value="suggestions">Suggestions Available</SelectItem>
                <SelectItem value="needs_review">Needs Review</SelectItem>
                <SelectItem value="unidentified">Unidentified</SelectItem>
                <SelectItem value="in_inventory">In Inventory</SelectItem>
                <SelectItem value="processing_error">
                  Processing Error
                </SelectItem>
              </SelectContent>
            </Select>

            <Button
              type="button"
              size="sm"
              variant={showFilters || activeFilterCount > 0 ? "secondary" : "outline"}
              className="h-8 text-xs"
              onClick={() => setShowFilters((v) => !v)}
            >
              <Filter className="mr-1.5 h-3.5 w-3.5" />
              Filters
              {activeFilterCount > 0 && (
                <Badge variant="default" className="ml-1.5 h-4 px-1 text-[10px]">
                  {activeFilterCount}
                </Badge>
              )}
            </Button>

            {/* Column Visibility Popover */}
            <div className="relative hidden md:block" ref={colMenuRef}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={() => setShowColMenu((v) => !v)}
              >
                <Columns3 className="mr-1.5 h-3.5 w-3.5" />
                Columns
              </Button>
              {showColMenu && (
                <div className="absolute right-0 top-9 z-30 w-52 rounded-md border bg-popover p-2.5 shadow-lg space-y-2">
                  <div className="flex items-center justify-between border-b pb-1.5">
                    <span className="text-[11px] font-medium">
                      Visible Columns
                    </span>
                    <button
                      type="button"
                      className="text-[10px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                      onClick={() => {
                        setVisibleCols({
                          game: true,
                          set: true,
                          number: true,
                          language: true,
                          rarity: true,
                          finish: true,
                          condition: true,
                          price: true,
                        });
                        setColWidths(DEFAULT_COLUMN_WIDTHS);
                      }}
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      Reset
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {TOGGLEABLE_COLUMNS.map((col) => (
                      <label
                        key={col.key}
                        className="flex items-center gap-2 text-xs cursor-pointer select-none"
                      >
                        <input
                          type="checkbox"
                          checked={visibleCols[col.key]}
                          onChange={(e) =>
                            setVisibleCols((prev) => ({
                              ...prev,
                              [col.key]: e.target.checked,
                            }))
                          }
                        />
                        <span>{col.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {(activeFilterCount > 0 || searchText) && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="h-8 text-xs text-muted-foreground"
                onClick={clearAllFilters}
              >
                Clear
              </Button>
            )}
          </div>

          {/* Expandable Column-Specific Filter Row */}
          {showFilters && (
            <div className="grid gap-2 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 rounded-md border bg-muted/30 p-2.5">
              <Select
                value={gameFilter}
                onValueChange={(v) => {
                  if (v) {
                    setGameFilter(v);
                    setPage(1);
                  }
                }}
              >
                <SelectTrigger className="h-7 text-xs">
                  <SelectValue>
                    {gameFilter === "all"
                      ? "All Games"
                      : getGameDisplayName(gameFilter)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Games</SelectItem>
                  {filterOptions.games.map((g) => (
                    <SelectItem key={g} value={g}>
                      {getGameDisplayName(g)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={setFilter}
                onValueChange={(v) => {
                  if (v) {
                    setSetFilter(v);
                    setPage(1);
                  }
                }}
              >
                <SelectTrigger className="h-7 text-xs">
                  <SelectValue>
                    {setFilter === "all" ? "All Sets" : setFilter}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Sets</SelectItem>
                  {filterOptions.sets.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={languageFilter}
                onValueChange={(v) => {
                  if (v) {
                    setLanguageFilter(v);
                    setPage(1);
                  }
                }}
              >
                <SelectTrigger className="h-7 text-xs">
                  <SelectValue>
                    {languageFilter === "all"
                      ? "All Languages"
                      : languageFilter.toUpperCase()}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Languages</SelectItem>
                  {filterOptions.languages.map((l) => (
                    <SelectItem key={l} value={l}>
                      {l.toUpperCase()}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={rarityFilter}
                onValueChange={(v) => {
                  if (v) {
                    setRarityFilter(v);
                    setPage(1);
                  }
                }}
              >
                <SelectTrigger className="h-7 text-xs">
                  <SelectValue>
                    {rarityFilter === "all"
                      ? "All Rarities"
                      : formatRarityLabel(rarityFilter)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Rarities</SelectItem>
                  {filterOptions.rarities.map((r) => (
                    <SelectItem key={r} value={r}>
                      {formatRarityLabel(r)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={finishFilter}
                onValueChange={(v) => {
                  if (v) {
                    setFinishFilter(v);
                    setPage(1);
                  }
                }}
              >
                <SelectTrigger className="h-7 text-xs">
                  <SelectValue>
                    {finishFilter === "all"
                      ? "All Finishes"
                      : formatFinishLabel(finishFilter)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Finishes</SelectItem>
                  {filterOptions.finishes.map((f) => (
                    <SelectItem key={f} value={f}>
                      {formatFinishLabel(f)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={conditionFilter}
                onValueChange={(v) => {
                  if (v) {
                    setConditionFilter(v);
                    setPage(1);
                  }
                }}
              >
                <SelectTrigger className="h-7 text-xs">
                  <SelectValue>
                    {conditionFilter === "all"
                      ? "All Conditions"
                      : formatConditionLabel(conditionFilter)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Conditions</SelectItem>
                  {filterOptions.conditions.map((c) => (
                    <SelectItem key={c} value={c}>
                      {formatConditionLabel(c)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </CardHeader>

        <CardContent className="p-0">
          {/* Desktop Resizable Scrollable Table */}
          <div className="hidden md:block w-full max-w-full overflow-x-auto max-h-[640px] overflow-y-auto">
            <table
              style={{ minWidth: totalTableWidth }}
              className="w-full table-fixed border-collapse text-xs"
            >
              <colgroup>
                <col style={{ width: colWidths.select }} />
                <col style={{ width: colWidths.card }} />
                {visibleCols.game && <col style={{ width: colWidths.game }} />}
                {visibleCols.set && <col style={{ width: colWidths.set }} />}
                {visibleCols.number && <col style={{ width: colWidths.number }} />}
                {visibleCols.language && <col style={{ width: colWidths.language }} />}
                {visibleCols.rarity && <col style={{ width: colWidths.rarity }} />}
                {visibleCols.finish && <col style={{ width: colWidths.finish }} />}
                {visibleCols.condition && <col style={{ width: colWidths.condition }} />}
                {visibleCols.price && <col style={{ width: colWidths.price }} />}
                <col style={{ width: colWidths.status }} />
                <col style={{ width: colWidths.actions }} />
              </colgroup>
              <thead className="sticky top-0 z-20 border-y bg-muted/95 backdrop-blur text-[11px] text-muted-foreground">
                <tr>
                  {/* 1. Checkbox */}
                  <th
                    style={{ width: colWidths.select }}
                    className="px-2 py-2.5 text-left"
                  >
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                      aria-label="Select all scan items"
                    />
                  </th>

                  {/* 2. Card (Image + Name) */}
                  <th
                    style={{ width: colWidths.card }}
                    className="relative border-r border-border/60 px-2 py-2.5 text-left font-medium select-none"
                  >
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground"
                      onClick={() => toggleSort("card")}
                    >
                      Card {renderSortIcon("card")}
                    </button>
                    <div
                      onMouseDown={(e) => startResize("card", e)}
                      className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
                    />
                  </th>

                  {/* 3. Game */}
                  {visibleCols.game && (
                    <th
                      style={{ width: colWidths.game }}
                      className="relative px-2 py-2.5 text-left font-medium select-none"
                    >
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground"
                        onClick={() => toggleSort("game")}
                      >
                        Game {renderSortIcon("game")}
                      </button>
                      <div
                        onMouseDown={(e) => startResize("game", e)}
                        className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
                      />
                    </th>
                  )}

                  {/* 4. Set */}
                  {visibleCols.set && (
                    <th
                      style={{ width: colWidths.set }}
                      className="relative px-2 py-2.5 text-left font-medium select-none"
                    >
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground"
                        onClick={() => toggleSort("set")}
                      >
                        Set {renderSortIcon("set")}
                      </button>
                      <div
                        onMouseDown={(e) => startResize("set", e)}
                        className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
                      />
                    </th>
                  )}

                  {/* 5. Card # */}
                  {visibleCols.number && (
                    <th
                      style={{ width: colWidths.number }}
                      className="relative px-2 py-2.5 text-left font-medium select-none"
                    >
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground"
                        onClick={() => toggleSort("number")}
                      >
                        Card # {renderSortIcon("number")}
                      </button>
                      <div
                        onMouseDown={(e) => startResize("number", e)}
                        className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
                      />
                    </th>
                  )}

                  {/* 6. Language */}
                  {visibleCols.language && (
                    <th
                      style={{ width: colWidths.language }}
                      className="relative px-2 py-2.5 text-left font-medium select-none"
                    >
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground"
                        onClick={() => toggleSort("language")}
                      >
                        Language {renderSortIcon("language")}
                      </button>
                      <div
                        onMouseDown={(e) => startResize("language", e)}
                        className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
                      />
                    </th>
                  )}

                  {/* 7. Rarity */}
                  {visibleCols.rarity && (
                    <th
                      style={{ width: colWidths.rarity }}
                      className="relative px-2 py-2.5 text-left font-medium select-none"
                    >
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground"
                        onClick={() => toggleSort("rarity")}
                      >
                        Rarity {renderSortIcon("rarity")}
                      </button>
                      <div
                        onMouseDown={(e) => startResize("rarity", e)}
                        className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
                      />
                    </th>
                  )}

                  {/* 8. Finish */}
                  {visibleCols.finish && (
                    <th
                      style={{ width: colWidths.finish }}
                      className="relative px-2 py-2.5 text-left font-medium select-none"
                    >
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground"
                        onClick={() => toggleSort("finish")}
                      >
                        Finish {renderSortIcon("finish")}
                      </button>
                      <div
                        onMouseDown={(e) => startResize("finish", e)}
                        className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
                      />
                    </th>
                  )}

                  {/* 9. Condition */}
                  {visibleCols.condition && (
                    <th
                      style={{ width: colWidths.condition }}
                      className="relative px-2 py-2.5 text-left font-medium select-none"
                    >
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground"
                        onClick={() => toggleSort("condition")}
                      >
                        Condition {renderSortIcon("condition")}
                      </button>
                      <div
                        onMouseDown={(e) => startResize("condition", e)}
                        className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
                      />
                    </th>
                  )}

                  {/* 10. Market Price */}
                  {visibleCols.price && (
                    <th
                      style={{ width: colWidths.price }}
                      className="relative px-2 py-2.5 text-right font-medium select-none"
                    >
                      <button
                        type="button"
                        className="ml-auto inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground"
                        onClick={() => toggleSort("price")}
                      >
                        Market Price {renderSortIcon("price")}
                      </button>
                      <div
                        onMouseDown={(e) => startResize("price", e)}
                        className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
                      />
                    </th>
                  )}

                  {/* 11. Status */}
                  <th
                    style={{ width: colWidths.status }}
                    className="relative px-2 py-2.5 text-left font-medium select-none"
                  >
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground"
                      onClick={() => toggleSort("status")}
                    >
                      Status {renderSortIcon("status")}
                    </button>
                    <div
                      onMouseDown={(e) => startResize("status", e)}
                      className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
                    />
                  </th>

                  {/* 12. Actions */}
                  <th
                    style={{ width: colWidths.actions }}
                    className="border-l border-border/60 px-2 py-2.5 text-right font-medium"
                  >
                    Actions
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y">
                {pagedRows.length === 0 ? (
                  <TableEmptyRow
                    colSpan={visibleColCount}
                    icon={<ScanLine className="h-4 w-4" />}
                    title={
                      items.length === 0
                        ? "No scanned cards in this session yet"
                        : "No cards match your current search or filters"
                    }
                    description={
                      items.length === 0
                        ? "Upload images above or scan via the Mobile QR code."
                        : "Try clearing the search or filters to see more cards."
                    }
                  />
                ) : (
                  pagedRows.map(({ item, fields, status }) => {
                    const card = item.matched_card ?? fields.topCandidate?.card ?? null;
                    const subtitleParts = [
                      fields.quantity > 1 ? `Qty ${fields.quantity}` : null,
                      fields.hasAnyOverride ? "Edited" : null,
                      fields.isSuggestedOnly
                        ? "Suggested match · confirm"
                        : item.matched_card
                          ? item.source_type.replace("_", " ")
                          : item.vision_raw?.cardName
                            ? "Partial match · review"
                            : item.error_message || item.review_reason || null,
                      item.confidence_score !== null
                        ? `${Math.round(item.confidence_score * 100)}%${item.vision_raw?.userConfirmed ? " (AI, user confirmed)" : ""}`
                        : item.vision_raw?.userConfirmed
                          ? "User confirmed"
                          : null,
                    ].filter(Boolean);

                    const isSelected = activeSelectedIds.has(item.id);
                    const formattedRarity = formatRarityLabel(fields.rarity);
                    const formattedFinish = formatFinishLabel(fields.finish);
                    const foilHighlight =
                      Boolean(fields.finish) && isFoilFinish(fields.finish);
                    const shortPriceSource = formatPriceSourceShort(
                      item.price_source
                    );

                    return (
                      <tr
                        key={item.id}
                        className={`group hover:bg-muted/30 transition-colors ${
                          isSelected ? "bg-primary/5" : "bg-card"
                        }`}
                      >
                        {/* 1. Checkbox */}
                        <td className="px-2 py-2.5 align-middle">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleOne(item.id)}
                            aria-label={`Select ${fields.cardName}`}
                          />
                        </td>

                        {/* 2. Card (Image + Name) */}
                        <td className="overflow-hidden border-r border-border/60 px-2 py-2.5 align-middle">
                          <CardPreview
                            imageUrl={item.front_signed_url}
                            backImageUrl={item.back_signed_url}
                            secondaryImageUrl={card?.image_url}
                            title={fields.cardName}
                            subtitle={subtitleParts.join(" · ")}
                            wrapTitle
                            wrapSubtitle
                            onTitleClick={() => onReviewItem(item)}
                            titleClickHint="Click to review & compare card"
                            className="max-w-full"
                          />
                        </td>

                        {/* 3. Game */}
                        {visibleCols.game && (
                          <td className="px-2 py-2.5 align-middle">
                            <span
                              className="block break-words font-medium text-[11px]"
                              title={getGameDisplayName(fields.gameSlug)}
                            >
                              {getGameDisplayName(fields.gameSlug)}
                            </span>
                            {fields.overriddenFields.gameSlug && (
                              <span className="block text-[9px] text-amber-500">
                                Edited
                              </span>
                            )}
                          </td>
                        )}

                        {/* 4. Set */}
                        {visibleCols.set && (
                          <td className="px-2 py-2.5 align-middle">
                            <span
                              className="block break-words font-medium text-foreground/90"
                              title={fields.setName || undefined}
                            >
                              {fields.setName || "—"}
                            </span>
                            {fields.overriddenFields.setName && (
                              <span className="block text-[9px] text-amber-500">
                                Edited
                              </span>
                            )}
                          </td>
                        )}

                        {/* 5. Card # */}
                        {visibleCols.number && (
                          <td className="px-2 py-2.5 align-middle">
                            <span className="break-words font-mono text-[11px] text-muted-foreground">
                              {fields.cardNumber || "—"}
                            </span>
                            {fields.overriddenFields.cardNumber && (
                              <span className="block text-[9px] text-amber-500">
                                Edited
                              </span>
                            )}
                          </td>
                        )}

                        {/* 6. Language */}
                        {visibleCols.language && (
                          <td className="px-2 py-2.5 align-middle">
                            <Badge
                              variant="outline"
                              className="text-[10px] font-medium uppercase px-1.5 py-0 h-5"
                            >
                              {fields.language || "—"}
                            </Badge>
                            {fields.overriddenFields.language && (
                              <span className="block text-[9px] text-amber-500 mt-0.5">
                                Edited
                              </span>
                            )}
                          </td>
                        )}

                        {/* 7. Rarity */}
                        {visibleCols.rarity && (
                          <td className="px-2 py-2.5 align-middle">
                            <span
                              className="block break-words"
                              title={formattedRarity}
                            >
                              {formattedRarity}
                            </span>
                            {fields.overriddenFields.rarity && (
                              <span className="block text-[9px] text-amber-500">
                                Edited
                              </span>
                            )}
                          </td>
                        )}

                        {/* 8. Finish */}
                        {visibleCols.finish && (
                          <td className="px-2 py-2.5 align-middle">
                            {fields.finish ? (
                              <Badge
                                variant={foilHighlight ? "secondary" : "outline"}
                                className="h-auto min-h-5 max-w-full whitespace-normal break-words px-1.5 py-0.5 text-left text-[10px] font-medium leading-tight"
                                title={formattedFinish}
                              >
                                {formattedFinish}
                              </Badge>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                            {isFinishUnconfirmed(item) && (
                              <span className="block text-[9px] font-medium text-amber-600 dark:text-amber-400 mt-0.5">
                                Finish needs confirmation
                              </span>
                            )}
                            {fields.overriddenFields.finish && (
                              <span className="block text-[9px] text-emerald-600 dark:text-emerald-400 mt-0.5">
                                Confirmed
                              </span>
                            )}
                            {item.matched_card && (
                              <select
                                aria-label="Change Finish"
                                disabled={updatingFinishId === item.id}
                                value=""
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val === "__unlisted__") {
                                    const custom = window.prompt(
                                      "Enter unlisted finish (e.g. Poké Ball Foil, Master Ball Foil, Cosmos Holo):"
                                    );
                                    if (custom && custom.trim()) {
                                      handleQuickFinishChange(item.id, custom.trim());
                                    }
                                  } else if (val) {
                                    handleQuickFinishChange(item.id, val);
                                  }
                                }}
                                className="mt-1 block w-full max-w-[115px] rounded border bg-background px-1 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
                              >
                                <option value="">
                                  {updatingFinishId === item.id
                                    ? "Saving..."
                                    : "Change Finish"}
                                </option>
                                {(
                                  (item.vision_raw?.foilDetection?.available_finishes
                                    ?.length ?? 0) > 0
                                    ? item.vision_raw!.foilDetection!.available_finishes
                                    : ["normal", "holofoil", "reverseHolofoil", "etched"]
                                ).map((fin) => (
                                  <option key={fin} value={fin}>
                                    {formatFinishLabel(fin)}
                                  </option>
                                ))}
                                <option value="__unlisted__">
                                  Other / Unlisted...
                                </option>
                              </select>
                            )}
                          </td>
                        )}

                        {/* 9. Condition */}
                        {visibleCols.condition && (
                          <td className="px-2 py-2.5 align-middle">
                            <span className="block break-words font-medium">
                              {formatConditionLabel(fields.condition)}
                            </span>
                            <span
                              className={`block text-[10px] ${
                                fields.overriddenFields.condition
                                  ? "text-amber-500"
                                  : "text-muted-foreground"
                              }`}
                            >
                              {fields.overriddenFields.condition
                                ? "Manual override"
                                : "Estimate"}
                            </span>
                          </td>
                        )}

                        {/* 10. Market Price */}
                        {visibleCols.price && (
                          <td className="px-2 py-2.5 align-middle text-right tabular-nums">
                            {item.market_price_snapshot !== null ? (
                              <div title={item.price_source || undefined}>
                                <p className="font-semibold text-foreground">
                                  ${Number(item.market_price_snapshot).toFixed(2)}
                                  {item.currency && item.currency !== "USD"
                                    ? ` ${item.currency}`
                                    : ""}
                                </p>
                                {shortPriceSource && (
                                  <p className="break-words text-[10px] text-muted-foreground">
                                    {shortPriceSource}
                                  </p>
                                )}
                              </div>
                            ) : isFinishUnconfirmed(item) ? (
                              <div title="Confirm the exact physical finish to unlock variant pricing">
                                <span className="block text-[10px] font-medium text-amber-600 dark:text-amber-400">
                                  Price needs confirmation
                                </span>
                                {item.vision_raw?.referencePriceRange && (
                                  <span className="block text-[10px] text-muted-foreground">
                                    Ref: $
                                    {item.vision_raw.referencePriceRange.min.toFixed(2)}
                                    {item.vision_raw.referencePriceRange.max >
                                    item.vision_raw.referencePriceRange.min
                                      ? `–$${item.vision_raw.referencePriceRange.max.toFixed(2)}`
                                      : ""}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <div title="No market price available yet">
                                <span className="text-muted-foreground font-medium">
                                  —
                                </span>
                                <span className="block text-[10px] text-muted-foreground/70">
                                  No price
                                </span>
                              </div>
                            )}
                          </td>
                        )}

                        {/* 11. Status */}
                        <td className="px-2 py-2.5 align-middle">
                          {status.key === "suggestions" ||
                          status.key === "needs_review" ||
                          status.key === "unidentified" ? (
                            <button
                              type="button"
                              onClick={() => onReviewItem(item)}
                              className="inline-flex focus:outline-none hover:opacity-85 transition-opacity"
                              title="Click to review match"
                            >
                              <StatusBadge
                                status={status.key}
                                label={status.label}
                                tone={status.tone}
                              />
                            </button>
                          ) : (
                            <StatusBadge
                              status={status.key}
                              label={status.label}
                              tone={status.tone}
                            />
                          )}
                        </td>

                        {/* 12. Actions */}
                        <td className="border-l border-border/60 px-2 py-2.5 align-middle text-right">
                          <div className="flex flex-wrap items-center justify-end gap-1">
                            {fields.isSuggestedOnly &&
                              fields.topCandidate?.card && (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="secondary"
                                  disabled={confirmingId === item.id}
                                  onClick={() =>
                                    handleQuickConfirmSuggestion(item)
                                  }
                                  title={`Confirm ${fields.topCandidate.card.card_name}`}
                                >
                                  {confirmingId === item.id ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Check className="h-3 w-3 mr-0.5" />
                                  )}
                                  Confirm
                                </Button>
                              )}
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() => onReviewItem(item)}
                            >
                              <Eye className="mr-1 h-3 w-3" />
                              Review
                            </Button>
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              onClick={() => setEditingItem(item)}
                              title="Edit card attributes"
                              aria-label={`Edit ${fields.cardName}`}
                            >
                              <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                            </Button>
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              onClick={() => onDeleteItem(item.id)}
                              title="Remove scan item"
                              aria-label={`Delete ${fields.cardName}`}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Responsive Card Layout */}
          <div className="md:hidden divide-y">
            {pagedRows.length === 0 ? (
              <TableEmptyContent
                icon={<ScanLine className="h-4 w-4" />}
                title={
                  items.length === 0
                    ? "No scanned cards in this session yet"
                    : "No cards match your current search or filters"
                }
                description={
                  items.length === 0
                    ? "Upload images above or scan via the Mobile QR code."
                    : "Try clearing the search or filters to see more cards."
                }
              />
            ) : (
              pagedRows.map(({ item, fields, status }) => {
                const card =
                  item.matched_card ?? fields.topCandidate?.card ?? null;
                return (
                  <div
                    key={item.id}
                    className={`p-3 space-y-2.5 ${
                      activeSelectedIds.has(item.id) ? "bg-primary/5" : ""
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={activeSelectedIds.has(item.id)}
                        onChange={() => toggleOne(item.id)}
                        aria-label={`Select ${fields.cardName}`}
                      />
                      <div className="flex-1 min-w-0">
                        <CardPreview
                          imageUrl={item.front_signed_url}
                          backImageUrl={item.back_signed_url}
                          secondaryImageUrl={card?.image_url}
                          title={fields.cardName}
                          subtitle={[
                            fields.gameSlug
                              ? fields.gameSlug.toUpperCase()
                              : null,
                            fields.setName || null,
                            fields.cardNumber ? `#${fields.cardNumber}` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                          wrapTitle
                          wrapSubtitle
                          onTitleClick={() => onReviewItem(item)}
                          titleClickHint="Click to review & compare card"
                        />
                      </div>
                      <StatusBadge
                        status={status.key}
                        label={status.label}
                        tone={status.tone}
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 text-[11px] pl-6">
                      <div>
                        <span className="text-muted-foreground block text-[10px]">
                          Language
                        </span>
                        <span className="uppercase font-medium">
                          {fields.language || "—"}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground block text-[10px]">
                          Rarity
                        </span>
                        <span className="block break-words">
                          {formatRarityLabel(fields.rarity)}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground block text-[10px]">
                          Finish
                        </span>
                        <span className="block break-words">
                          {formatFinishLabel(fields.finish)}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground block text-[10px]">
                          Condition
                        </span>
                        <span>{formatConditionLabel(fields.condition)}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground block text-[10px]">
                          Qty
                        </span>
                        <span className="tabular-nums">{fields.quantity}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground block text-[10px]">
                          Price
                        </span>
                        <span className="tabular-nums font-medium">
                          {item.market_price_snapshot !== null
                            ? `$${Number(item.market_price_snapshot).toFixed(2)}`
                            : "N/A"}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-1.5 pl-6">
                      {fields.isSuggestedOnly && fields.topCandidate?.card && (
                        <Button
                          type="button"
                          size="xs"
                          variant="secondary"
                          disabled={confirmingId === item.id}
                          onClick={() => handleQuickConfirmSuggestion(item)}
                        >
                          <Check className="mr-1 h-3 w-3" />
                          Confirm
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => setEditingItem(item)}
                      >
                        <Pencil className="mr-1 h-3 w-3" />
                        Edit
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => onReviewItem(item)}
                      >
                        <Eye className="mr-1 h-3 w-3" />
                        Review
                      </Button>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        onClick={() => onDeleteItem(item.id)}
                        aria-label={`Delete ${fields.cardName}`}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Pagination Footer */}
          {filteredRows.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-xs text-muted-foreground">
              <div className="flex items-center gap-2">
                <span>
                  Showing {pageStart + 1}–
                  {Math.min(pageStart + pageSize, filteredRows.length)} of{" "}
                  {filteredRows.length}
                </span>
                <Select
                  items={{
                    "25": "25 / page",
                    "50": "50 / page",
                    "100": "100 / page",
                  }}
                  value={String(pageSize)}
                  onValueChange={(v) => {
                    if (v) {
                      setPageSize(Number(v));
                      setPage(1);
                    }
                  }}
                >
                  <SelectTrigger className="h-7 w-28 text-xs">
                    <SelectValue>{pageSize} / page</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="25">25 / page</SelectItem>
                    <SelectItem value="50">50 / page</SelectItem>
                    <SelectItem value="100">100 / page</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Prev
                </Button>
                <span className="px-2 tabular-nums">
                  Page {safePage} of {totalPages}
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add All / Add Selected Confirmation Dialog */}
      <AddToInventoryDialog
        key={addDialogMode ?? "closed"}
        open={addDialogMode !== null}
        onOpenChange={(open) => {
          if (!open) setAddDialogMode(null);
        }}
        mode={addDialogMode ?? "all"}
        items={addDialogMode === "selected" ? selectedItems : items}
        locations={locations}
        onLocationCreated={(loc) => setLocations((prev) => [...prev, loc])}
        onCompleted={() => {
          setSelectedIds(new Set());
          onRefresh();
        }}
      />

      {/* Bulk Edit / Assign Location Dialog */}
      <BulkEditDialog
        key={bulkDialogMode ?? "closed"}
        open={bulkDialogMode !== null}
        onOpenChange={(open) => {
          if (!open) setBulkDialogMode(null);
        }}
        mode={bulkDialogMode ?? "edit"}
        selectedIds={Array.from(activeSelectedIds)}
        locations={locations}
        onUpdated={() => {
          onRefresh();
        }}
      />

      {/* Single-Card Inline Attribute Editor */}
      <InlineEditDialog
        key={editingItem?.id ?? "none"}
        item={editingItem}
        open={editingItem !== null}
        onOpenChange={(open) => {
          if (!open) setEditingItem(null);
        }}
        onSaved={() => {
          onRefresh();
        }}
      />
    </>
  );
}
