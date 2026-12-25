"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Download,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Upload,
} from "lucide-react";
import { buildInventoryTemplateCsv } from "@/lib/inventory/csv";
import { getPlatformOptions } from "@/lib/inventory/import/formats";
import {
  IMPORT_CONDITIONS,
  IMPORT_FIELDS,
  type ColumnMapping,
  type DuplicateStrategy,
  type ExistingLocationOption,
  type ImportDetailResponse,
  type ImportDetailRow,
  type ImportField,
  type ImportHistoryRecord,
  type ImportPreviewResponse,
  type ImportPreviewRow,
  type ImportRowOverride,
  type LocationMappingEntry,
  type PlatformId,
} from "@/lib/inventory/import/types";
import type { CatalogCardResult } from "@/lib/scanning/types";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import { formatConditionLabel } from "@/components/scanning/types";
import {
  SortableHeader,
  TableColumnsMenu,
  TablePagination,
  useSortableRows,
  useTablePrefs,
  type TableColumnDef,
} from "@/components/shared/data-table";
import { TableEmptyRow } from "@/components/shared/table-empty-row";
import { ConfirmationDialog } from "@/components/shared/confirmation-dialog";
import { CardPreview } from "@/components/shared/card-preview";
import { EnlargeableCardThumbnail } from "@/components/shared/card-image-lightbox";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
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

interface CsvImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
  initialLocationId?: string;
}

interface RollbackSummary {
  status: string;
  reverted: number;
  blocked: number;
  message: string;
  details: Array<{
    rowIndex: number;
    cardName: string | null;
    ok: boolean;
    reason: string | null;
  }>;
}

const STEP_LABELS = [
  "Platform",
  "Upload CSV",
  "Column mapping",
  "Match review",
  "Duplicates & locations",
  "Preview & confirm",
  "Results",
];

const FIELD_LABELS: Record<ImportField, string> = {
  cardName: "Card Name",
  game: "Game",
  setName: "Set",
  setCode: "Set Code",
  collectorNumber: "Collector Number",
  rarity: "Rarity",
  language: "Language",
  finish: "Finish",
  printing: "Printing",
  edition: "Edition",
  condition: "Condition",
  quantity: "Quantity",
  sku: "SKU",
  productId: "Product ID",
  tcgplayerProductId: "TCGplayer Product ID",
  tcgplayerSkuId: "TCGplayer SKU ID",
  scryfallId: "Scryfall ID",
  marketPrice: "Market Price",
  listingPrice: "Listing Price",
  acquisitionCost: "Acquisition Cost",
  currency: "Currency",
  location: "Inventory Location",
  imageUrl: "Image URL",
  marketplaceListingId: "Marketplace Listing ID",
};

const STATUS_STYLES: Record<string, string> = {
  matched: "border-emerald-300 bg-emerald-50 text-emerald-800",
  needs_review: "border-amber-300 bg-amber-50 text-amber-800",
  unmatched: "border-orange-300 bg-orange-50 text-orange-800",
  invalid: "border-red-300 bg-red-50 text-red-800",
  imported: "border-emerald-300 bg-emerald-50 text-emerald-800",
  updated: "border-sky-300 bg-sky-50 text-sky-800",
  skipped: "border-slate-300 bg-slate-50 text-slate-700",
  failed: "border-red-300 bg-red-50 text-red-800",
  pending: "border-slate-300 bg-slate-50 text-slate-700",
  reverted: "border-violet-300 bg-violet-50 text-violet-800",
};

const GAME_ITEMS: Record<string, string> = Object.fromEntries(
  SUPPORTED_GAMES.map((game) => [game.slug, game.name])
);
const CONDITION_ITEMS: Record<string, string> = Object.fromEntries(
  IMPORT_CONDITIONS.map((condition) => [condition, formatConditionLabel(condition)])
);
const PLATFORM_ITEMS: Record<string, string> = Object.fromEntries(
  getPlatformOptions().map((option) => [option.id, option.name])
);
const DUPLICATE_STRATEGY_ITEMS: Record<string, string> = {
  skip: "Skip existing records",
  merge: "Merge with compatible existing inventory",
  add_new: "Add as new inventory",
};
const LOCATION_ACTION_ITEMS: Record<string, string> = {
  existing: "Map to existing",
  create: "Create missing location",
  default: "Use default location",
  unassigned: "Leave unassigned",
};

function labelLocationOptions(
  locations: ExistingLocationOption[],
  noneLabel: string,
  prefix = ""
): Record<string, string> {
  return {
    none: noneLabel,
    ...Object.fromEntries(
      locations.map((location) => [
        location.id,
        `${prefix}${location.code} — ${location.path}`,
      ])
    ),
  };
}

function rowStatus(row: ImportPreviewRow): string {
  if (row.errors.length > 0) return "invalid";
  return row.match.status;
}

function statusLabel(status: string): string {
  return status.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function csvEscape(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function downloadUnresolvedRows(detail: ImportDetailResponse) {
  const unresolved = detail.rows.filter((row) =>
    ["invalid", "unmatched", "needs_review", "failed"].includes(row.status)
  );
  if (unresolved.length === 0) return;
  const headers = Array.from(
    new Set(unresolved.flatMap((row) => Object.keys(row.raw_row ?? {})))
  );
  const lines = [headers.map(csvEscape).join(",")];
  for (const row of unresolved) {
    const raw = row.raw_row ?? {};
    lines.push(headers.map((header) => csvEscape(String(raw[header] ?? ""))).join(","));
  }
  const blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `deckledger-unresolved-import-${detail.import.id.slice(0, 8)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function CsvImportDialog({
  open,
  onOpenChange,
  onImported,
  initialLocationId = "none",
}: CsvImportDialogProps) {
  const [mode, setMode] = useState<"wizard" | "history">("wizard");
  const [step, setStep] = useState(1);
  const [platform, setPlatform] = useState<PlatformId>("auto");
  const [csvText, setCsvText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [overrides, setOverrides] = useState<Record<string, ImportRowOverride>>({});
  const [duplicateStrategy, setDuplicateStrategy] = useState<DuplicateStrategy>("skip");
  const [locationMapping, setLocationMapping] = useState<
    Record<string, LocationMappingEntry>
  >({});
  const [defaultLocationId, setDefaultLocationId] = useState<string>(
    initialLocationId === "none" ? "none" : initialLocationId
  );
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [selectedRowIndex, setSelectedRowIndex] = useState<number | null>(null);
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [bulkCondition, setBulkCondition] = useState<string>("");
  const [bulkLocation, setBulkLocation] = useState<string>("");
  const [manualQuery, setManualQuery] = useState("");
  const [manualResults, setManualResults] = useState<CatalogCardResult[]>([]);
  const [manualSearching, setManualSearching] = useState(false);

  const [activeImportId, setActiveImportId] = useState<string | null>(null);
  const [importDetail, setImportDetail] = useState<ImportDetailResponse | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [rollbackBusy, setRollbackBusy] = useState(false);
  const [rollbackResult, setRollbackResult] = useState<RollbackSummary | null>(null);
  const [rollbackTargetId, setRollbackTargetId] = useState<string | null>(null);

  const [history, setHistory] = useState<ImportHistoryRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyMessage, setHistoryMessage] = useState<string | null>(null);
  const [historyDetail, setHistoryDetail] = useState<ImportDetailResponse | null>(null);
  const [historyBusyId, setHistoryBusyId] = useState<string | null>(null);
  const [correctionRowId, setCorrectionRowId] = useState<string | null>(null);
  const [correctionOverrides, setCorrectionOverrides] = useState<Record<string, unknown>>({});
  const [correctionSaving, setCorrectionSaving] = useState(false);
  const [correctionError, setCorrectionError] = useState<string | null>(null);
  const [correctionMessage, setCorrectionMessage] = useState<string | null>(null);
  const [correctionQuery, setCorrectionQuery] = useState("");
  const [correctionResults, setCorrectionResults] = useState<CatalogCardResult[]>([]);
  const [correctionSearching, setCorrectionSearching] = useState(false);
  const historyPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const resetWizard = useCallback(() => {
    setMode("wizard");
    setStep(1);
    setPlatform("auto");
    setCsvText("");
    setFileName(null);
    setPreview(null);
    setMapping(null);
    setOverrides({});
    setDuplicateStrategy("skip");
    setLocationMapping({});
    setDefaultLocationId(initialLocationId);
    setLoading(false);
    setImporting(false);
    setError(null);
    setStatusFilter("all");
    setSelectedRowIndex(null);
    setSelectedRows(new Set());
    setBulkCondition("");
    setBulkLocation("");
    setManualQuery("");
    setManualResults([]);
    setActiveImportId(null);
    setImportDetail(null);
    setRetrying(false);
    setRollbackBusy(false);
    setRollbackResult(null);
  }, [initialLocationId]);

  function handleDownloadTemplate() {
    const csv = buildInventoryTemplateCsv();
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "deckledger-inventory-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function runPreview(options?: {
    platformOverride?: PlatformId;
    mappingOverride?: ColumnMapping | null;
    overridesOverride?: Record<string, ImportRowOverride>;
    strategyOverride?: DuplicateStrategy;
  }) {
    if (!csvText) return false;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/inventory/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          csvText,
          filename: fileName ?? undefined,
          platform: options?.platformOverride ?? platform,
          dryRun: true,
          columnMapping: options?.mappingOverride ?? mapping ?? undefined,
          rowOverrides: options?.overridesOverride ?? overrides,
          duplicateStrategy: options?.strategyOverride ?? duplicateStrategy,
          locationMapping:
            Object.keys(locationMapping).length > 0 ? locationMapping : undefined,
          defaultLocationId: defaultLocationId === "none" ? null : defaultLocationId,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not analyze CSV.");
        return false;
      }
      const nextPreview = json as ImportPreviewResponse;
      setPreview(nextPreview);
      setMapping(nextPreview.mapping ? { ...nextPreview.mapping } : null);
      return true;
    } catch {
      setError("Network error while analyzing CSV.");
      return false;
    } finally {
      setLoading(false);
    }
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setError(null);
    try {
      const text = await file.text();
      setCsvText(text);
      setPreview(null);
      setOverrides({});
      setMapping(null);
    } catch {
      setError("Could not read the selected file.");
    }
    e.target.value = "";
  }

  async function handlePlatformChange(next: PlatformId) {
    setPlatform(next);
    if (csvText) {
      await runPreview({ platformOverride: next, mappingOverride: null });
    }
  }

  async function handleMappingContinue() {
    if (!mapping) return;
    const ok = await runPreview({ mappingOverride: mapping });
    if (ok) {
      setStep(4);
      setStatusFilter("all");
    }
  }

  function updateOverride(rowIndex: number, patch: ImportRowOverride) {
    setOverrides((prev) => ({
      ...prev,
      [String(rowIndex)]: { ...(prev[String(rowIndex)] ?? {}), ...patch },
    }));
  }

  async function handleRevalidate(nextOverrides?: Record<string, ImportRowOverride>) {
    await runPreview({ overridesOverride: nextOverrides ?? overrides });
  }

  async function handleConfirmCandidate(rowIndex: number, card: CatalogCardResult) {
    const next = {
      ...overrides,
      [String(rowIndex)]: {
        ...(overrides[String(rowIndex)] ?? {}),
        manualCandidate: card,
        manualConfirmed: true,
        selectedCandidate: {
          externalProvider: card.externalProvider,
          externalId: card.externalId,
        },
      },
    };
    setOverrides(next);
    await runPreview({ overridesOverride: next });
  }

  async function handleManualSearch() {
    const selectedRow = preview?.preview.find((row) => row.rowIndex === selectedRowIndex);
    const gameSlug = selectedRow?.gameSlug || "pokemon";
    if (!manualQuery.trim()) return;
    setManualSearching(true);
    try {
      const res = await fetch(
        `/api/catalog/search?game=${encodeURIComponent(gameSlug)}&q=${encodeURIComponent(manualQuery.trim())}&limit=5`
      );
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Catalog search failed.");
        setManualResults([]);
      } else {
        setManualResults(((json.cards ?? []) as CatalogCardResult[]).slice(0, 5));
      }
    } catch {
      setError("Network error while searching the catalog.");
    } finally {
      setManualSearching(false);
    }
  }

  async function applyBulkEdit() {
    if (selectedRows.size === 0) return;
    const next = { ...overrides };
    for (const rowIndex of selectedRows) {
      const patch: ImportRowOverride = {};
      if (bulkCondition) patch.condition = bulkCondition;
      if (bulkLocation.trim()) patch.location = bulkLocation.trim();
      if (Object.keys(patch).length === 0) continue;
      next[String(rowIndex)] = { ...(next[String(rowIndex)] ?? {}), ...patch };
    }
    setOverrides(next);
    await runPreview({ overridesOverride: next });
  }

  function openStep5() {
    const existing = { ...locationMapping };
    for (const item of preview?.importedLocations ?? []) {
      if (!existing[item.value]) {
        existing[item.value] = item.suggestedLocationId
          ? { action: "existing", locationId: item.suggestedLocationId }
          : { action: "unassigned", locationId: null };
      }
    }
    setLocationMapping(existing);
    setStep(5);
  }

  async function handleStep6() {
    const ok = await runPreview({ strategyOverride: duplicateStrategy });
    if (ok) setStep(6);
  }

  async function handleCommitImport() {
    if (!csvText || !preview || !mapping) return;
    const unresolved = Object.entries(locationMapping).find(
      ([, entry]) => entry.action === "existing" && !entry.locationId
    );
    if (unresolved) {
      setError(`Choose an existing location for "${unresolved[0]}" or change its action.`);
      return;
    }
    setImporting(true);
    setError(null);
    try {
      const res = await fetch("/api/inventory/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          csvText,
          filename: fileName ?? undefined,
          platform,
          dryRun: false,
          columnMapping: mapping,
          rowOverrides: overrides,
          duplicateStrategy,
          locationMapping,
          defaultLocationId:
            defaultLocationId === "none" ? null : defaultLocationId,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not start the import.");
        return;
      }
      setActiveImportId(json.importId);
      setImportDetail(null);
      setRollbackResult(null);
      setStep(7);
    } catch {
      setError("Network error while starting the import.");
    } finally {
      setImporting(false);
    }
  }

  const fetchImportDetail = useCallback(async (importId: string) => {
    try {
      const res = await fetch(`/api/inventory/import/${importId}`);
      const json = await res.json();
      if (!res.ok) return null;
      return json as ImportDetailResponse;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    if (!open || step !== 7 || !activeImportId) return;
    let cancelled = false;
    const poll = async () => {
      const detail = await fetchImportDetail(activeImportId);
      if (cancelled || !detail) return;
      setImportDetail(detail);
      const status = detail.import.status;
      if (status !== "queued" && status !== "processing") {
        if (historyPollRef.current) {
          clearInterval(historyPollRef.current);
          historyPollRef.current = null;
        }
        onImported();
      }
    };
    poll();
    historyPollRef.current = setInterval(poll, 1500);
    return () => {
      cancelled = true;
      if (historyPollRef.current) {
        clearInterval(historyPollRef.current);
        historyPollRef.current = null;
      }
    };
  }, [open, step, activeImportId, fetchImportDetail, onImported]);

  async function handleRetryImport(importId: string) {
    setRetrying(true);
    setError(null);
    try {
      const res = await fetch(`/api/inventory/import/${importId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retry" }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not retry import.");
        return;
      }
      if (mode === "history") {
        setHistoryMessage("Import retry queued.");
        await fetchHistory();
        const detail = await fetchImportDetail(importId);
        if (detail) setHistoryDetail(detail);
      } else {
        setImportDetail(null);
      }
    } catch {
      setError("Network error while retrying import.");
    } finally {
      setRetrying(false);
    }
  }

  async function performRollback(importId: string) {
    setRollbackBusy(true);
    setError(null);
    setHistoryError(null);
    setHistoryMessage(null);
    try {
      const res = await fetch(`/api/inventory/import/${importId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "rollback" }),
      });
      const json = await res.json();
      if (!res.ok) {
        const message = json.error || "Rollback failed.";
        if (mode === "history") setHistoryError(message);
        else setError(message);
        return;
      }
      setRollbackResult(json.rollback as RollbackSummary);
      if (mode === "history") {
        setHistoryMessage(json.rollback?.message || "Rollback complete.");
        await fetchHistory();
        const detail = await fetchImportDetail(importId);
        if (detail) setHistoryDetail(detail);
      } else if (activeImportId === importId) {
        const detail = await fetchImportDetail(importId);
        if (detail) setImportDetail(detail);
      }
      onImported();
    } catch {
      if (mode === "history") setHistoryError("Network error while rolling back import.");
      else setError("Network error while rolling back import.");
    } finally {
      setRollbackBusy(false);
    }
  }

  async function fetchHistory() {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const res = await fetch("/api/inventory/import");
      const json = await res.json();
      if (!res.ok) {
        setHistoryError(json.error || "Could not load import history.");
        return;
      }
      setHistory((json.imports ?? []) as ImportHistoryRecord[]);
    } catch {
      setHistoryError("Network error while loading import history.");
    } finally {
      setHistoryLoading(false);
    }
  }

  async function openHistory() {
    setMode("history");
    setHistoryDetail(null);
    setHistoryMessage(null);
    setHistoryError(null);
    setCorrectionRowId(null);
    setCorrectionOverrides({});
    setCorrectionError(null);
    setCorrectionMessage(null);
    setCorrectionQuery("");
    setCorrectionResults([]);
    await fetchHistory();
  }

  async function viewHistoryDetail(importId: string) {
    setHistoryBusyId(importId);
    setHistoryError(null);
    try {
      const detail = await fetchImportDetail(importId);
      if (!detail) {
        setHistoryError("Could not load import details.");
        return;
      }
      setHistoryDetail(detail);
      setCorrectionRowId(null);
      setCorrectionOverrides({});
      setCorrectionError(null);
      setCorrectionMessage(null);
    } finally {
      setHistoryBusyId(null);
    }
  }

  function startCorrection(row: ImportDetailRow) {
    setCorrectionRowId(row.id);
    setCorrectionOverrides({});
    setCorrectionError(null);
    setCorrectionMessage(null);
    setCorrectionQuery("");
    setCorrectionResults([]);
  }

  function correctionValue(row: ImportDetailRow, field: string): string {
    if (field in correctionOverrides) {
      const value = correctionOverrides[field];
      return value === null || value === undefined ? "" : String(value);
    }
    const normalized = row.normalized_row;
    if (!normalized) return "";
    if (field === "game") return normalized.gameSlug ?? "";
    const raw = (normalized as unknown as Record<string, unknown>)[field];
    return raw === null || raw === undefined ? "" : String(raw);
  }

  function updateCorrection(field: string, value: unknown) {
    setCorrectionOverrides((prev) => ({ ...prev, [field]: value }));
    setCorrectionMessage(null);
  }

  function handleCorrectionCandidate(card: CatalogCardResult) {
    setCorrectionOverrides((prev) => ({
      ...prev,
      manualCandidate: card,
      manualConfirmed: true,
      selectedCandidate: {
        externalProvider: card.externalProvider,
        externalId: card.externalId,
      },
    }));
    setCorrectionMessage(
      `Selected ${card.cardName} (${card.setCode ?? card.setName} #${card.cardNumber ?? "?"}). Save & recheck row to apply.`
    );
  }

  async function handleCorrectionSearch() {
    const row = historyDetail?.rows.find((item) => item.id === correctionRowId);
    if (!row || !correctionQuery.trim()) return;
    const gameSlug = correctionValue(row, "game") || "pokemon";
    setCorrectionSearching(true);
    try {
      const res = await fetch(
        `/api/catalog/search?game=${encodeURIComponent(gameSlug)}&q=${encodeURIComponent(correctionQuery.trim())}&limit=5`
      );
      const json = await res.json();
      if (!res.ok) {
        setCorrectionError(json.error || "Catalog search failed.");
        setCorrectionResults([]);
      } else {
        setCorrectionResults(((json.cards ?? []) as CatalogCardResult[]).slice(0, 5));
      }
    } catch {
      setCorrectionError("Network error while searching the catalog.");
    } finally {
      setCorrectionSearching(false);
    }
  }

  async function saveCorrection() {
    const importId = historyDetail?.import.id;
    const row = historyDetail?.rows.find((item) => item.id === correctionRowId);
    if (!importId || !row) return;
    setCorrectionSaving(true);
    setCorrectionError(null);
    setCorrectionMessage(null);
    try {
      const res = await fetch(
        `/api/inventory/import/${importId}/rows/${row.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ overrides: correctionOverrides }),
        }
      );
      const json = await res.json();
      if (!res.ok) {
        setCorrectionError(json.error || "Could not save the correction.");
        return;
      }
      const result = json.result as {
        status: string;
        appliedAction: string | null;
        message: string;
      };
      if (result.appliedAction) {
        setCorrectionRowId(null);
        setHistoryMessage(result.message);
        onImported();
      } else {
        setCorrectionOverrides({});
        setCorrectionMessage(result.message);
      }
      await fetchHistory();
      const detail = await fetchImportDetail(importId);
      if (detail) setHistoryDetail(detail);
    } catch {
      setCorrectionError("Network error while correcting the row.");
    } finally {
      setCorrectionSaving(false);
    }
  }

  const filteredPreviewRows = useMemo(() => {
    const rows = preview?.preview ?? [];
    if (statusFilter === "all") return rows;
    return rows.filter((row) => rowStatus(row) === statusFilter);
  }, [preview, statusFilter]);

  const selectedRow =
    selectedRowIndex === null
      ? null
      : preview?.preview.find((row) => row.rowIndex === selectedRowIndex) ?? null;

  const filteredHistoryRows = historyDetail?.rows ?? [];
  const correctionRow =
    historyDetail?.rows.find((row) => row.id === correctionRowId) ?? null;
  const correctionCandidates = correctionRow?.match_result?.candidates ?? [];
  const correctionSelectedCandidate = correctionOverrides.selectedCandidate as
    | { externalProvider: string; externalId: string }
    | undefined;
  const selectedManualCandidate = selectedRow
    ? (overrides[String(selectedRow.rowIndex)]?.selectedCandidate ?? null)
    : null;

  return (
    <>
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) resetWizard();
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-w-[96vw] sm:max-w-6xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>Import Inventory</span>
            {preview && mode === "wizard" && (
              <Badge variant="outline" className="text-[10px] font-normal">
                {preview.detection.confidence === "none"
                  ? "Format not identified"
                  : `${preview.platformVerified ? "Verified" : "Unverified"} ${preview.platform}`}
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription>
            Bring inventory in from TCGplayer, ManaBox, BinderPOS, SortSwift,
            TCG Automate, or a generic CSV. Review matches and duplicates before
            anything is written.
          </DialogDescription>
        </DialogHeader>

        {mode === "history" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setMode("wizard")}
              >
                <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
                Back to import wizard
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => fetchHistory()}
                disabled={historyLoading}
              >
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                Refresh
              </Button>
            </div>

            {historyError && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription className="text-xs">{historyError}</AlertDescription>
              </Alert>
            )}
            {historyMessage && (
              <Alert>
                <CheckCircle2 className="h-4 w-4" />
                <AlertDescription className="text-xs">{historyMessage}</AlertDescription>
              </Alert>
            )}

            <div className="max-h-72 overflow-auto rounded-2xl border border-border/60 bg-card shadow-xs">
              <table className="w-full min-w-[980px] text-xs">
                <thead className="sticky top-0 z-10 border-b bg-muted/95 text-[11px] uppercase tracking-wide text-muted-foreground backdrop-blur-xs">
                  <tr>
                    <th className="px-2 py-2 text-left font-medium">Import Date</th>
                    <th className="px-2 py-2 text-left font-medium">Platform</th>
                    <th className="px-2 py-2 text-left font-medium">Filename</th>
                    <th className="px-2 py-2 text-right font-medium">Total</th>
                    <th className="px-2 py-2 text-right font-medium">Imported</th>
                    <th className="px-2 py-2 text-right font-medium">Updated</th>
                    <th className="px-2 py-2 text-right font-medium">Skipped</th>
                    <th className="px-2 py-2 text-right font-medium">Failed</th>
                    <th className="px-2 py-2 text-left font-medium">User</th>
                    <th className="px-2 py-2 text-left font-medium">Status</th>
                    <th className="px-2 py-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {historyLoading && history.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-8 text-center">
                        <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
                      </td>
                    </tr>
                  ) : history.length === 0 ? (
                    <TableEmptyRow
                      colSpan={11}
                      title="No imports yet"
                      description="Upload a CSV to see import history here."
                      className="py-6"
                    />
                  ) : (
                    history.map((item) => (
                      <tr key={item.id} className="table-row-hover align-top hover:bg-muted/30">
                        <td className="px-2 py-2 whitespace-nowrap">
                          {new Date(item.created_at).toLocaleString()}
                        </td>
                        <td className="px-2 py-2 capitalize">{item.source_platform}</td>
                        <td className="px-2 py-2 max-w-40 truncate" title={item.filename ?? ""}>
                          {item.filename || "—"}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">{item.total_rows}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{item.imported_rows}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{item.updated_rows}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{item.skipped_rows}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{item.failed_rows}</td>
                        <td className="px-2 py-2 max-w-36 truncate" title={item.created_by_label ?? item.created_by ?? ""}>
                          {item.created_by_label || "—"}
                        </td>
                        <td className="px-2 py-2">
                          <Badge variant="outline" className={`text-[10px] ${STATUS_STYLES[item.status] ?? ""}`}>
                            {statusLabel(item.status)}
                          </Badge>
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex flex-wrap justify-end gap-1">
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={historyBusyId === item.id}
                              onClick={() => viewHistoryDetail(item.id)}
                            >
                              Details
                            </Button>
                            {(item.status === "failed" ||
                              item.status === "partial" ||
                              item.status === "completed") &&
                              item.failed_rows > 0 && (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  disabled={retrying}
                                  onClick={() => handleRetryImport(item.id)}
                                >
                                  Retry
                                </Button>
                              )}
                            {(item.status === "completed" || item.status === "partial") && (
                              <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                disabled={rollbackBusy}
                                onClick={() => setRollbackTargetId(item.id)}
                              >
                                <RotateCcw className="mr-1 h-3 w-3" />
                                Rollback
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {historyDetail && (
              <div className="space-y-3 rounded-md border p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold">
                      Import details · {historyDetail.import.filename || historyDetail.import.id}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {new Date(historyDetail.import.created_at).toLocaleString()} ·{" "}
                      {historyDetail.import.source_platform} · status{" "}
                      {statusLabel(historyDetail.import.status)}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    {(historyDetail.import.status === "completed" ||
                      historyDetail.import.status === "partial") && (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={rollbackBusy}
                        onClick={() => setRollbackTargetId(historyDetail.import.id)}
                      >
                        <RotateCcw className="mr-1 h-3 w-3" />
                        Rollback
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={
                        !historyDetail.rows.some((row) =>
                          ["invalid", "unmatched", "needs_review", "failed"].includes(row.status)
                        )
                      }
                      onClick={() => downloadUnresolvedRows(historyDetail)}
                    >
                      <Download className="mr-1 h-3 w-3" />
                      Download unresolved rows
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => setHistoryDetail(null)}
                    >
                      Close details
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-9">
                  {[
                    ["Total", historyDetail.import.total_rows],
                    ["Matched", historyDetail.import.matched_rows],
                    ["Unmatched", historyDetail.import.unmatched_rows],
                    ["Invalid", historyDetail.import.invalid_rows],
                    ["Imported", historyDetail.import.imported_rows],
                    ["Updated", historyDetail.import.updated_rows],
                    ["Skipped", historyDetail.import.skipped_rows],
                    ["Review", historyDetail.import.review_rows],
                    ["Failed", historyDetail.import.failed_rows],
                  ].map(([label, value]) => (
                    <div key={String(label)} className="rounded border p-2">
                      <p className="text-muted-foreground">{label}</p>
                      <p className="text-base font-semibold tabular-nums">{value}</p>
                    </div>
                  ))}
                </div>
                {historyDetail.import.error_message && (
                  <Alert variant="destructive">
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription className="text-xs">
                      {historyDetail.import.error_message}
                    </AlertDescription>
                  </Alert>
                )}
                <div className="max-h-64 overflow-auto rounded-xl border border-border/60">
                  <table className="w-full min-w-[900px] text-xs">
                    <thead className="sticky top-0 z-10 border-b bg-muted/95 text-[11px] uppercase tracking-wide text-muted-foreground backdrop-blur-xs">
                      <tr>
                        <th className="px-2 py-1.5 text-left">Row</th>
                        <th className="px-2 py-1.5 text-left">Card</th>
                        <th className="px-2 py-1.5 text-left">Source values</th>
                        <th className="px-2 py-1.5 text-left">Status</th>
                        <th className="px-2 py-1.5 text-left">Match</th>
                        <th className="px-2 py-1.5 text-left">Applied</th>
                        <th className="px-2 py-1.5 text-left">Errors / note</th>
                        <th className="px-2 py-1.5 text-left">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {filteredHistoryRows.map((row) => (
                        <tr key={row.id} className="table-row-hover hover:bg-muted/30">
                          <td className="px-2 py-1.5 font-mono">{row.row_index}</td>
                          <td className="px-2 py-1.5">{row.normalized_row?.cardName || "—"}</td>
                          <td
                            className="max-w-56 truncate px-2 py-1.5 text-[10px] text-muted-foreground"
                            title={JSON.stringify(row.raw_row ?? {})}
                          >
                            {Object.entries(row.raw_row ?? {})
                              .slice(0, 3)
                              .map(([key, value]) => `${key}: ${value}`)
                              .join(" · ") || "—"}
                          </td>
                          <td className="px-2 py-1.5">
                            <Badge variant="outline" className={`text-[10px] ${STATUS_STYLES[row.status] ?? ""}`}>
                              {statusLabel(row.status)}
                            </Badge>
                          </td>
                          <td className="px-2 py-1.5">
                            {row.match_status ? statusLabel(row.match_status) : "—"}
                          </td>
                          <td className="px-2 py-1.5">{row.applied_action || "—"}</td>
                          <td className="px-2 py-1.5 text-destructive">
                            {[
                              ...(Array.isArray(row.errors) ? row.errors : []),
                              row.review_reason ?? "",
                            ]
                              .filter(Boolean)
                              .join("; ")}
                          </td>
                          <td className="px-2 py-1.5">
                            {["invalid", "unmatched", "needs_review", "failed"].includes(row.status) && (
                              <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                onClick={() => startCorrection(row)}
                              >
                                Correct
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {correctionRow && (
                  <div className="space-y-3 rounded-md border border-primary/40 bg-primary/[0.02] p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold">
                          Correct row {correctionRow.row_index}
                          {correctionRow.normalized_row?.cardName
                            ? ` · ${correctionRow.normalized_row.cardName}`
                            : ""}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Original source values stay unchanged for audit. Saving re-runs
                          catalog matching and applies this row with the duplicate behavior
                          of this import. Other rows and the whole file are not re-imported.
                        </p>
                        {(correctionRow.correction_history?.length ?? 0) > 0 && (
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            Corrected {correctionRow.correction_history!.length} time(s) before.
                          </p>
                        )}
                      </div>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          setCorrectionRowId(null);
                          setCorrectionError(null);
                          setCorrectionMessage(null);
                        }}
                      >
                        Close correction
                      </Button>
                    </div>

                    {correctionError && (
                      <Alert variant="destructive">
                        <AlertTriangle className="h-4 w-4" />
                        <AlertDescription className="text-xs">{correctionError}</AlertDescription>
                      </Alert>
                    )}
                    {correctionMessage && (
                      <Alert>
                        <AlertTriangle className="h-4 w-4" />
                        <AlertDescription className="text-xs">{correctionMessage}</AlertDescription>
                      </Alert>
                    )}
                    {((correctionRow.errors?.length ?? 0) > 0 || correctionRow.review_reason) && (
                      <p className="text-xs text-destructive">
                        {[
                          ...(Array.isArray(correctionRow.errors) ? correctionRow.errors : []),
                          correctionRow.review_reason ?? "",
                        ]
                          .filter(Boolean)
                          .join("; ")}
                      </p>
                    )}

                    <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
                      <EditField label="Card Name">
                        <Input
                          className="h-8 text-xs"
                          value={correctionValue(correctionRow, "cardName")}
                          onChange={(e) => updateCorrection("cardName", e.target.value)}
                        />
                      </EditField>
                      <EditField label="Game">
                        <Select
                          items={GAME_ITEMS}
                          value={correctionValue(correctionRow, "game") || "pokemon"}
                          onValueChange={(value) => updateCorrection("game", value)}
                        >
                          <SelectTrigger className="h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {SUPPORTED_GAMES.map((game) => (
                              <SelectItem key={game.slug} value={game.slug}>
                                {game.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </EditField>
                      <EditField label="Set Name">
                        <Input
                          className="h-8 text-xs"
                          value={correctionValue(correctionRow, "setName")}
                          onChange={(e) => updateCorrection("setName", e.target.value)}
                        />
                      </EditField>
                      <EditField label="Set Code">
                        <Input
                          className="h-8 text-xs"
                          value={correctionValue(correctionRow, "setCode")}
                          onChange={(e) => updateCorrection("setCode", e.target.value)}
                        />
                      </EditField>
                      <EditField label="Collector Number">
                        <Input
                          className="h-8 text-xs"
                          value={correctionValue(correctionRow, "collectorNumber")}
                          onChange={(e) => updateCorrection("collectorNumber", e.target.value)}
                        />
                      </EditField>
                      <EditField label="Rarity">
                        <Input
                          className="h-8 text-xs"
                          value={correctionValue(correctionRow, "rarity")}
                          onChange={(e) => updateCorrection("rarity", e.target.value)}
                        />
                      </EditField>
                      <EditField label="Language">
                        <Input
                          className="h-8 text-xs"
                          value={correctionValue(correctionRow, "language")}
                          onChange={(e) => updateCorrection("language", e.target.value)}
                        />
                      </EditField>
                      <EditField label="Finish">
                        <Input
                          className="h-8 text-xs"
                          value={correctionValue(correctionRow, "finish")}
                          onChange={(e) => updateCorrection("finish", e.target.value)}
                        />
                      </EditField>
                      <EditField label="Printing">
                        <Input
                          className="h-8 text-xs"
                          value={correctionValue(correctionRow, "printing")}
                          onChange={(e) => updateCorrection("printing", e.target.value)}
                        />
                      </EditField>
                      <EditField label="Edition">
                        <Input
                          className="h-8 text-xs"
                          value={correctionValue(correctionRow, "edition")}
                          onChange={(e) => updateCorrection("edition", e.target.value)}
                        />
                      </EditField>
                      <EditField label="Condition">
                        <Select
                          items={CONDITION_ITEMS}
                          value={correctionValue(correctionRow, "condition") || "near_mint"}
                          onValueChange={(value) => updateCorrection("condition", value)}
                        >
                          <SelectTrigger className="h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {IMPORT_CONDITIONS.map((condition) => (
                              <SelectItem key={condition} value={condition}>
                                {formatConditionLabel(condition)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </EditField>
                      <EditField label="Quantity">
                        <Input
                          className="h-8 text-xs"
                          type="number"
                          min={0}
                          value={correctionValue(correctionRow, "quantity")}
                          onChange={(e) => updateCorrection("quantity", e.target.value)}
                        />
                      </EditField>
                      <EditField label="SKU">
                        <Input
                          className="h-8 text-xs"
                          value={correctionValue(correctionRow, "sku")}
                          onChange={(e) => updateCorrection("sku", e.target.value)}
                        />
                      </EditField>
                      <EditField label="Inventory Location">
                        <Input
                          className="h-8 text-xs"
                          value={correctionValue(correctionRow, "location")}
                          onChange={(e) => updateCorrection("location", e.target.value)}
                        />
                      </EditField>
                    </div>

                    <div className="space-y-2">
                      <p className="text-xs font-semibold">Catalog candidates from this row (up to 5)</p>
                      {correctionCandidates.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          No candidates were stored. Correct the fields above and save, or search the catalog below.
                        </p>
                      ) : (
                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          {correctionCandidates.map((candidate) => (
                            <div
                              key={`${candidate.card.externalProvider}:${candidate.card.externalId}`}
                              className="flex gap-2 rounded-md border p-2 text-[11px]"
                            >
                              {candidate.card.imageUrl ? (
                                <EnlargeableCardThumbnail
                                  src={candidate.card.imageUrl}
                                  alt={candidate.card.cardName}
                                  title={candidate.card.cardName}
                                  subtitle={`${candidate.card.setCode ? `${candidate.card.setCode} · ` : ""}${candidate.card.setName} · #${candidate.card.cardNumber ?? "?"}`}
                                  label="Catalog Candidate"
                                  className="h-24"
                                  imgClassName="h-24 w-auto object-contain"
                                />
                              ) : (
                                <div className="flex h-24 w-16 items-center justify-center rounded bg-muted text-[10px] text-muted-foreground">
                                  No image
                                </div>
                              )}
                              <div className="min-w-0 flex-1 space-y-1">
                                <p className="font-medium leading-tight">{candidate.card.cardName}</p>
                                <p className="text-muted-foreground">
                                  {candidate.card.setCode ? `${candidate.card.setCode} · ` : ""}
                                  {candidate.card.setName} · #{candidate.card.cardNumber ?? "?"}
                                </p>
                                <p className="text-muted-foreground">
                                  {candidate.card.finish} · {candidate.card.printing} · {candidate.card.language}
                                </p>
                                {candidate.conflicts.length > 0 && (
                                  <p className="text-destructive">Conflicts: {candidate.conflicts.join(", ")}</p>
                                )}
                                <Button
                                  type="button"
                                  size="xs"
                                  variant={
                                    correctionSelectedCandidate?.externalProvider === candidate.card.externalProvider &&
                                    correctionSelectedCandidate?.externalId === candidate.card.externalId
                                      ? "default"
                                      : "outline"
                                  }
                                  onClick={() => handleCorrectionCandidate(candidate.card)}
                                >
                                  {correctionSelectedCandidate?.externalProvider === candidate.card.externalProvider &&
                                  correctionSelectedCandidate?.externalId === candidate.card.externalId
                                    ? "Selected"
                                    : "Use this candidate"}
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2 border-t pt-3">
                      <p className="text-xs font-semibold">Manual catalog search</p>
                      <div className="flex flex-wrap gap-2">
                        <Input
                          className="h-8 max-w-sm text-xs"
                          placeholder="Search catalog by card name..."
                          value={correctionQuery}
                          onChange={(e) => setCorrectionQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleCorrectionSearch();
                            }
                          }}
                        />
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={correctionSearching || !correctionQuery.trim()}
                          onClick={handleCorrectionSearch}
                        >
                          {correctionSearching ? (
                            <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                          ) : (
                            <Search className="mr-1 h-3 w-3" />
                          )}
                          Search catalog
                        </Button>
                      </div>
                      {correctionResults.length > 0 && (
                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          {correctionResults.map((card) => (
                            <div
                              key={`${card.externalProvider}:${card.externalId}`}
                              className="flex gap-2 rounded-md border p-2 text-[11px]"
                            >
                              {card.imageUrl ? (
                                <EnlargeableCardThumbnail
                                  src={card.imageUrl}
                                  alt={card.cardName}
                                  title={card.cardName}
                                  subtitle={`${card.setCode ? `${card.setCode} · ` : ""}${card.setName} · #${card.cardNumber ?? "?"}`}
                                  label="Catalog Search Result"
                                  className="h-20"
                                  imgClassName="h-20 w-auto object-contain"
                                />
                              ) : (
                                <div className="flex h-20 w-14 items-center justify-center rounded bg-muted text-[10px]">
                                  No image
                                </div>
                              )}
                              <div className="min-w-0 flex-1 space-y-1">
                                <p className="font-medium leading-tight">{card.cardName}</p>
                                <p className="text-muted-foreground">
                                  {card.setCode ? `${card.setCode} · ` : ""}
                                  {card.setName} · #{card.cardNumber ?? "?"}
                                </p>
                                <p className="text-muted-foreground">
                                  {card.finish} · {card.printing} · {card.language}
                                </p>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant={
                                    correctionSelectedCandidate?.externalProvider === card.externalProvider &&
                                    correctionSelectedCandidate?.externalId === card.externalId
                                      ? "default"
                                      : "outline"
                                  }
                                  onClick={() => handleCorrectionCandidate(card)}
                                >
                                  {correctionSelectedCandidate?.externalProvider === card.externalProvider &&
                                  correctionSelectedCandidate?.externalId === card.externalId
                                    ? "Selected"
                                    : "Use this card"}
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setCorrectionRowId(null);
                          setCorrectionError(null);
                          setCorrectionMessage(null);
                        }}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={correctionSaving}
                        onClick={saveCorrection}
                      >
                        {correctionSaving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                        Save & recheck row
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {/* Step indicator */}
            <div className="flex flex-wrap items-center gap-1.5">
              {STEP_LABELS.map((label, idx) => {
                const number = idx + 1;
                const active = step === number;
                const done = step > number;
                return (
                  <div
                    key={label}
                    className={`flex items-center gap-1 rounded-full border px-2 py-1 text-[10px] ${
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : done
                          ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                          : "text-muted-foreground"
                    }`}
                  >
                    <span className="font-semibold">{number}</span>
                    <span>{label}</span>
                  </div>
                );
              })}
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="ml-auto"
                onClick={openHistory}
              >
                <History className="mr-1 h-3 w-3" />
                History
              </Button>
            </div>

            {error && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription className="text-xs">{error}</AlertDescription>
              </Alert>
            )}

            {/* STEP 1 */}
            {step === 1 && (
              <div className="space-y-3">
                <p className="text-xs text-muted-foreground">
                  Choose where the export came from, or let DeckLedger inspect the
                  headers. Unverified formats always require manual review.
                </p>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {getPlatformOptions().map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => setPlatform(option.id)}
                      className={`rounded-md border p-3 text-left transition ${
                        platform === option.id
                          ? "border-primary bg-primary/5 ring-1 ring-primary"
                          : "hover:bg-muted/40"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium">{option.name}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {option.id === "auto" || option.verified ? "Verified" : "Unverified"}
                        </Badge>
                      </div>
                      <p className="mt-1 text-[11px] text-muted-foreground line-clamp-3">
                        {option.note}
                      </p>
                    </button>
                  ))}
                </div>
                <div className="flex justify-end">
                  <Button type="button" size="sm" onClick={() => setStep(2)}>
                    Next
                    <ChevronRight className="ml-1 h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}

            {/* STEP 2 */}
            {step === 2 && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90">
                      <Upload className="h-3.5 w-3.5" />
                      {fileName ? `Selected: ${fileName}` : "Choose CSV File"}
                      <input
                        type="file"
                        accept=".csv,text/csv"
                        className="hidden"
                        onChange={handleFileSelect}
                      />
                    </label>
                    {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={handleDownloadTemplate}
                  >
                    <Download className="mr-1.5 h-3.5 w-3.5" />
                    Download DeckLedger Template
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  CSV only, up to 5,000 rows per import. The file stays unchanged;
                  original values are kept for audit on every row.
                </p>
                <div className="flex items-center justify-between">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setStep(1)}
                  >
                    <ArrowLeft className="mr-1 h-4 w-4" />
                    Back
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!csvText || loading}
                    onClick={async () => {
                      const ok = await runPreview({ mappingOverride: null });
                      if (ok) setStep(3);
                    }}
                  >
                    {loading && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                    Analyze CSV
                    <ChevronRight className="ml-1 h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}

            {/* STEP 3 */}
            {step === 3 && preview && mapping && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium">Format</span>
                    <Select
                      items={PLATFORM_ITEMS}
                      value={platform}
                      onValueChange={(value) => handlePlatformChange(value as PlatformId)}
                    >
                      <SelectTrigger className="h-8 w-56 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {getPlatformOptions().map((option) => (
                          <SelectItem key={option.id} value={option.id}>
                            {option.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Badge variant="outline" className="text-[10px]">
                      {preview.platformVerified ? "Verified schema" : "Unverified helper mappings"}
                    </Badge>
                  </div>
                  {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                </div>

                {preview.detection.needsConfirmation && (
                  <Alert>
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription className="text-xs">
                      {preview.detection.message} Choose a format above or review
                      every column mapping manually before continuing.
                    </AlertDescription>
                  </Alert>
                )}
                {!preview.platformVerified && (
                  <Alert>
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription className="text-xs">
                      This platform has no independently verified public export header list.
                      Generic suggestions are shown; check each mapping against your file.
                    </AlertDescription>
                  </Alert>
                )}

                <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {IMPORT_FIELDS.map((field) => (
                    <div key={field} className="space-y-1">
                      <span className="text-[11px] font-medium text-muted-foreground">
                        {FIELD_LABELS[field]}
                      </span>
                      <Select
                        items={{
                          unmapped: "— Unmapped —",
                          ...Object.fromEntries(
                            preview.headers.map((header, idx) => [String(idx), header])
                          ),
                        }}
                        value={mapping[field] === null ? "unmapped" : String(mapping[field])}
                        onValueChange={(value) =>
                          setMapping((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  [field]: value === "unmapped" ? null : Number(value),
                                }
                              : prev
                          )
                        }
                      >
                        <SelectTrigger className="h-8 w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="unmapped">— Unmapped —</SelectItem>
                          {preview.headers.map((header, idx) => (
                            <SelectItem key={idx} value={String(idx)}>
                              {header}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setStep(2)}
                  >
                    <ArrowLeft className="mr-1 h-4 w-4" />
                    Back
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={loading}
                    onClick={handleMappingContinue}
                  >
                    {loading && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                    Continue to match review
                    <ChevronRight className="ml-1 h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}

            {/* STEP 4 */}
            {step === 4 && preview && (
              <div className="space-y-3">
                <SummaryCards preview={preview} />
                {preview.detection.needsConfirmation && (
                  <Alert>
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription className="text-xs">
                      Detection was uncertain. Confirm the format or mappings on the
                      previous step if matches look wrong.
                    </AlertDescription>
                  </Alert>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {[
                      ["all", "All"],
                      ["matched", "Matched"],
                      ["needs_review", "Needs review"],
                      ["unmatched", "Unmatched"],
                      ["invalid", "Invalid"],
                    ].map(([value, label]) => (
                      <Button
                        key={value}
                        type="button"
                        size="xs"
                        variant={statusFilter === value ? "default" : "outline"}
                        onClick={() => setStatusFilter(value)}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={loading}
                    onClick={() => handleRevalidate()}
                  >
                    {loading ? (
                      <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="mr-1 h-3 w-3" />
                    )}
                    Re-validate changes
                  </Button>
                </div>

                {selectedRows.size > 0 && (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-2 text-xs">
                    <span className="font-medium">{selectedRows.size} row(s) selected</span>
                    <Select
                      items={CONDITION_ITEMS}
                      value={bulkCondition || null}
                      onValueChange={(value) => setBulkCondition(value ?? "")}
                    >
                      <SelectTrigger className="h-7 w-44 text-xs">
                        <SelectValue placeholder="Set condition..." />
                      </SelectTrigger>
                      <SelectContent>
                        {IMPORT_CONDITIONS.map((condition) => (
                          <SelectItem key={condition} value={condition}>
                            {formatConditionLabel(condition)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      className="h-7 w-44 text-xs"
                      placeholder="Set location..."
                      value={bulkLocation}
                      onChange={(e) => setBulkLocation(e.target.value)}
                    />
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={loading || (!bulkCondition && !bulkLocation.trim())}
                      onClick={applyBulkEdit}
                    >
                      Apply to selected
                    </Button>
                  </div>
                )}

                <PreviewTable
                    rows={filteredPreviewRows}
                    selectedRowIndex={selectedRowIndex}
                    selectedRows={selectedRows}
                    onSelectRow={(rowIndex) => {
                      setSelectedRowIndex(rowIndex);
                      setManualQuery("");
                      setManualResults([]);
                    }}
                    onToggleRow={(rowIndex, checked) => {
                      setSelectedRows((prev) => {
                        const next = new Set(prev);
                        if (checked) next.add(rowIndex);
                        else next.delete(rowIndex);
                        return next;
                      });
                    }}
                    onToggleAll={(checked) =>
                      setSelectedRows(checked ? new Set(filteredPreviewRows.map((r) => r.rowIndex)) : new Set())
                    }
                  />
                {preview.truncated && (
                  <p className="text-[11px] text-muted-foreground">
                    Showing the first {preview.preview.length} rows for review. All{" "}
                    {preview.summary.totalRows} rows are validated and processed in the background.
                  </p>
                )}

                {selectedRow && (
                  <div className="space-y-3 rounded-md border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold">
                          Row {selectedRow.rowIndex}: {selectedRow.cardName || "Untitled card"}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {selectedRow.match.reason || "Match verified against trusted catalog fields."}
                        </p>
                      </div>
                      <Badge variant="outline" className={`text-[10px] ${STATUS_STYLES[rowStatus(selectedRow)] ?? ""}`}>
                        {statusLabel(rowStatus(selectedRow))}
                      </Badge>
                    </div>

                    {(selectedRow.errors.length > 0 || selectedRow.warnings.length > 0) && (
                      <div className="space-y-1 text-xs">
                        {selectedRow.errors.map((message) => (
                          <p key={message} className="text-destructive">
                            {message}
                          </p>
                        ))}
                        {selectedRow.warnings.map((message) => (
                          <p key={message} className="text-amber-700">
                            {message}
                          </p>
                        ))}
                      </div>
                    )}

                    <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
                      <EditField label="Card Name">
                        <Input
                          className="h-8 text-xs"
                          value={overrideText(overrides, selectedRow, "cardName")}
                          onChange={(e) => updateOverride(selectedRow.rowIndex, { cardName: e.target.value })}
                        />
                      </EditField>
                      <EditField label="Game">
                        <Select
                          items={GAME_ITEMS}
                          value={overrideText(overrides, selectedRow, "game") || "pokemon"}
                          onValueChange={(value) => updateOverride(selectedRow.rowIndex, { game: value })}
                        >
                          <SelectTrigger className="h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {SUPPORTED_GAMES.map((game) => (
                              <SelectItem key={game.slug} value={game.slug}>
                                {game.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </EditField>
                      <EditField label="Set Name">
                        <Input
                          className="h-8 text-xs"
                          value={overrideText(overrides, selectedRow, "setName")}
                          onChange={(e) => updateOverride(selectedRow.rowIndex, { setName: e.target.value })}
                        />
                      </EditField>
                      <EditField label="Set Code">
                        <Input
                          className="h-8 text-xs"
                          value={overrideText(overrides, selectedRow, "setCode")}
                          onChange={(e) => updateOverride(selectedRow.rowIndex, { setCode: e.target.value })}
                        />
                      </EditField>
                      <EditField label="Collector Number">
                        <Input
                          className="h-8 text-xs"
                          value={overrideText(overrides, selectedRow, "collectorNumber")}
                          onChange={(e) => updateOverride(selectedRow.rowIndex, { collectorNumber: e.target.value })}
                        />
                      </EditField>
                      <EditField label="Language">
                        <Input
                          className="h-8 text-xs"
                          value={overrideText(overrides, selectedRow, "language")}
                          onChange={(e) => updateOverride(selectedRow.rowIndex, { language: e.target.value })}
                        />
                      </EditField>
                      <EditField label="Rarity">
                        <Input
                          className="h-8 text-xs"
                          value={overrideText(overrides, selectedRow, "rarity")}
                          onChange={(e) => updateOverride(selectedRow.rowIndex, { rarity: e.target.value })}
                        />
                      </EditField>
                      <EditField label="Finish">
                        <Input
                          className="h-8 text-xs"
                          value={overrideText(overrides, selectedRow, "finish")}
                          onChange={(e) => updateOverride(selectedRow.rowIndex, { finish: e.target.value })}
                        />
                      </EditField>
                      <EditField label="Printing">
                        <Input
                          className="h-8 text-xs"
                          value={overrideText(overrides, selectedRow, "printing")}
                          onChange={(e) => updateOverride(selectedRow.rowIndex, { printing: e.target.value })}
                        />
                      </EditField>
                      <EditField label="Edition">
                        <Input
                          className="h-8 text-xs"
                          value={overrideText(overrides, selectedRow, "edition")}
                          onChange={(e) => updateOverride(selectedRow.rowIndex, { edition: e.target.value })}
                        />
                      </EditField>
                      <EditField label="Condition">
                        <Select
                          items={CONDITION_ITEMS}
                          value={overrideText(overrides, selectedRow, "condition") || "near_mint"}
                          onValueChange={(value) => updateOverride(selectedRow.rowIndex, { condition: value })}
                        >
                          <SelectTrigger className="h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {IMPORT_CONDITIONS.map((condition) => (
                              <SelectItem key={condition} value={condition}>
                                {formatConditionLabel(condition)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </EditField>
                      <EditField label="Quantity">
                        <Input
                          className="h-8 text-xs"
                          type="number"
                          min={0}
                          value={overrideText(overrides, selectedRow, "quantity")}
                          onChange={(e) => updateOverride(selectedRow.rowIndex, { quantity: e.target.value })}
                        />
                      </EditField>
                      <EditField label="Inventory Location">
                        <Input
                          className="h-8 text-xs"
                          value={overrideText(overrides, selectedRow, "location")}
                          onChange={(e) => updateOverride(selectedRow.rowIndex, { location: e.target.value })}
                        />
                      </EditField>
                      <EditField label="SKU">
                        <Input
                          className="h-8 text-xs"
                          value={overrideText(overrides, selectedRow, "sku")}
                          onChange={(e) => updateOverride(selectedRow.rowIndex, { sku: e.target.value })}
                        />
                      </EditField>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="xs"
                        disabled={loading}
                        onClick={() => handleRevalidate()}
                      >
                        {loading && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                        Re-validate row
                      </Button>
                      {selectedRow.duplicate.kind !== "none" && (
                        <span className="text-xs text-amber-700">
                          {selectedRow.duplicate.kind === "exact" ? "Exact duplicate" : "Potential duplicate"}:
                          {" "}
                          {selectedRow.duplicate.reasons.join(", ")}
                        </span>
                      )}
                    </div>

                    <div className="space-y-2">
                      <p className="text-xs font-semibold">Catalog candidates (up to 5)</p>
                      {selectedRow.match.candidates.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          No legitimate candidates found. Correct the fields above or search the catalog manually.
                        </p>
                      ) : (
                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          {selectedRow.match.candidates.map((candidate) => (
                            <div
                              key={`${candidate.card.externalProvider}:${candidate.card.externalId}`}
                              className="flex gap-2 rounded-md border p-2"
                            >
                              {candidate.card.imageUrl ? (
                                <EnlargeableCardThumbnail
                                  src={candidate.card.imageUrl}
                                  alt={candidate.card.cardName}
                                  title={candidate.card.cardName}
                                  subtitle={`${candidate.card.setCode ? `${candidate.card.setCode} · ` : ""}${candidate.card.setName} · #${candidate.card.cardNumber ?? "?"}`}
                                  label="Catalog Candidate"
                                  className="h-24"
                                  imgClassName="h-24 w-auto object-contain"
                                />
                              ) : (
                                <div className="flex h-24 w-16 items-center justify-center rounded bg-muted text-[10px] text-muted-foreground">
                                  No image
                                </div>
                              )}
                              <div className="min-w-0 flex-1 space-y-1 text-[11px]">
                                <p className="font-medium leading-tight">{candidate.card.cardName}</p>
                                <p className="text-muted-foreground">
                                  {candidate.card.setCode ? `${candidate.card.setCode} · ` : ""}
                                  {candidate.card.setName} · #{candidate.card.cardNumber ?? "?"}
                                </p>
                                <p className="text-muted-foreground">
                                  {candidate.card.finish} · {candidate.card.printing} · {candidate.card.language} ·{" "}
                                  {candidate.card.rarity ?? "—"}
                                </p>
                                <p className="font-medium">
                                  {Math.round(candidate.confidenceScore * 100)}% confidence
                                </p>
                                {candidate.conflicts.length > 0 && (
                                  <p className="text-destructive">Conflicts: {candidate.conflicts.join(", ")}</p>
                                )}
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  disabled={loading}
                                  onClick={() => handleConfirmCandidate(selectedRow.rowIndex, candidate.card)}
                                >
                                  Confirm this match
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2 border-t pt-3">
                      <p className="text-xs font-semibold">Manual catalog search</p>
                      <div className="flex flex-wrap gap-2">
                        <Input
                          className="h-8 max-w-sm text-xs"
                          placeholder={`Search ${selectedRow.gameSlug || "catalog"} by card name...`}
                          value={manualQuery}
                          onChange={(e) => setManualQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleManualSearch();
                            }
                          }}
                        />
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={manualSearching || !manualQuery.trim()}
                          onClick={handleManualSearch}
                        >
                          {manualSearching ? (
                            <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                          ) : (
                            <Search className="mr-1 h-3 w-3" />
                          )}
                          Search catalog
                        </Button>
                      </div>
                      {manualResults.length > 0 && (
                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          {manualResults.map((card) => (
                            <div
                              key={`${card.externalProvider}:${card.externalId}`}
                              className="flex gap-2 rounded-md border p-2 text-[11px]"
                            >
                              {card.imageUrl ? (
                                <EnlargeableCardThumbnail
                                  src={card.imageUrl}
                                  alt={card.cardName}
                                  title={card.cardName}
                                  subtitle={`${card.setCode ? `${card.setCode} · ` : ""}${card.setName} · #${card.cardNumber ?? "?"}`}
                                  label="Catalog Search Result"
                                  className="h-20"
                                  imgClassName="h-20 w-auto object-contain"
                                />
                              ) : (
                                <div className="flex h-20 w-14 items-center justify-center rounded bg-muted text-[10px]">
                                  No image
                                </div>
                              )}
                              <div className="min-w-0 flex-1 space-y-1">
                                <p className="font-medium leading-tight">{card.cardName}</p>
                                <p className="text-muted-foreground">
                                  {card.setCode ? `${card.setCode} · ` : ""}
                                  {card.setName} · #{card.cardNumber ?? "?"}
                                </p>
                                <p className="text-muted-foreground">
                                  {card.finish} · {card.printing} · {card.language}
                                </p>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant={
                                    selectedManualCandidate?.externalProvider === card.externalProvider &&
                                    selectedManualCandidate?.externalId === card.externalId
                                      ? "default"
                                      : "outline"
                                  }
                                  disabled={loading}
                                  onClick={() => handleConfirmCandidate(selectedRow.rowIndex, card)}
                                >
                                  {selectedManualCandidate?.externalProvider === card.externalProvider &&
                                  selectedManualCandidate?.externalId === card.externalId
                                    ? "Selected"
                                    : "Use this card"}
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setStep(3)}
                  >
                    <ArrowLeft className="mr-1 h-4 w-4" />
                    Back
                  </Button>
                  <Button type="button" size="sm" disabled={loading} onClick={openStep5}>
                    Duplicates & locations
                    <ChevronRight className="ml-1 h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}

            {/* STEP 5 */}
            {step === 5 && preview && (
              <div className="space-y-4">
                <div className="rounded-md border p-3 space-y-2">
                  <p className="text-xs font-semibold">Existing inventory behavior</p>
                  <Select
                    items={DUPLICATE_STRATEGY_ITEMS}
                    value={duplicateStrategy}
                    onValueChange={(value) => setDuplicateStrategy(value as DuplicateStrategy)}
                  >
                    <SelectTrigger className="h-8 w-full max-w-md text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="skip">Skip existing records</SelectItem>
                      <SelectItem value="merge">Merge with compatible existing inventory</SelectItem>
                      <SelectItem value="add_new">Add as new inventory</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">
                    Merge only adds quantity to an existing item when card identity,
                    variant, finish, language, condition, and location match. Card name alone is never merged.
                    Retrying the same file reuses deterministic row identifiers and skips stock already imported.
                  </p>
                </div>

                <div className="rounded-md border p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold">Inventory location mapping</p>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-muted-foreground">Default location:</span>
                      <Select
                        items={labelLocationOptions(
                          preview.locations,
                          "No default (blank stays unassigned)"
                        )}
                        value={defaultLocationId}
                        onValueChange={(value) => setDefaultLocationId(value ?? "none")}
                      >
                        <SelectTrigger className="h-7 w-64 max-w-full overflow-hidden text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">No default (blank stays unassigned)</SelectItem>
                          {preview.locations.map((location) => (
                            <SelectItem key={location.id} value={location.id}>
                              {location.code} — {location.path}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  {preview.importedLocations.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No location column was mapped, or the file has no location values.
                      A selected default location is used for rows with a blank location; otherwise they stay unassigned.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {preview.importedLocations.map((item) => {
                        const entry =
                          locationMapping[item.value] ?? {
                            action: item.suggestedLocationId ? "existing" : "unassigned",
                            locationId: item.suggestedLocationId,
                          };
                        return (
                          <div
                            key={item.value}
                            className="grid gap-2 rounded border p-2 sm:grid-cols-[1fr_170px_220px] sm:items-center"
                          >
                            <div className="text-xs">
                              <p className="font-medium">{item.value}</p>
                              <p className="text-muted-foreground">
                                {item.count} row(s)
                                {item.suggestedLocationId
                                  ? " · exact match found"
                                  : " · no exact existing location"}
                              </p>
                            </div>
                            <Select
                              items={LOCATION_ACTION_ITEMS}
                              value={entry.action}
                              onValueChange={(value) =>
                                setLocationMapping((prev) => ({
                                  ...prev,
                                  [item.value]: {
                                    action: value as LocationMappingEntry["action"],
                                    locationId:
                                      value === "existing"
                                        ? prev[item.value]?.locationId ?? item.suggestedLocationId ?? null
                                        : null,
                                    parentId: value === "create" ? prev[item.value]?.parentId ?? null : null,
                                  },
                                }))
                              }
                            >
                              <SelectTrigger className="h-7 w-full overflow-hidden text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="existing">Map to existing</SelectItem>
                                <SelectItem value="create">Create missing location</SelectItem>
                                <SelectItem value="default">Use default location</SelectItem>
                                <SelectItem value="unassigned">Leave unassigned</SelectItem>
                              </SelectContent>
                            </Select>
                            {entry.action === "existing" ? (
                              <Select
                                items={labelLocationOptions(
                                  preview.locations,
                                  "Choose location..."
                                )}
                                value={entry.locationId ?? "none"}
                                onValueChange={(value) =>
                                  setLocationMapping((prev) => ({
                                    ...prev,
                                    [item.value]: {
                                      action: "existing",
                                      locationId: value === "none" ? null : value,
                                    },
                                  }))
                                }
                              >
                                <SelectTrigger className="h-7 w-full overflow-hidden text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="none">Choose location...</SelectItem>
                                  {preview.locations.map((location) => (
                                    <SelectItem key={location.id} value={location.id}>
                                      {location.code} — {location.path}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            ) : entry.action === "create" ? (
                              <Select
                                items={{
                                  root: "Top level (use slashes for hierarchy)",
                                  ...Object.fromEntries(
                                    preview.locations.map((location) => [
                                      location.id,
                                      `Under ${location.code} — ${location.path}`,
                                    ])
                                  ),
                                }}
                                value={entry.parentId ?? "root"}
                                onValueChange={(value) =>
                                  setLocationMapping((prev) => ({
                                    ...prev,
                                    [item.value]: {
                                      action: "create",
                                      parentId: value === "root" ? null : value,
                                    },
                                  }))
                                }
                              >
                                <SelectTrigger className="h-7 w-full overflow-hidden text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="root">Top level (use slashes for hierarchy)</SelectItem>
                                  {preview.locations.map((location) => (
                                    <SelectItem key={location.id} value={location.id}>
                                      Under {location.code} — {location.path}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            ) : (
                              <span className="text-[11px] text-muted-foreground">
                                {entry.action === "default"
                                  ? "Uses the default location above"
                                  : "No location assigned; review later"}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setStep(4)}
                  >
                    <ArrowLeft className="mr-1 h-4 w-4" />
                    Back
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={loading}
                    onClick={handleStep6}
                  >
                    {loading && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                    Preview & confirm
                    <ChevronRight className="ml-1 h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}

            {/* STEP 6 */}
            {step === 6 && preview && (
              <div className="space-y-3">
                <SummaryCards preview={preview} showPlan />
                <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                  <div className="rounded border p-2">
                    <p className="text-muted-foreground">Duplicate behavior</p>
                    <p className="font-medium">
                      {duplicateStrategy === "skip"
                        ? "Skip existing"
                        : duplicateStrategy === "merge"
                          ? "Merge compatible"
                          : "Add as new"}
                    </p>
                  </div>
                  <div className="rounded border p-2">
                    <p className="text-muted-foreground">Platform</p>
                    <p className="font-medium capitalize">
                      {preview.platform} {preview.platformVerified ? "(verified)" : "(unverified)"}
                    </p>
                  </div>
                  <div className="rounded border p-2">
                    <p className="text-muted-foreground">Location mappings</p>
                    <p className="font-medium">
                      {Object.keys(locationMapping).length} imported value(s)
                    </p>
                  </div>
                  <div className="rounded border p-2">
                    <p className="text-muted-foreground">Default location</p>
                    <p className="font-medium">
                      {defaultLocationId === "none"
                        ? "None"
                        : preview.locations.find((location) => location.id === defaultLocationId)?.code ?? "Selected"}
                    </p>
                  </div>
                </div>
                <PreviewTable
                  rows={filteredPreviewRows}
                  selectedRowIndex={selectedRowIndex}
                  selectedRows={selectedRows}
                  onSelectRow={(rowIndex) => setSelectedRowIndex(rowIndex)}
                  onToggleRow={() => undefined}
                  onToggleAll={() => undefined}
                  showPlannedAction
                />
                <p className="text-[11px] text-muted-foreground">
                  Nothing is written until you confirm. Rows needing review or with no
                  catalog match are stored in import history for correction, not added
                  to inventory automatically.
                </p>
                <div className="flex items-center justify-between">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setStep(5)}
                  >
                    <ArrowLeft className="mr-1 h-4 w-4" />
                    Back
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={importing || preview.summary.validCount === 0}
                    onClick={handleCommitImport}
                  >
                    {importing && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                    Confirm & import {preview.summary.validCount} row(s)
                  </Button>
                </div>
              </div>
            )}

            {/* STEP 7 */}
            {step === 7 && activeImportId && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant="outline"
                    className={`text-xs ${STATUS_STYLES[importDetail?.import.status ?? "pending"] ?? ""}`}
                  >
                    {statusLabel(importDetail?.import.status ?? "queued")}
                  </Badge>
                  {(importDetail?.import.status === "queued" ||
                    importDetail?.import.status === "processing" ||
                    !importDetail) && (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span className="text-xs text-muted-foreground">
                        Importing in the background. You can close this dialog and return to History.
                      </span>
                    </>
                  )}
                </div>

                {importDetail && (
                  <>
                    <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-9">
                      {[
                        ["Total", importDetail.import.total_rows],
                        ["Matched", importDetail.import.matched_rows],
                        ["Unmatched", importDetail.import.unmatched_rows],
                        ["Invalid", importDetail.import.invalid_rows],
                        ["Imported", importDetail.import.imported_rows],
                        ["Updated", importDetail.import.updated_rows],
                        ["Skipped", importDetail.import.skipped_rows],
                        ["Review", importDetail.import.review_rows],
                        ["Failed", importDetail.import.failed_rows],
                      ].map(([label, value]) => (
                        <div key={String(label)} className="rounded-md border p-2.5">
                          <p className="text-muted-foreground">{label}</p>
                          <p className="text-lg font-semibold tabular-nums">{value}</p>
                        </div>
                      ))}
                    </div>
                    {importDetail.import.error_message && (
                      <Alert variant="destructive">
                        <AlertTriangle className="h-4 w-4" />
                        <AlertDescription className="text-xs">
                          {importDetail.import.error_message}
                        </AlertDescription>
                      </Alert>
                    )}
                    {rollbackResult && (
                      <Alert>
                        <CheckCircle2 className="h-4 w-4" />
                        <AlertDescription className="text-xs">
                          {rollbackResult.message}
                        </AlertDescription>
                      </Alert>
                    )}
                    {importDetail.import.failed_rows > 0 && (
                      <div className="rounded-md border p-3 text-xs space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-semibold">Failed or blocked rows</p>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={retrying}
                            onClick={() => handleRetryImport(activeImportId)}
                          >
                            {retrying && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                            Retry failed rows
                          </Button>
                        </div>
                        <div className="max-h-40 space-y-1 overflow-auto">
                          {importDetail.rows
                            .filter((row) => row.status === "failed")
                            .map((row) => (
                              <p key={row.id} className="text-destructive">
                                Row {row.row_index}: {row.review_reason || row.errors?.join("; ") || "Failed"}
                              </p>
                            ))}
                        </div>
                      </div>
                    )}
                  </>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={openHistory}>
                    <History className="mr-1 h-4 w-4" />
                    View import history
                  </Button>
                  <div className="flex gap-2">
                    {(importDetail?.import.status === "completed" ||
                      importDetail?.import.status === "partial") && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={rollbackBusy}
                        onClick={() => performRollback(activeImportId)}
                      >
                        {rollbackBusy ? (
                          <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                        ) : (
                          <RotateCcw className="mr-1 h-3 w-3" />
                        )}
                        Roll back import
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        onImported();
                        resetWizard();
                      }}
                    >
                      Start another import
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <ConfirmationDialog
      open={rollbackTargetId !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setRollbackTargetId(null);
      }}
      title="Roll back this import?"
      description={
        rollbackTargetId
          ? `Import ${rollbackTargetId.slice(0, 8).toUpperCase()} will be reversed. Only rows with no later inventory activity are changed.`
          : "Only rows with no later inventory activity are reversed."
      }
      confirmLabel="Roll back import"
      destructive
      busy={rollbackBusy}
      onConfirm={() => {
        const target = rollbackTargetId;
        setRollbackTargetId(null);
        if (target) void performRollback(target);
      }}
    />
    </>
  );
}

function SummaryCards({
  preview,
  showPlan = false,
}: {
  preview: ImportPreviewResponse;
  showPlan?: boolean;
}) {
  const summary = preview.summary;
  const cards = [
    ["Total rows", summary.totalRows, ""],
    ["Valid", summary.validCount, "text-emerald-700"],
    ["Matched", summary.matchedCount, "text-emerald-700"],
    ["Needs review", summary.needsReviewCount, "text-amber-700"],
    ["Unmatched", summary.unmatchedCount, "text-orange-700"],
    ["Duplicates", summary.duplicateCount, "text-amber-700"],
    ["Invalid", summary.invalidCount, "text-destructive"],
  ] as const;
  const planned = showPlan
    ? preview.preview.reduce(
        (acc, row) => {
          acc[row.plannedAction] = (acc[row.plannedAction] ?? 0) + 1;
          return acc;
        },
        {} as Record<string, number>
      )
    : null;
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {cards.map(([label, value, color]) => (
          <div key={label} className="rounded-md border p-2.5 text-xs">
            <p className="text-muted-foreground">{label}</p>
            <p className={`text-lg font-semibold tabular-nums ${color}`}>{value}</p>
          </div>
        ))}
      </div>
      {planned && (
        <p className="text-[11px] text-muted-foreground">
          Planned actions on visible preview: add {planned.add ?? 0}, merge {planned.merge ?? 0},
          skip {planned.skip ?? 0}, review/needs attention {planned.review ?? 0}, invalid{" "}
          {planned.invalid ?? 0}.
        </p>
      )}
    </div>
  );
}

function EditField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="space-y-1">
      <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function overrideText(
  overrides: Record<string, ImportRowOverride>,
  row: ImportPreviewRow,
  field: keyof ImportRowOverride
): string {
  const override = overrides[String(row.rowIndex)];
  if (override && field in override) {
    const value = override[field];
    if (value === null || value === undefined) return "";
    return String(value);
  }
  const raw = row[field as keyof ImportPreviewRow];
  if (field === "game") return row.gameSlug ?? "";
  if (raw === null || raw === undefined) return "";
  return String(raw);
}

const PREVIEW_COLUMNS: TableColumnDef[] = [
  { id: "status", label: "Import Status", locked: true },
  { id: "card", label: "Card Name", locked: true },
  { id: "game", label: "Game" },
  { id: "set", label: "Set" },
  { id: "number", label: "Card Number" },
  { id: "language", label: "Language" },
  { id: "rarity", label: "Rarity" },
  { id: "finish", label: "Finish" },
  { id: "condition", label: "Condition" },
  { id: "quantity", label: "Quantity" },
  { id: "location", label: "Location" },
  { id: "confidence", label: "Match Confidence" },
  { id: "plan", label: "Plan" },
];

function PreviewTable({
  rows,
  selectedRowIndex,
  selectedRows,
  onSelectRow,
  onToggleRow,
  onToggleAll,
  showPlannedAction = false,
}: {
  rows: ImportPreviewRow[];
  selectedRowIndex: number | null;
  selectedRows: Set<number>;
  onSelectRow: (rowIndex: number) => void;
  onToggleRow: (rowIndex: number, checked: boolean) => void;
  onToggleAll: (checked: boolean) => void;
  showPlannedAction?: boolean;
}) {
  const prefs = useTablePrefs("inventory-csv-preview", PREVIEW_COLUMNS, {
    defaultPageSize: 25,
  });
  const sort = useSortableRows(
    rows,
    {
      status: (row) => statusLabel(rowStatus(row)),
      card: (row) => row.cardName,
      game: (row) => row.gameSlug,
      set: (row) => row.setName || row.setCode,
      number: (row) => row.collectorNumber,
      language: (row) => row.language,
      rarity: (row) => row.rarity,
      finish: (row) => row.finish,
      condition: (row) => row.condition,
      quantity: (row) => row.quantity,
      location: (row) => row.location,
      confidence: (row) => row.match.confidenceScore,
      plan: (row) => row.plannedAction,
    }
  );
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(sort.sortedRows.length / prefs.pageSize));
  const safePage = Math.min(page, pageCount);
  const pagedRows = sort.sortedRows.slice(
    (safePage - 1) * prefs.pageSize,
    safePage * prefs.pageSize
  );
  const columns = showPlannedAction
    ? PREVIEW_COLUMNS
    : PREVIEW_COLUMNS.filter((c) => c.id !== "plan");
  const visibleCount = columns.filter((c) => prefs.isVisible(c.id)).length;
  const hasSelection = !showPlannedAction;

  const headerProps = {
    sortKey: sort.sortKey,
    sortDirection: sort.sortDirection,
    onSort: sort.toggleSort,
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
        <span className="text-xs text-muted-foreground tabular-nums">
          {sort.sortedRows.length} row{sort.sortedRows.length === 1 ? "" : "s"}
          {rows.length !== sort.sortedRows.length ? ` of ${rows.length}` : ""}
        </span>
        <TableColumnsMenu columns={columns} prefs={prefs} />
      </div>
      <div className="max-h-72 overflow-auto">
      <table className="w-full min-w-[1080px] text-xs">
        <thead className="sticky top-0 z-10 border-b bg-muted/95 text-[11px] text-muted-foreground backdrop-blur-xs">
          <tr>
            {hasSelection && (
              <th className="w-8 px-2 py-2 text-left">
                <input
                  type="checkbox"
                  aria-label="Select all visible rows"
                  checked={rows.length > 0 && rows.every((row) => selectedRows.has(row.rowIndex))}
                  onChange={(e) => onToggleAll(e.target.checked)}
                />
              </th>
            )}
            <SortableHeader label="Import Status" columnKey="status" {...headerProps} />
            <SortableHeader label="Card Name" columnKey="card" {...headerProps} />
            {prefs.isVisible("game") && <SortableHeader label="Game" columnKey="game" {...headerProps} />}
            {prefs.isVisible("set") && <SortableHeader label="Set" columnKey="set" {...headerProps} />}
            {prefs.isVisible("number") && <SortableHeader label="Card Number" columnKey="number" {...headerProps} />}
            {prefs.isVisible("language") && <SortableHeader label="Language" columnKey="language" {...headerProps} />}
            {prefs.isVisible("rarity") && <SortableHeader label="Rarity" columnKey="rarity" {...headerProps} />}
            {prefs.isVisible("finish") && <SortableHeader label="Finish" columnKey="finish" {...headerProps} />}
            {prefs.isVisible("condition") && <SortableHeader label="Condition" columnKey="condition" {...headerProps} />}
            {prefs.isVisible("quantity") && <SortableHeader label="Quantity" columnKey="quantity" align="right" {...headerProps} />}
            {prefs.isVisible("location") && <SortableHeader label="Location" columnKey="location" {...headerProps} />}
            {prefs.isVisible("confidence") && <SortableHeader label="Match Confidence" columnKey="confidence" {...headerProps} />}
            {showPlannedAction && prefs.isVisible("plan") && <SortableHeader label="Plan" columnKey="plan" {...headerProps} />}
          </tr>
        </thead>
        <tbody
          className={`divide-y ${prefs.density === "compact" ? "[&_td]:py-1.5" : ""}`}
        >
          {rows.length === 0 ? (
            <TableEmptyRow
              colSpan={Math.max(1, visibleCount + (hasSelection ? 1 : 0))}
              title="No rows match this filter"
              description="Adjust the filter or upload another CSV file."
              className="py-6"
            />
          ) : (
            pagedRows.map((row) => {
              const status = rowStatus(row);
              const selected = selectedRowIndex === row.rowIndex;
              return (
                <tr
                  key={row.rowIndex}
                  className={`table-row-hover cursor-pointer align-top ${selected ? "bg-primary/5" : "hover:bg-muted/30"}`}
                  onClick={() => onSelectRow(row.rowIndex)}
                >
                  {hasSelection && (
                    <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Select row ${row.rowIndex}`}
                        checked={selectedRows.has(row.rowIndex)}
                        onChange={(e) => onToggleRow(row.rowIndex, e.target.checked)}
                      />
                    </td>
                  )}
                  <td className="px-3 py-2">
                    <Badge variant="outline" className={`whitespace-nowrap text-[10px] ${STATUS_STYLES[status] ?? ""}`}>
                      {statusLabel(status)}
                    </Badge>
                    <p className="mt-1 text-[10px] text-muted-foreground">Row {row.rowIndex}</p>
                  </td>
                  <td className="min-w-44 px-3 py-2">
                    <CardPreview
                      imageUrl={row.imageUrl || row.match.bestMatch?.imageUrl}
                      primaryLabel="Card Image"
                      title={row.cardName || "—"}
                      wrapTitle
                      hidePlaceholder
                    />
                  </td>
                  {prefs.isVisible("game") && (
                    <td className="px-3 py-2 text-[10px] uppercase">{row.gameSlug || "—"}</td>
                  )}
                  {prefs.isVisible("set") && (
                    <td className="min-w-28 px-3 py-2">
                      {row.setName || row.setCode || "—"}
                      {row.setCode && row.setName ? (
                        <span className="block text-[10px] text-muted-foreground">{row.setCode}</span>
                      ) : null}
                    </td>
                  )}
                  {prefs.isVisible("number") && (
                    <td className="px-3 py-2 font-mono">{row.collectorNumber || "—"}</td>
                  )}
                  {prefs.isVisible("language") && (
                    <td className="px-3 py-2 uppercase">{row.language || "—"}</td>
                  )}
                  {prefs.isVisible("rarity") && (
                    <td className="px-3 py-2">{row.rarity || "—"}</td>
                  )}
                  {prefs.isVisible("finish") && (
                    <td className="px-3 py-2">{row.finish || "—"}</td>
                  )}
                  {prefs.isVisible("condition") && (
                    <td className="px-3 py-2">
                      {row.condition ? formatConditionLabel(row.condition) : "—"}
                    </td>
                  )}
                  {prefs.isVisible("quantity") && (
                    <td className="px-3 py-2 text-right tabular-nums">{row.quantity}</td>
                  )}
                  {prefs.isVisible("location") && (
                    <td className="px-3 py-2">{row.location || "—"}</td>
                  )}
                  {prefs.isVisible("confidence") && (
                    <td className="px-3 py-2 whitespace-nowrap">
                      {row.match.status === "matched" && row.match.confidenceScore !== null
                        ? `${Math.round(row.match.confidenceScore * 100)}%`
                        : row.match.status === "needs_review"
                          ? "Review"
                          : row.match.status === "unmatched"
                            ? "—"
                            : "Invalid"}
                    </td>
                  )}
                  {showPlannedAction && prefs.isVisible("plan") && (
                    <td className="px-3 py-2">
                      <Badge variant="outline" className="whitespace-nowrap text-[10px] capitalize">
                        {row.plannedAction}
                      </Badge>
                    </td>
                  )}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
      </div>
      <TablePagination
        page={safePage}
        pageCount={pageCount}
        pageSize={prefs.pageSize}
        total={sort.sortedRows.length}
        onPageChange={setPage}
        onPageSizeChange={prefs.setPageSize}
      />
    </div>
  );
}
