"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Boxes,
  Check,
  ChevronDown,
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
import { getUnconfiguredAdapterNotice } from "@/lib/scanning/game-registry";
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
import { CandidatePickerPopover } from "@/components/scanning/candidate-picker-popover";
import {
  applyCandidateToItem,
  buildCandidateSelectionPayload,
  isCandidatePickerAvailable,
} from "@/components/scanning/candidate-selection";
import type { CardIdentificationCandidate } from "@/config/games/types";
import type { CatalogCardResult } from "@/lib/scanning/types";
import { StatusBadge } from "@/components/shared/status-badge";
import { CardPreview } from "@/components/shared/card-preview";
import { ManualPriceControl } from "@/components/shared/manual-price-control";
import {
  formatTotalWithUnpriced,
  getEffectivePrice,
} from "@/lib/pricing/effective-price";
import {
  TableEmptyContent,
  TableEmptyRow,
} from "@/components/shared/table-empty-row";
import { useToast } from "@/components/shared/toast-provider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
  | "cost"
  | "status";

type ToggleableColumnKey =
  | "game"
  | "set"
  | "number"
  | "language"
  | "rarity"
  | "finish"
  | "condition"
  | "price"
  | "cost";

const DEFAULT_COLUMN_WIDTHS: Record<string, number> = {
  select: 34,
  card: 210,
  game: 118,
  set: 148,
  number: 102,
  language: 74,
  rarity: 126,
  finish: 126,
  condition: 122,
  price: 108,
  cost: 104,
  status: 112,
  actions: 136,
};

const STATUS_FILTER_LABELS: Record<string, string> = {
  all: "All Statuses",
  identified: "Identified",
  suggestions: "Suggestions Available",
  needs_review: "Needs Review",
  unidentified: "Unidentified",
  in_inventory: "In Inventory",
  processing_error: "Scan Failed",
};

function scanItemEffectivePrice(item: ScanItemRecord): number | null {
  return getEffectivePrice({
    manual_price: item.manual_price,
    market_price: item.market_price,
    market_price_snapshot: item.market_price_snapshot,
  });
}

function getGameDisplayName(slug: string): string {
  if (!slug) return "—";
  return (
    SUPPORTED_GAMES.find((g) => g.slug === slug)?.name ??
    slug.toUpperCase()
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
  { key: "cost", label: "Acquisition Cost" },
];

interface ScanResultsTableProps {
  sessionName: string;
  items: ScanItemRecord[];
  onRefresh: () => Promise<void> | void;
  onReviewItem: (item: ScanItemRecord) => void;
  onDeleteItem: (itemId: string) => Promise<void> | void;
  onRetryItem?: (item: ScanItemRecord) => Promise<void> | void;
}

export function ScanResultsTable({
  sessionName,
  items,
  onRefresh,
  onReviewItem,
  onDeleteItem,
  onRetryItem,
}: ScanResultsTableProps) {
  const { notify } = useToast();
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [optimisticSelections, setOptimisticSelections] = useState<
    Record<
      string,
      {
        candidate: CardIdentificationCandidate;
        catalogCard: CatalogCardResult | null;
      }
    >
  >({});
  const [candidatePicker, setCandidatePicker] = useState<{
    itemId: string;
    top: number;
    left: number;
  } | null>(null);
  const [candidateSavingId, setCandidateSavingId] = useState<string | null>(null);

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
  const [priceFilter, setPriceFilter] = useState<string>("all");
  const [savingCellKey, setSavingCellKey] = useState<string | null>(null);
  const tableContainerRef = useRef<HTMLDivElement | null>(null);

  // Sorting (upload order ascending by default so batch rows stay in place)
  const [sortCol, setSortCol] = useState<SortColumn>("created");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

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
    cost: true,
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
  const [customFinishTarget, setCustomFinishTarget] = useState<{
    itemId: string;
  } | null>(null);
  const [customFinishValue, setCustomFinishValue] = useState("");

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

  // Optimistically apply a clicked candidate until the refreshed session arrives.
  const effectiveItems = useMemo(
    () =>
      items.map((item) => {
        const pending = optimisticSelections[item.id];
        if (!pending) return item;
        return applyCandidateToItem(
          item,
          pending.candidate,
          pending.catalogCard
        );
      }),
    [items, optimisticSelections]
  );

  // Precompute resolved display rows for fast filter/sort
  const enrichedRows = useMemo(() => {
    return effectiveItems.map((item) => ({
      item,
      fields: resolveEffectiveCardFields(item),
      status: resolveDisplayRecognitionStatus(item),
    }));
  }, [effectiveItems]);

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
    priceFilter !== "all",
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
    setPriceFilter("all");
    setPage(1);
  }

  async function saveInlineCell(
    itemId: string,
    cellKey: string,
    payload: Record<string, unknown>
  ) {
    setSavingCellKey(`${itemId}:${cellKey}`);
    try {
      const res = await fetch(`/api/scanning/items/${itemId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        notify({
          variant: "error",
          title: "Could not save edit",
          description: json.error || "Please try again.",
        });
        return;
      }
      await onRefresh();
    } catch {
      notify({ variant: "error", title: "Network error while saving edit" });
    } finally {
      setSavingCellKey((curr) => (curr === `${itemId}:${cellKey}` ? null : curr));
    }
  }

  function handleSpreadsheetKeyDown(
    e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>,
    rowIdx: number,
    colIdx: number
  ) {
    const isSelect = e.currentTarget.tagName === "SELECT";
    const container = tableContainerRef.current;
    if (!container) return;

    let nextEl: HTMLElement | null = null;

    if (e.key === "ArrowDown" && !isSelect) {
      nextEl = container.querySelector<HTMLElement>(
        `[data-grid-row="${rowIdx + 1}"][data-grid-col="${colIdx}"]`
      );
    } else if (e.key === "ArrowUp" && !isSelect) {
      nextEl = container.querySelector<HTMLElement>(
        `[data-grid-row="${rowIdx - 1}"][data-grid-col="${colIdx}"]`
      );
    } else if (e.key === "ArrowRight") {
      if (
        isSelect ||
        (e.currentTarget instanceof HTMLInputElement &&
          (e.currentTarget.selectionStart === null ||
            e.currentTarget.selectionStart === e.currentTarget.value.length))
      ) {
        const rowCells = Array.from(
          container.querySelectorAll<HTMLElement>(
            `[data-grid-row="${rowIdx}"][data-grid-col]`
          )
        );
        nextEl =
          rowCells.find((el) => Number(el.dataset.gridCol) > colIdx) ?? null;
      } else {
        return;
      }
    } else if (e.key === "ArrowLeft") {
      if (
        isSelect ||
        (e.currentTarget instanceof HTMLInputElement &&
          (e.currentTarget.selectionStart === null ||
            e.currentTarget.selectionStart === 0))
      ) {
        const rowCells = Array.from(
          container.querySelectorAll<HTMLElement>(
            `[data-grid-row="${rowIdx}"][data-grid-col]`
          )
        );
        for (let i = rowCells.length - 1; i >= 0; i--) {
          if (Number(rowCells[i].dataset.gridCol) < colIdx) {
            nextEl = rowCells[i];
            break;
          }
        }
      } else {
        return;
      }
    } else if (e.key === "Enter" && !isSelect) {
      e.currentTarget.blur();
      nextEl = container.querySelector<HTMLElement>(
        `[data-grid-row="${rowIdx + 1}"][data-grid-col="${colIdx}"]`
      );
    } else {
      return;
    }

    if (nextEl) {
      e.preventDefault();
      nextEl.focus();
      if (nextEl instanceof HTMLInputElement) {
        nextEl.select();
      }
    }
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
      if (priceFilter !== "all") {
        const p = scanItemEffectivePrice(item);
        if (priceFilter === "no_price" && p !== null) return false;
        if (priceFilter === "under_5" && (p === null || p >= 5)) return false;
        if (priceFilter === "5_to_25" && (p === null || p < 5 || p >= 25)) return false;
        if (priceFilter === "25_to_100" && (p === null || p < 25 || p >= 100)) return false;
        if (priceFilter === "100_plus" && (p === null || p < 100)) return false;
      }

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
            ((scanItemEffectivePrice(a.item) ?? -1) -
              (scanItemEffectivePrice(b.item) ?? -1)) *
            dir
          );
        case "cost":
          return (
            ((a.fields.acquisitionCost ?? -1) -
              (b.fields.acquisitionCost ?? -1)) *
            dir
          );
        case "status":
          return a.status.label.localeCompare(b.status.label) * dir;
        case "created":
        default: {
          const aBatch =
            typeof a.item.batch_index === "number" ? a.item.batch_index : null;
          const bBatch =
            typeof b.item.batch_index === "number" ? b.item.batch_index : null;
          if (aBatch !== null && bBatch !== null && aBatch !== bBatch) {
            return (aBatch - bBatch) * dir;
          }
          if (aBatch !== null && bBatch === null) return -1 * dir;
          if (aBatch === null && bBatch !== null) return 1 * dir;
          return (a.item.created_at ?? "").localeCompare(b.item.created_at ?? "") * dir;
        }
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
    priceFilter,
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
    let unpricedCount = 0;
    for (const r of enrichedRows) {
      counts[r.status.key] += 1;
      const price = scanItemEffectivePrice(r.item);
      if (price !== null) {
        estValue += price * r.fields.quantity;
        pricedCount += 1;
      } else {
        unpricedCount += 1;
      }
    }
    return { counts, estValue, pricedCount, unpricedCount };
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

  async function handleRetryScan(item: ScanItemRecord) {
    setRetryingId(item.id);
    try {
      if (onRetryItem) {
        await onRetryItem(item);
        return;
      }
      const res = await fetch(`/api/scanning/items/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retry" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify({
          variant: "error",
          title: "Retry failed",
          description: json.error || "Please try again.",
        });
        return;
      }
      notify({ variant: "success", title: "Card re-queued for scanning" });
      await onRefresh();
    } catch {
      notify({ variant: "error", title: "Network error while retrying scan" });
    } finally {
      setRetryingId(null);
    }
  }

  function toggleCandidatePicker(
    itemId: string,
    event: React.MouseEvent<HTMLButtonElement>
  ) {
    event.stopPropagation();
    if (candidatePicker?.itemId === itemId) {
      setCandidatePicker(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const popoverWidth = 380;
    const left = Math.max(
      8,
      Math.min(rect.right - popoverWidth, window.innerWidth - popoverWidth - 8)
    );
    const top = Math.max(
      8,
      Math.min(rect.bottom + 6, window.innerHeight - 430)
    );
    setCandidatePicker({ itemId, top, left });
  }

  async function handleSelectCandidate(
    item: ScanItemRecord,
    candidate: CardIdentificationCandidate,
    catalogCard?: CatalogCardResult | null
  ) {
    setCandidateSavingId(item.id);
    setOptimisticSelections((prev) => ({
      ...prev,
      [item.id]: { candidate, catalogCard: catalogCard ?? null },
    }));
    const clearOptimistic = () =>
      setOptimisticSelections((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    try {
      const payload = buildCandidateSelectionPayload(
        item,
        candidate,
        catalogCard ?? null
      );
      const res = await fetch(`/api/scanning/items/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        clearOptimistic();
        notify({
          variant: "error",
          title: "Could not save selected match",
          description: json.error || "Please try again.",
        });
        return;
      }
      setCandidatePicker(null);
      notify({
        variant: "success",
        title: `Matched "${candidate.name || "card"}"`,
        description: "Row updated and saved to the database.",
      });
      try {
        await onRefresh();
        clearOptimistic();
      } catch {
        // The PATCH succeeded; keep the optimistic row until the next refresh.
      }
    } catch {
      clearOptimistic();
      notify({
        variant: "error",
        title: "Network error while saving matched card",
      });
    } finally {
      setCandidateSavingId(null);
    }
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
  const candidatePickerItem = candidatePicker
    ? (items.find((i) => i.id === candidatePicker.itemId) ?? null)
    : null;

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
                    Est. Value:{" "}
                    {formatTotalWithUnpriced(
                      statusCounts.estValue,
                      "USD",
                      statusCounts.unpricedCount
                    )}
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
                nativeButton={false}
                render={
                  <Link
                    href={
                      items[0]?.session_id
                        ? `/listings/studio?sessionId=${encodeURIComponent(items[0].session_id)}`
                        : "/listings/studio"
                    }
                  />
                }
              >
                List in Studio →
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
                  {
                    key: "processing_error",
                    label: "Scan Failed",
                    count: statusCounts.counts.processing_error,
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
                  Scan Failed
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
                          cost: true,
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

          {/* Expandable Column-Specific Filter Row (Game, Set, Language, Rarity, Finish, Condition, Market Price) */}
          {showFilters && (
            <div className="grid gap-2 grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 rounded-md border bg-muted/30 p-2.5">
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

              <Select
                value={priceFilter}
                onValueChange={(v) => {
                  if (v) {
                    setPriceFilter(v);
                    setPage(1);
                  }
                }}
              >
                <SelectTrigger className="h-7 text-xs">
                  <SelectValue>
                    {priceFilter === "all"
                      ? "All Prices"
                      : priceFilter === "under5"
                        ? "Under $5"
                        : priceFilter === "5to25"
                          ? "$5 – $25"
                          : priceFilter === "25to100"
                            ? "$25 – $100"
                            : priceFilter === "over100"
                              ? "$100+"
                              : "No Price"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Prices</SelectItem>
                  <SelectItem value="under5">Under $5</SelectItem>
                  <SelectItem value="5to25">$5 – $25</SelectItem>
                  <SelectItem value="25to100">$25 – $100</SelectItem>
                  <SelectItem value="over100">$100+</SelectItem>
                  <SelectItem value="none">No Price</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
        </CardHeader>

        <CardContent className="p-0">
          {/* Desktop Resizable Scrollable Spreadsheet Table */}
          <div
            ref={tableContainerRef}
            className="hidden md:block w-full max-w-full overflow-x-auto max-h-[640px] overflow-y-auto"
          >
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
                {visibleCols.cost && <col style={{ width: colWidths.cost }} />}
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

                  {/* 10B. Acquisition Cost */}
                  {visibleCols.cost && (
                    <th
                      style={{ width: colWidths.cost }}
                      className="relative px-2 py-2.5 text-right font-medium select-none"
                    >
                      <button
                        type="button"
                        className="ml-auto inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground"
                        onClick={() => toggleSort("cost")}
                      >
                        Acq. Cost {renderSortIcon("cost")}
                      </button>
                      <div
                        onMouseDown={(e) => startResize("cost", e)}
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
                  pagedRows.map(({ item, fields, status }, rowIdx) => {
                    const card = item.matched_card ?? fields.topCandidate?.card ?? null;
                    const diagnosticReason =
                      item.diagnosticReason ?? item.diagnostic_reason ?? null;
                    const subtitleParts = [
                      fields.quantity > 1 ? `Qty ${fields.quantity}` : null,
                      fields.hasAnyOverride ? "Edited" : null,
                      fields.isSuggestedOnly
                        ? "Suggested match"
                        : item.matched_card
                          ? item.source_type.replace("_", " ")
                          : item.vision_raw?.cardName
                            ? "Partial match"
                            : null,
                      status.key === "processing_error"
                        ? item.error_message ||
                          item.review_reason ||
                          "Scan failed"
                        : null,
                      item.confidence_score !== null
                        ? `${Math.round(item.confidence_score * 100)}%`
                        : item.vision_raw?.userConfirmed
                          ? "Confirmed"
                          : null,
                    ].filter(Boolean);

                    const isSelected = activeSelectedIds.has(item.id);
                    const shortPriceSource = formatPriceSourceShort(
                      item.price_source
                    );
                    const cellInputClass =
                      "h-7 w-full rounded border border-transparent bg-transparent px-1.5 text-xs text-foreground transition-colors hover:border-border/80 focus:border-primary focus:bg-background focus:outline-none focus:ring-1 focus:ring-primary/30";
                    const cellSelectClass =
                      "h-7 w-full rounded border border-transparent bg-transparent px-1 text-xs text-foreground transition-colors hover:border-border/80 focus:border-primary focus:bg-background focus:outline-none focus:ring-1 focus:ring-primary/30 cursor-pointer";

                    const finishOptions = Array.from(
                      new Set([
                        ...(fields.finish ? [fields.finish] : []),
                        ...((item.vision_raw?.foilDetection?.available_finishes
                          ?.length ?? 0) > 0
                          ? item.vision_raw!.foilDetection!.available_finishes
                          : [
                              "normal",
                              "holofoil",
                              "reverseHolofoil",
                              "etched",
                              "foil",
                            ]),
                      ])
                    );

                    const thumbSrc =
                      item.front_signed_url || card?.image_url || null;
                    const canPickCandidate = isCandidatePickerAvailable(item);

                    return (
                      <tr
                        key={item.id}
                        className={`group hover:bg-muted/30 transition-colors ${
                          isSelected ? "bg-primary/5" : "bg-card"
                        }`}
                      >
                        {/* 1. Checkbox */}
                        <td className="px-2 py-2 align-middle">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleOne(item.id)}
                            aria-label={`Select ${fields.cardName}`}
                          />
                        </td>

                        {/* 2. Card (Thumbnail + Inline Editable Name) */}
                        <td className="overflow-hidden border-r border-border/60 px-2 py-2 align-middle">
                          <div className="flex items-center gap-2 min-w-0">
                            <button
                              type="button"
                              onClick={() => onReviewItem(item)}
                              title="Click to inspect & compare card"
                              className="relative h-10 w-7 shrink-0 overflow-hidden rounded border bg-muted/40 hover:ring-2 hover:ring-primary/40 transition-all"
                            >
                              {thumbSrc ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={thumbSrc}
                                  alt={fields.cardName}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <span className="flex h-full w-full items-center justify-center text-[9px] text-muted-foreground">
                                  Img
                                </span>
                              )}
                            </button>
                            <div className="min-w-0 flex-1">
                              <input
                                key={`${item.id}-name-${fields.cardName}`}
                                type="text"
                                defaultValue={fields.cardName}
                                aria-label="Card name"
                                data-grid-row={rowIdx}
                                data-grid-col={0}
                                onKeyDown={(e) =>
                                  handleSpreadsheetKeyDown(e, rowIdx, 0)
                                }
                                onBlur={(e) => {
                                  const next = e.currentTarget.value.trim();
                                  if (next && next !== fields.cardName) {
                                    void saveInlineCell(item.id, "cardName", {
                                      action: "update",
                                      manualOverrides: { cardName: next },
                                    });
                                  }
                                }}
                                className={`${cellInputClass} font-medium`}
                              />
                              {subtitleParts.length > 0 && (
                                <p
                                  className="truncate px-1.5 text-[10px] text-muted-foreground"
                                  title={subtitleParts.join(" · ")}
                                >
                                  {subtitleParts.join(" · ")}
                                </p>
                              )}
                              {diagnosticReason && (
                                <p
                                  className="truncate px-1.5 text-[10px] text-muted-foreground/80"
                                  title={diagnosticReason}
                                  data-diagnostic-reason="true"
                                >
                                  {diagnosticReason}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* 3. Game (Inline Select) */}
                        {visibleCols.game && (
                          <td className="px-1.5 py-2 align-middle">
                            <select
                              aria-label="Game"
                              value={fields.gameSlug || ""}
                              data-grid-row={rowIdx}
                              data-grid-col={1}
                              disabled={savingCellKey === `${item.id}:gameSlug`}
                              onKeyDown={(e) =>
                                handleSpreadsheetKeyDown(e, rowIdx, 1)
                              }
                              onChange={(e) => {
                                const next = e.target.value;
                                if (next !== fields.gameSlug) {
                                  void saveInlineCell(item.id, "gameSlug", {
                                    action: "update",
                                    manualOverrides: { gameSlug: next },
                                  });
                                }
                              }}
                              className={`${cellSelectClass} font-medium`}
                            >
                              {!fields.gameSlug && (
                                <option value="">Select game...</option>
                              )}
                              {SUPPORTED_GAMES.map((g) => (
                                <option key={g.slug} value={g.slug}>
                                  {g.name}
                                </option>
                              ))}
                            </select>
                            {getUnconfiguredAdapterNotice(fields.gameSlug) && (
                              <Badge
                                variant="outline"
                                className="mt-1 block w-fit whitespace-normal text-[10px] font-normal"
                              >
                                {getUnconfiguredAdapterNotice(fields.gameSlug)}
                              </Badge>
                            )}
                          </td>
                        )}

                        {/* 4. Set (Inline Input) */}
                        {visibleCols.set && (
                          <td className="px-1.5 py-2 align-middle">
                            <input
                              key={`${item.id}-set-${fields.setName}`}
                              type="text"
                              defaultValue={fields.setName || ""}
                              placeholder="Set name"
                              aria-label="Set name"
                              data-grid-row={rowIdx}
                              data-grid-col={2}
                              onKeyDown={(e) =>
                                handleSpreadsheetKeyDown(e, rowIdx, 2)
                              }
                              onBlur={(e) => {
                                const next = e.currentTarget.value.trim();
                                if (next !== (fields.setName || "")) {
                                  void saveInlineCell(item.id, "setName", {
                                    action: "update",
                                    manualOverrides: { setName: next || null },
                                  });
                                }
                              }}
                              className={cellInputClass}
                            />
                          </td>
                        )}

                        {/* 5. Card # (Inline Input) */}
                        {visibleCols.number && (
                          <td className="px-1.5 py-2 align-middle">
                            <input
                              key={`${item.id}-num-${fields.cardNumber}`}
                              type="text"
                              defaultValue={fields.cardNumber || ""}
                              placeholder="#"
                              aria-label="Card number"
                              data-grid-row={rowIdx}
                              data-grid-col={3}
                              onKeyDown={(e) =>
                                handleSpreadsheetKeyDown(e, rowIdx, 3)
                              }
                              onBlur={(e) => {
                                const next = e.currentTarget.value.trim();
                                if (next !== (fields.cardNumber || "")) {
                                  void saveInlineCell(item.id, "cardNumber", {
                                    action: "update",
                                    manualOverrides: {
                                      cardNumber: next || null,
                                    },
                                  });
                                }
                              }}
                              className={`${cellInputClass} font-mono text-[11px]`}
                            />
                          </td>
                        )}

                        {/* 6. Language (Inline Select) */}
                        {visibleCols.language && (
                          <td className="px-1.5 py-2 align-middle">
                            <select
                              aria-label="Language"
                              value={(fields.language || "EN").toUpperCase()}
                              data-grid-row={rowIdx}
                              data-grid-col={4}
                              disabled={savingCellKey === `${item.id}:language`}
                              onKeyDown={(e) =>
                                handleSpreadsheetKeyDown(e, rowIdx, 4)
                              }
                              onChange={(e) => {
                                const next = e.target.value;
                                if (
                                  next !==
                                  (fields.language || "EN").toUpperCase()
                                ) {
                                  void saveInlineCell(item.id, "language", {
                                    action: "update",
                                    languageOverride: next,
                                  });
                                }
                              }}
                              className={`${cellSelectClass} uppercase font-medium`}
                            >
                              {["EN", "JA", "FR", "DE", "ES", "IT", "PT", "KO", "ZH"].map(
                                (lang) => (
                                  <option key={lang} value={lang}>
                                    {lang}
                                  </option>
                                )
                              )}
                            </select>
                          </td>
                        )}

                        {/* 7. Rarity (Inline Input) */}
                        {visibleCols.rarity && (
                          <td className="px-1.5 py-2 align-middle">
                            <input
                              key={`${item.id}-rarity-${fields.rarity}`}
                              type="text"
                              defaultValue={fields.rarity || ""}
                              placeholder="Rarity"
                              aria-label="Rarity"
                              data-grid-row={rowIdx}
                              data-grid-col={5}
                              onKeyDown={(e) =>
                                handleSpreadsheetKeyDown(e, rowIdx, 5)
                              }
                              onBlur={(e) => {
                                const next = e.currentTarget.value.trim();
                                if (next !== (fields.rarity || "")) {
                                  void saveInlineCell(item.id, "rarity", {
                                    action: "update",
                                    manualOverrides: { rarity: next || null },
                                  });
                                }
                              }}
                              className={cellInputClass}
                            />
                          </td>
                        )}

                        {/* 8. Finish (Single Clean Inline Select) */}
                        {visibleCols.finish && (
                          <td className="px-1.5 py-2 align-middle">
                            <select
                              aria-label="Finish"
                              value={fields.finish || ""}
                              data-grid-row={rowIdx}
                              data-grid-col={6}
                              disabled={
                                updatingFinishId === item.id ||
                                savingCellKey === `${item.id}:finish`
                              }
                              onKeyDown={(e) =>
                                handleSpreadsheetKeyDown(e, rowIdx, 6)
                              }
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === "__unlisted__") {
                                  // Keep the select on the current value while the
                                  // custom-finish dialog is open.
                                  e.currentTarget.value = fields.finish || "";
                                  setCustomFinishValue("");
                                  setCustomFinishTarget({ itemId: item.id });
                                } else if (val && val !== fields.finish) {
                                  void handleQuickFinishChange(item.id, val);
                                }
                              }}
                              className={`${cellSelectClass} ${
                                isFinishUnconfirmed(item)
                                  ? "border-amber-500/40 bg-amber-500/5 text-amber-700 dark:text-amber-300"
                                  : ""
                              }`}
                            >
                              {!fields.finish && (
                                <option value="">Select finish...</option>
                              )}
                              {finishOptions.map((fin) => (
                                <option key={fin} value={fin}>
                                  {formatFinishLabel(fin)}
                                </option>
                              ))}
                              <option value="__unlisted__">
                                Other / Custom...
                              </option>
                            </select>
                            {isFinishUnconfirmed(item) && (
                              <span className="block px-1 text-[9px] font-medium text-amber-600 dark:text-amber-400">
                                Confirm finish
                              </span>
                            )}
                          </td>
                        )}

                        {/* 9. Condition (Inline Select) */}
                        {visibleCols.condition && (
                          <td className="px-1.5 py-2 align-middle">
                            <select
                              aria-label="Condition"
                              value={fields.condition || "near_mint"}
                              data-grid-row={rowIdx}
                              data-grid-col={7}
                              disabled={savingCellKey === `${item.id}:condition`}
                              onKeyDown={(e) =>
                                handleSpreadsheetKeyDown(e, rowIdx, 7)
                              }
                              onChange={(e) => {
                                const next = e.target.value;
                                if (next !== fields.condition) {
                                  void saveInlineCell(item.id, "condition", {
                                    action: "update",
                                    conditionOverride: next,
                                  });
                                }
                              }}
                              className={`${cellSelectClass} font-medium`}
                            >
                              {fields.condition === "review_required" && (
                                <option value="review_required">
                                  Review Required
                                </option>
                              )}
                              <option value="near_mint">Near Mint</option>
                              <option value="lightly_played">Lightly Played</option>
                              <option value="moderately_played">
                                Moderately Played
                              </option>
                              <option value="heavily_played">Heavily Played</option>
                              <option value="damaged">Damaged</option>
                            </select>
                          </td>
                        )}

                        {/* 10. Market Price */}
                        {visibleCols.price && (
                          <td className="px-2 py-2 align-middle text-right tabular-nums">
                            <div title={item.price_source || undefined}>
                              <ManualPriceControl
                                target="scan_item"
                                itemId={item.id}
                                manualPrice={item.manual_price}
                                marketPrice={item.market_price}
                                legacyPrice={item.market_price_snapshot}
                                currency={item.currency}
                                compact
                                onSaved={onRefresh}
                              />
                              {isFinishUnconfirmed(item) && (
                                <span
                                  className="block text-[10px] font-medium text-amber-600 dark:text-amber-400"
                                  title="Confirm the exact physical finish to unlock variant pricing"
                                >
                                  Confirm finish
                                </span>
                              )}
                              {shortPriceSource && (
                                <p className="truncate text-[10px] text-muted-foreground">
                                  {shortPriceSource}
                                </p>
                              )}
                            </div>
                          </td>
                        )}

                        {/* 10B. Acquisition Cost (Inline Editable Decimal Input) */}
                        {visibleCols.cost && (
                          <td className="px-1.5 py-2 align-middle text-right tabular-nums">
                            <div className="relative flex items-center">
                              <span className="pointer-events-none absolute left-1.5 text-[11px] text-muted-foreground">
                                $
                              </span>
                              <input
                                key={`${item.id}-cost-${fields.acquisitionCost ?? ""}`}
                                type="text"
                                inputMode="decimal"
                                defaultValue={
                                  fields.acquisitionCost !== null &&
                                  fields.acquisitionCost !== undefined
                                    ? Number(fields.acquisitionCost).toFixed(2)
                                    : ""
                                }
                                placeholder="0.00"
                                aria-label="Acquisition cost"
                                data-grid-row={rowIdx}
                                data-grid-col={8}
                                onKeyDown={(e) =>
                                  handleSpreadsheetKeyDown(e, rowIdx, 8)
                                }
                                onBlur={(e) => {
                                  const raw = e.currentTarget.value
                                    .replace(/[$,\s]/g, "")
                                    .trim();
                                  if (!raw) {
                                    if (fields.acquisitionCost !== null) {
                                      void saveInlineCell(item.id, "cost", {
                                        action: "update",
                                        manualOverrides: {
                                          acquisitionCost: null,
                                        },
                                      });
                                    }
                                    return;
                                  }
                                  const num = Number(raw);
                                  if (
                                    Number.isFinite(num) &&
                                    num >= 0 &&
                                    num !== fields.acquisitionCost
                                  ) {
                                    void saveInlineCell(item.id, "cost", {
                                      action: "update",
                                      manualOverrides: {
                                        acquisitionCost: Number(num.toFixed(2)),
                                      },
                                    });
                                  }
                                }}
                                className={`${cellInputClass} pl-4 text-right font-mono`}
                              />
                            </div>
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
                            {canPickCandidate && (
                              <Button
                                type="button"
                                size="xs"
                                variant="secondary"
                                data-candidate-picker-trigger
                                aria-expanded={candidatePicker?.itemId === item.id}
                                onClick={(e) =>
                                  toggleCandidatePicker(item.id, e)
                                }
                                title="Pick a match from the top candidates"
                              >
                                <ChevronDown className="mr-0.5 h-3 w-3" />
                                Select Match
                              </Button>
                            )}
                            {status.key === "processing_error" && (
                              <Button
                                type="button"
                                size="xs"
                                variant="secondary"
                                disabled={retryingId === item.id}
                                onClick={() => handleRetryScan(item)}
                                title="Retry this scan"
                              >
                                {retryingId === item.id ? (
                                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                                ) : (
                                  <RotateCcw className="mr-1 h-3 w-3" />
                                )}
                                Retry
                              </Button>
                            )}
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
                const diagnosticReason =
                  item.diagnosticReason ?? item.diagnostic_reason ?? null;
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
                        {getUnconfiguredAdapterNotice(fields.gameSlug) && (
                          <Badge
                            variant="outline"
                            className="ml-6 mt-1 whitespace-normal text-[10px] font-normal"
                          >
                            {getUnconfiguredAdapterNotice(fields.gameSlug)}
                          </Badge>
                        )}
                      </div>
                      <StatusBadge
                        status={status.key}
                        label={status.label}
                        tone={status.tone}
                      />
                    </div>

                    {status.key === "processing_error" && (
                      <p className="pl-6 text-[11px] text-destructive">
                        {item.error_message ||
                          item.review_reason ||
                          "Scan failed"}
                      </p>
                    )}
                    {diagnosticReason && (
                      <p
                        className="pl-6 text-[10px] text-muted-foreground"
                        title={diagnosticReason}
                      >
                        {diagnosticReason}
                      </p>
                    )}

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
                        <ManualPriceControl
                          target="scan_item"
                          itemId={item.id}
                          manualPrice={item.manual_price}
                          marketPrice={item.market_price}
                          legacyPrice={item.market_price_snapshot}
                          currency={item.currency}
                          onSaved={onRefresh}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-1.5 pl-6">
                      {isCandidatePickerAvailable(item) && (
                        <Button
                          type="button"
                          size="xs"
                          variant="secondary"
                          data-candidate-picker-trigger
                          aria-expanded={candidatePicker?.itemId === item.id}
                          onClick={(e) => toggleCandidatePicker(item.id, e)}
                        >
                          <ChevronDown className="mr-0.5 h-3 w-3" />
                          Select Match
                        </Button>
                      )}
                      {status.key === "processing_error" && (
                        <Button
                          type="button"
                          size="xs"
                          variant="secondary"
                          disabled={retryingId === item.id}
                          onClick={() => handleRetryScan(item)}
                        >
                          {retryingId === item.id ? (
                            <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                          ) : (
                            <RotateCcw className="mr-1 h-3 w-3" />
                          )}
                          Retry
                        </Button>
                      )}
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

      {candidatePicker && candidatePickerItem && (
        <CandidatePickerPopover
          key={candidatePicker.itemId}
          item={candidatePickerItem}
          anchor={{ top: candidatePicker.top, left: candidatePicker.left }}
          saving={candidateSavingId === candidatePickerItem.id}
          onClose={() => setCandidatePicker(null)}
          onSelect={(candidate, catalogCard) =>
            handleSelectCandidate(candidatePickerItem, candidate, catalogCard)
          }
        />
      )}

      {/* Add All / Add Selected Confirmation Dialog */}
      <AddToInventoryDialog
        key={`add-inventory:${addDialogMode ?? "closed"}`}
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
        key={`bulk-edit:${bulkDialogMode ?? "closed"}`}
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
        key={`inline-edit:${editingItem?.id ?? "closed"}`}
        item={editingItem}
        open={editingItem !== null}
        onOpenChange={(open) => {
          if (!open) setEditingItem(null);
        }}
        onSaved={() => {
          onRefresh();
        }}
      />

      {/* Custom Finish Dialog */}
      <Dialog
        open={customFinishTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCustomFinishTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Custom finish</DialogTitle>
            <DialogDescription>
              Enter a finish name for this card. It is saved to the card right
              away.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="custom-finish-input" className="text-xs font-medium">
              Finish name
            </Label>
            <Input
              id="custom-finish-input"
              autoFocus
              value={customFinishValue}
              placeholder="e.g. Poké Ball Foil, Master Ball Foil, Cosmos Holo"
              onChange={(e) => setCustomFinishValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  const next = customFinishValue.trim();
                  if (!customFinishTarget || !next) return;
                  const itemId = customFinishTarget.itemId;
                  setCustomFinishTarget(null);
                  void handleQuickFinishChange(itemId, next);
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setCustomFinishTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!customFinishValue.trim()}
              onClick={() => {
                const next = customFinishValue.trim();
                if (!customFinishTarget || !next) return;
                const itemId = customFinishTarget.itemId;
                setCustomFinishTarget(null);
                void handleQuickFinishChange(itemId, next);
              }}
            >
              Save finish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
