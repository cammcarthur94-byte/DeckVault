"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  GitMerge,
  Image as ImageIcon,
  Layers,
  Loader2,
  MapPin,
  RefreshCw,
  Rows3,
  Search,
  Store,
  X,
  Check,
} from "lucide-react";
import type {
  CompatibleDuplicateGroup,
  MergeInventoryRecord,
  MergeLocationStrategy,
} from "@/lib/inventory/merge";
import { getRecordLocationLines } from "@/lib/inventory/merge";
import { formatConditionLabel } from "@/components/scanning/types";
import { CombineCardsDialog } from "@/components/inventory/combine-cards-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MetricCard } from "@/components/shared/metric-card";
import {
  ClearFiltersButton,
  TablePagination,
  useTablePrefs,
} from "@/components/shared/data-table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatCurrencyValue } from "@/lib/pricing/currency";
import { cn } from "@/lib/utils";

interface LocationOption {
  id: string;
  code: string;
  path: string;
}

interface CompatibleSummary {
  compatibleGroups: number;
  recordsInvolved: number;
  combinedQuantity: number;
  exactMatchGroups: number;
  missingDetailsGroups: number;
}

interface BulkFailure {
  card: string;
  error: string;
}

interface BulkCombineResult {
  total: number;
  succeeded: number;
  failed: BulkFailure[];
  syncIssues: BulkFailure[];
}

interface DuplicateManagementViewProps {
  locations: LocationOption[];
  refreshToken?: number;
  standalone?: boolean;
  onBack?: () => void;
  onReviewCombine?: (itemIds: string[]) => void;
  onInventoryChanged?: () => void | Promise<void>;
}

function makeRequestKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `merge-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function formatMoney(value: unknown, currency?: string | null): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = Number(value);
  if (!Number.isFinite(num)) return "—";
  return formatCurrencyValue(num, currency || "USD");
}

function locationLinesText(record: MergeInventoryRecord): string {
  const lines = getRecordLocationLines(record);
  if (lines.length === 0) return "Unassigned";
  return lines.map((line) => `${line.code} (${line.quantity})`).join(" · ");
}

function matchBadgeClass(status: CompatibleDuplicateGroup["matchStatus"]): string {
  if (status === "exact_match") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }
  return "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300";
}

export function DuplicateManagementView({
  locations,
  refreshToken = 0,
  standalone = false,
  onBack,
  onReviewCombine,
  onInventoryChanged,
}: DuplicateManagementViewProps) {
  const [groups, setGroups] = useState<CompatibleDuplicateGroup[]>([]);
  const [summary, setSummary] = useState<CompatibleSummary | null>(null);
  const [selections, setSelections] = useState<Record<string, string[]>>({});
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
  const [showInternalIds, setShowInternalIds] = useState<Set<string>>(new Set());
  const [bulkSelectedKeys, setBulkSelectedKeys] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [matchFilter, setMatchFilter] = useState<"all" | "exact_match" | "needs_review">("all");
  const [sortBy, setSortBy] = useState<"card" | "rows" | "qty" | "locations">("card");
  const [tablePage, setTablePage] = useState(1);
  const tablePrefs = useTablePrefs(
    "duplicates",
    [{ id: "groups", label: "Groups", locked: true }],
    { defaultPageSize: 10 }
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  // Standalone combine preview dialog state
  const [activeCombineIds, setActiveCombineIds] = useState<string[]>([]);

  // Bulk combine confirmation dialog state
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkStrategy, setBulkStrategy] = useState<MergeLocationStrategy>("keep");
  const [bulkDestinationId, setBulkDestinationId] = useState("");
  const [bulkRunning, setBulkRunning] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const [bulkResult, setBulkResult] = useState<BulkCombineResult | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/inventory/duplicates", { cache: "no-store" })
      .then(async (res) => ({ ok: res.ok, json: await res.json().catch(() => ({})) }))
      .then(({ ok, json }) => {
        if (cancelled) return;
        if (!ok) {
          setError(json.error || "Could not scan inventory for duplicates.");
          setLoading(false);
          return;
        }
        const loaded: CompatibleDuplicateGroup[] = Array.isArray(json.compatibleGroups)
          ? json.compatibleGroups
          : [];
        setGroups(loaded);
        setSummary(
          json.compatibleSummary ?? {
            compatibleGroups: loaded.length,
            recordsInvolved: loaded.reduce((sum, g) => sum + g.recordCount, 0),
            combinedQuantity: loaded.reduce((sum, g) => sum + g.combinedQuantity, 0),
            exactMatchGroups: loaded.filter((g) => g.matchStatus === "exact_match").length,
            missingDetailsGroups: loaded.filter((g) => g.matchStatus === "needs_review").length,
          }
        );
        const nextSelections: Record<string, string[]> = {};
        for (const group of loaded) {
          nextSelections[group.key] = group.records.map((r) => r.id);
        }
        setSelections(nextSelections);
        setBulkSelectedKeys((current) => {
          const validKeys = new Set(loaded.map((group) => group.key));
          return new Set(Array.from(current).filter((key) => validKeys.has(key)));
        });
        setError(null);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError("Network error while scanning inventory for duplicates.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshToken, reloadToken]);

  const visibleGroups = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = groups.filter((group) => {
      if (matchFilter !== "all" && group.matchStatus !== matchFilter) {
        return false;
      }
      if (!query) return true;
      const haystack = [
        group.cardName,
        group.setName ?? "",
        group.cardNumber ?? "",
        group.rarity ?? "",
        group.finish ?? "",
        group.condition ?? "",
        group.gameSlug,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (sortBy === "rows") return b.recordCount - a.recordCount;
      if (sortBy === "qty") {
        const qtyA = a.records.reduce((sum, r) => sum + Math.max(0, Number(r.quantity) || 0), 0);
        const qtyB = b.records.reduce((sum, r) => sum + Math.max(0, Number(r.quantity) || 0), 0);
        return qtyB - qtyA;
      }
      if (sortBy === "locations") return b.locationCount - a.locationCount;
      return a.cardName.localeCompare(b.cardName, undefined, {
        numeric: true,
        sensitivity: "base",
      });
    });
    return sorted;
  }, [groups, search, matchFilter, sortBy]);

  const pageCount = Math.max(
    1,
    Math.ceil(visibleGroups.length / tablePrefs.pageSize)
  );
  const safePage = Math.min(tablePage, pageCount);
  const pagedGroups = visibleGroups.slice(
    (safePage - 1) * tablePrefs.pageSize,
    safePage * tablePrefs.pageSize
  );

  // Only Exact Match groups with every record selected can be combined in bulk.
  const isBulkEligible = (group: CompatibleDuplicateGroup): boolean => {
    if (group.matchStatus !== "exact_match") return false;
    const chosen = selections[group.key] ?? group.records.map((r) => r.id);
    return chosen.length >= 2 && chosen.length === group.records.length;
  };

  const bulkEligibleVisibleGroups = useMemo(
    () => visibleGroups.filter((group) => isBulkEligible(group)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleGroups, selections]
  );

  const selectedBulkGroups = useMemo(
    () =>
      groups.filter(
        (group) => bulkSelectedKeys.has(group.key) && isBulkEligible(group)
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groups, bulkSelectedKeys, selections]
  );

  function toggleExpanded(groupKey: string) {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  }

  function toggleRecord(groupKey: string, itemId: string) {
    setSelections((prev) => {
      const current = new Set(prev[groupKey] ?? []);
      if (current.has(itemId)) current.delete(itemId);
      else current.add(itemId);
      return { ...prev, [groupKey]: Array.from(current) };
    });
  }

  function toggleBulkGroup(groupKey: string) {
    setBulkSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  }

  function toggleAllBulkGroups() {
    setBulkSelectedKeys(() => {
      const eligibleKeys = bulkEligibleVisibleGroups.map((group) => group.key);
      const allSelected =
        eligibleKeys.length > 0 &&
        eligibleKeys.every((key) => bulkSelectedKeys.has(key));
      return allSelected ? new Set() : new Set(eligibleKeys);
    });
  }

  function openCombineForGroup(group: CompatibleDuplicateGroup) {
    const selectedIds = selections[group.key] ?? group.records.map((r) => r.id);
    if (selectedIds.length < 2) return;
    if (onReviewCombine && !standalone) {
      onReviewCombine(selectedIds);
    } else {
      setActiveCombineIds(selectedIds);
    }
  }

  async function handleBulkCombine() {
    if (bulkRunning || selectedBulkGroups.length === 0) return;
    if (bulkStrategy === "single" && !bulkDestinationId) {
      setBulkError("Choose a destination location to move all stock into.");
      return;
    }

    setBulkRunning(true);
    setBulkError(null);
    setBulkProgress({ done: 0, total: selectedBulkGroups.length });

    const failed: BulkFailure[] = [];
    const syncIssues: BulkFailure[] = [];
    let succeeded = 0;

    for (let i = 0; i < selectedBulkGroups.length; i += 1) {
      const group = selectedBulkGroups[i];
      const itemIds = selections[group.key] ?? group.records.map((r) => r.id);
      const cardLabel = [
        group.cardName,
        group.setName,
        group.cardNumber ? `#${group.cardNumber}` : null,
      ]
        .filter(Boolean)
        .join(" · ");

      try {
        // Fresh server preview ensures quantities and compatibility are still valid
        const previewRes = await fetch("/api/inventory/merge/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            itemIds,
            strategy: bulkStrategy,
            destinationLocationId:
              bulkStrategy === "single" ? bulkDestinationId || null : null,
            canonicalItemId: itemIds[0] ?? null,
          }),
        });
        const previewJson = await previewRes.json().catch(() => ({}));
        const preview = previewJson.preview;
        if (!previewRes.ok || !preview?.canCombine) {
          failed.push({
            card: cardLabel,
            error:
              previewJson.error ||
              "This group changed or is no longer compatible. Refresh and review it individually.",
          });
          setBulkProgress({ done: i + 1, total: selectedBulkGroups.length });
          continue;
        }

        const expected = Object.fromEntries(
          (preview.records as MergeInventoryRecord[]).map((record) => [
            record.id,
            {
              quantity: record.quantity,
              reserved_quantity: record.reserved_quantity,
            },
          ])
        );

        // Each compatible group is combined in its own atomic transaction
        const mergeRes = await fetch("/api/inventory/merge", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requestKey: makeRequestKey(),
            itemIds,
            canonicalItemId: preview.canonicalItemId,
            strategy: bulkStrategy,
            destinationLocationId:
              bulkStrategy === "single" ? bulkDestinationId || null : null,
            expected,
          }),
        });
        const mergeJson = await mergeRes.json().catch(() => ({}));
        if (!mergeRes.ok) {
          failed.push({
            card: cardLabel,
            error: mergeJson.error || "Could not combine this group.",
          });
        } else {
          succeeded += 1;
          if (mergeJson.sync && !mergeJson.sync.ok) {
            syncIssues.push({
              card: cardLabel,
              error:
                mergeJson.sync.error ||
                "Marketplace sync needs attention. Retry from Sync Activity.",
            });
          }
        }
      } catch {
        failed.push({
          card: cardLabel,
          error: "Network error while combining this group.",
        });
      }
      setBulkProgress({ done: i + 1, total: selectedBulkGroups.length });
    }

    setBulkResult({
      total: selectedBulkGroups.length,
      succeeded,
      failed,
      syncIssues,
    });
    setBulkSelectedKeys(new Set());
    setBulkOpen(false);
    setBulkRunning(false);
    setBulkProgress(null);
    if (onInventoryChanged) {
      await onInventoryChanged();
    }
    setReloadToken((value) => value + 1);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {standalone ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 -ml-2"
            nativeButton={false}
            render={<Link href="/inventory" />}
          >
            <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
            Back to Inventory
          </Button>
        ) : onBack ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 -ml-2"
            onClick={onBack}
          >
            <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
            Back to Inventory
          </Button>
        ) : (
          <div />
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8"
          onClick={() => {
            setLoading(true);
            setReloadToken((value) => value + 1);
          }}
          disabled={loading}
        >
          <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", loading && "animate-spin")} />
          Rescan Inventory
        </Button>
      </div>

      {info && (
        <Alert>
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          <AlertDescription className="text-xs">{info}</AlertDescription>
        </Alert>
      )}

      {bulkResult && (
        <Alert variant={bulkResult.failed.length > 0 ? "destructive" : undefined}>
          {bulkResult.failed.length > 0 ? (
            <AlertTriangle className="h-4 w-4" />
          ) : (
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          )}
          <AlertTitle className="text-sm">
            Combined {bulkResult.succeeded} of {bulkResult.total} duplicate group
            {bulkResult.total === 1 ? "" : "s"}.
          </AlertTitle>
          {(bulkResult.failed.length > 0 || bulkResult.syncIssues.length > 0) && (
            <AlertDescription className="space-y-1 text-xs">
              {bulkResult.failed.map((failure) => (
                <p key={`${failure.card}-${failure.error}`}>
                  {failure.card}: {failure.error}
                </p>
              ))}
              {bulkResult.syncIssues.map((issue) => (
                <p key={`${issue.card}-sync`}>
                  {issue.card}: {issue.error}
                </p>
              ))}
            </AlertDescription>
          )}
        </Alert>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle className="text-sm">Could not load duplicates</AlertTitle>
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}

      {!loading && summary && (
        <section
          aria-label="Duplicate summary"
          className="grid grid-cols-1 gap-2.5 sm:grid-cols-3"
        >
          <MetricCard
            compact
            label="Compatible Groups"
            value={summary.compatibleGroups.toLocaleString()}
            subtext={
              summary.compatibleGroups === 0
                ? "Inventory is clean"
                : `${summary.exactMatchGroups} exact match${summary.missingDetailsGroups > 0 ? ` · ${summary.missingDetailsGroups} missing details` : ""}`
            }
            icon={<Copy className="h-3.5 w-3.5" />}
            tone={summary.compatibleGroups > 0 ? "accent" : "default"}
          />
          <MetricCard
            compact
            label="Records to Combine"
            value={summary.recordsInvolved.toLocaleString()}
            subtext="Identical printings across separate rows"
            icon={<GitMerge className="h-3.5 w-3.5" />}
          />
          <MetricCard
            compact
            label="Combined Units"
            value={summary.combinedQuantity.toLocaleString()}
            subtext="Total quantity preserved across locations"
            icon={<Layers className="h-3.5 w-3.5" />}
          />
        </section>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-lg border border-dashed py-14 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Scanning inventory for compatible duplicates...
        </div>
      ) : groups.length === 0 && !error ? (
        <Card className="shadow-xs">
          <CardContent className="p-10 text-center">
            <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-600" />
            <p className="mt-2.5 text-sm font-semibold">
              No compatible duplicate groups found
            </p>
            <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
              Every active inventory record has a unique combination of game, set,
              collector number, rarity, finish, edition, language, condition, and
              grading.
            </p>
            {standalone ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-4"
                nativeButton={false}
                render={<Link href="/inventory" />}
              >
                Return to Inventory
              </Button>
            ) : onBack ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-4"
                onClick={onBack}
              >
                Return to Inventory
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <Card className="shadow-xs">
          <CardHeader className="space-y-3 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative min-w-[240px] flex-1">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  className="h-8 pl-8 text-xs"
                  placeholder="Search card name, set, number, finish, or condition..."
                  aria-label="Filter duplicate groups"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setTablePage(1);
                  }}
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Clear duplicate search"
                    className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={matchFilter}
                  onValueChange={(v) => {
                    if (v) {
                      setMatchFilter(v as "all" | "exact_match" | "needs_review");
                      setTablePage(1);
                    }
                  }}
                >
                  <SelectTrigger
                    className="h-8 w-full text-xs sm:w-40"
                    aria-label="Filter duplicate groups by match type"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All match types</SelectItem>
                    <SelectItem value="exact_match">Exact matches</SelectItem>
                    <SelectItem value="needs_review">Needs review</SelectItem>
                  </SelectContent>
                </Select>
                <Select
                  value={sortBy}
                  onValueChange={(v) => {
                    if (v) {
                      setSortBy(v as "card" | "rows" | "qty" | "locations");
                      setTablePage(1);
                    }
                  }}
                >
                  <SelectTrigger
                    className="h-8 w-full text-xs sm:w-44"
                    aria-label="Sort duplicate groups"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="card">Sort: Card name</SelectItem>
                    <SelectItem value="rows">Sort: Most rows</SelectItem>
                    <SelectItem value="qty">Sort: Highest qty</SelectItem>
                    <SelectItem value="locations">Sort: Most locations</SelectItem>
                  </SelectContent>
                </Select>
                <ClearFiltersButton
                  show={Boolean(search) || matchFilter !== "all"}
                  onClick={() => {
                    setSearch("");
                    setMatchFilter("all");
                    setTablePage(1);
                  }}
                />
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 gap-1.5 text-xs"
                      />
                    }
                  >
                    <Rows3 className="h-3.5 w-3.5" />
                    Density
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-40">
                    <DropdownMenuItem
                      onClick={() => tablePrefs.setDensity("comfortable")}
                      className="justify-between"
                    >
                      Comfortable
                      {tablePrefs.density === "comfortable" && (
                        <Check className="h-3.5 w-3.5" />
                      )}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => tablePrefs.setDensity("compact")}
                      className="justify-between"
                    >
                      Compact
                      {tablePrefs.density === "compact" && (
                        <Check className="h-3.5 w-3.5" />
                      )}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <label
                  className="flex cursor-pointer items-center gap-2 rounded-lg border bg-muted/30 px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 hover:bg-muted/50"
                  title="Only Exact Match groups can be combined in bulk."
                >
                  <input
                    type="checkbox"
                    checked={
                      bulkEligibleVisibleGroups.length > 0 &&
                      bulkEligibleVisibleGroups.every((g) =>
                        bulkSelectedKeys.has(g.key)
                      )
                    }
                    disabled={bulkEligibleVisibleGroups.length === 0}
                    onChange={toggleAllBulkGroups}
                    aria-label="Select all exact match duplicate groups"
                  />
                  Select all exact matches ({bulkEligibleVisibleGroups.length})
                </label>
                <Button
                  type="button"
                  size="sm"
                  className="h-8"
                  disabled={selectedBulkGroups.length === 0}
                  onClick={() => {
                    setBulkError(null);
                    setBulkStrategy("keep");
                    setBulkDestinationId("");
                    setBulkOpen(true);
                  }}
                >
                  <GitMerge className="mr-1.5 h-3.5 w-3.5" />
                  Combine Selected Groups
                  {selectedBulkGroups.length > 0
                    ? ` (${selectedBulkGroups.length})`
                    : ""}
                </Button>
              </div>
            </div>
          </CardHeader>

          <CardContent className="space-y-2.5 pt-0">
            {groups.length > 0 && (
              <p className="text-[11px] text-muted-foreground">
                Showing {visibleGroups.length.toLocaleString()} of{" "}
                {groups.length.toLocaleString()} compatible group
                {groups.length === 1 ? "" : "s"}.
              </p>
            )}
            {visibleGroups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border/80 bg-muted/20 px-4 py-8 text-center text-xs text-muted-foreground">
                <p>No compatible duplicate groups match your filters.</p>
                {(search || matchFilter !== "all") && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className="mt-3"
                    onClick={() => {
                      setSearch("");
                      setMatchFilter("all");
                      setTablePage(1);
                    }}
                  >
                    Clear filters
                  </Button>
                )}
              </div>
            ) : (
              pagedGroups.map((group) => {
                const expanded = expandedKeys.has(group.key);
                const selectedIds = new Set(
                  selections[group.key] ?? group.records.map((r) => r.id)
                );
                const selectedRecords = group.records.filter((r) =>
                  selectedIds.has(r.id)
                );
                const selectedQty = selectedRecords.reduce(
                  (sum, r) => sum + Math.max(0, Number(r.quantity) || 0),
                  0
                );
                const canCombineGroup = selectedRecords.length >= 2;
                const showIds = showInternalIds.has(group.key);

                return (
                  <div
                    key={group.key}
                    className={cn(
                      "overflow-hidden rounded-xl border shadow-xs transition-all duration-200 ease-out hover:shadow-sm",
                      bulkSelectedKeys.has(group.key)
                        ? "border-primary/40 bg-primary/[0.02]"
                        : "border-border/70 bg-card hover:border-primary/25"
                    )}
                  >
                    {/* Main Group Row */}
                    <div
                      className={cn(
                        "flex flex-wrap items-center gap-3",
                        tablePrefs.density === "compact" ? "p-2" : "p-3"
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={bulkSelectedKeys.has(group.key)}
                        disabled={!canCombineGroup || group.matchStatus !== "exact_match"}
                        onChange={() => toggleBulkGroup(group.key)}
                        aria-label={`Select ${group.cardName} for bulk combine`}
                        title={
                          group.matchStatus === "exact_match"
                            ? "Select for bulk combine"
                            : "Only Exact Match groups can be combined in bulk. Combine this group individually."
                        }
                        className="h-4 w-4 shrink-0 cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-40"
                      />

                      {/* Card Thumbnail */}
                      <div className="flex h-14 w-10 shrink-0 items-center justify-center overflow-hidden rounded border bg-muted">
                        {group.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={group.imageUrl}
                            alt={group.cardName}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <ImageIcon className="h-4 w-4 text-muted-foreground" />
                        )}
                      </div>

                      {/* Card Identity */}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p
                            className="break-words text-sm font-semibold"
                            title={group.cardName}
                          >
                            {group.cardName}
                          </p>
                          <Badge
                            variant="outline"
                            className={cn("text-[10px]", matchBadgeClass(group.matchStatus))}
                          >
                            {group.matchLabel}
                          </Badge>
                          {group.marketplaceListingCount > 0 && (
                            <Badge variant="secondary" className="gap-1 text-[10px] font-normal">
                              <Store className="h-2.5 w-2.5" />
                              {group.marketplaceListingCount} listing
                              {group.marketplaceListingCount === 1 ? "" : "s"}
                            </Badge>
                          )}
                        </div>
                        <p className="break-words text-xs text-muted-foreground">
                          {[
                            group.setName,
                            group.cardNumber ? `#${group.cardNumber}` : null,
                            formatConditionLabel(group.condition || "near_mint"),
                            group.finish,
                            group.rarity,
                            group.edition,
                            group.language?.toUpperCase(),
                            group.gradingSummary,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>

                      {/* Clean Group Metrics */}
                      <div className="flex flex-wrap items-center gap-5 text-xs">
                        <div className="text-center">
                          <p className="font-semibold tabular-nums">
                            {selectedRecords.length}
                            {selectedRecords.length !== group.recordCount
                              ? `/${group.recordCount}`
                              : ""}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            Row{group.recordCount === 1 ? "" : "s"}
                          </p>
                        </div>
                        <div className="text-center">
                          <p className="font-semibold tabular-nums">{selectedQty}</p>
                          <p className="text-[11px] text-muted-foreground">Qty</p>
                        </div>
                        <div className="text-center">
                          <p className="font-semibold tabular-nums">
                            {group.locationCount}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            Location{group.locationCount === 1 ? "" : "s"}
                          </p>
                        </div>
                      </div>

                      {/* Row Actions */}
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-8 px-2 text-xs text-muted-foreground"
                          onClick={() => toggleExpanded(group.key)}
                          aria-expanded={expanded}
                        >
                          {expanded ? (
                            <ChevronDown className="mr-1 h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="mr-1 h-3.5 w-3.5" />
                          )}
                          Details
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          className="h-8"
                          disabled={!canCombineGroup}
                          onClick={() => openCombineForGroup(group)}
                        >
                          <GitMerge className="mr-1.5 h-3.5 w-3.5" />
                          Combine
                        </Button>
                      </div>
                    </div>

                    {/* Expandable Record Details (hidden by default; no ID dumps) */}
                    {expanded && (
                      <div className="space-y-2.5 border-t bg-muted/20 px-4 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <p className="text-muted-foreground">
                            Uncheck any record you want to exclude before combining.
                            {!canCombineGroup && (
                              <span className="ml-1.5 font-medium text-amber-700 dark:text-amber-300">
                                Select at least 2 records to combine.
                              </span>
                            )}
                          </p>
                          <button
                            type="button"
                            className="text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                            onClick={() =>
                              setShowInternalIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(group.key)) next.delete(group.key);
                                else next.add(group.key);
                                return next;
                              })
                            }
                          >
                            {showIds ? "Hide SKUs" : "Show SKUs"}
                          </button>
                        </div>

                        <div className="space-y-1.5">
                          {group.records.map((record, index) => {
                            const checked = selectedIds.has(record.id);
                            const listings = record.marketplace_listings ?? [];
                            return (
                              <label
                                key={record.id}
                                className={cn(
                                  "flex cursor-pointer flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2 text-xs transition-colors",
                                  checked
                                    ? "border-primary/30 bg-background"
                                    : "bg-muted/30 opacity-65"
                                )}
                              >
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleRecord(group.key, record.id)}
                                    className="h-3.5 w-3.5 accent-primary"
                                    aria-label={`Include record ${index + 1} of ${group.cardName}`}
                                  />
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-medium">
                                        Record #{index + 1}
                                      </span>
                                      {index === 0 && (
                                        <span className="rounded-full border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                          Primary
                                        </span>
                                      )}
                                      {showIds && (
                                        <span className="font-mono text-[11px] text-muted-foreground">
                                          {record.sku}
                                        </span>
                                      )}
                                    </div>
                                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                                      <span className="inline-flex items-center gap-1">
                                        <MapPin className="h-3 w-3" />
                                        {locationLinesText(record)}
                                      </span>
                                      {listings.length > 0 && (
                                        <span className="inline-flex items-center gap-1">
                                          <Store className="h-3 w-3" />
                                          {listings
                                            .map((l) =>
                                              (l.provider || "Marketplace").toUpperCase()
                                            )
                                            .join(", ")}
                                        </span>
                                      )}
                                      <span>
                                        Cost{" "}
                                        {formatMoney(
                                          record.acquisition_cost,
                                          record.currency
                                        )}
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                <div className="text-right tabular-nums">
                                  <p className="font-semibold">Qty {record.quantity}</p>
                                  {record.reserved_quantity > 0 && (
                                    <p className="text-[11px] text-muted-foreground">
                                      {record.reserved_quantity} reserved
                                    </p>
                                  )}
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
            <TablePagination
              page={safePage}
              pageCount={pageCount}
              pageSize={tablePrefs.pageSize}
              total={visibleGroups.length}
              onPageChange={setTablePage}
              onPageSizeChange={(size) => {
                tablePrefs.setPageSize(size);
                setTablePage(1);
              }}
              pageSizeOptions={[5, 10, 25, 50]}
            />
          </CardContent>
        </Card>
      )}

      {/* Standalone Combine Group Preview Dialog */}
      {activeCombineIds.length >= 2 && (
        <CombineCardsDialog
          key={activeCombineIds.join(",")}
          open
          itemIds={activeCombineIds}
          locations={locations}
          onClose={() => setActiveCombineIds([])}
          onMerged={async (result) => {
            setActiveCombineIds([]);
            setInfo(
              result.groupsCombined && result.groupsCombined > 1
                ? `Combined ${result.groupsCombined} duplicate groups successfully.`
                : "Cards combined successfully."
            );
            if (result.sync && !result.sync.ok) {
              setError(
                `Cards combined, but marketplace sync needs attention: ${
                  result.sync.error || "Retry from Sync Activity."
                }`
              );
            }
            if (onInventoryChanged) {
              await onInventoryChanged();
            }
            setReloadToken((v) => v + 1);
          }}
        />
      )}

      {/* Bulk Combine Confirmation Dialog */}
      <Dialog
        open={bulkOpen}
        onOpenChange={(next) => !next && !bulkRunning && setBulkOpen(false)}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              Combine {selectedBulkGroups.length} Compatible Group
              {selectedBulkGroups.length === 1 ? "" : "s"}
            </DialogTitle>
            <DialogDescription>
              Each group will be combined in its own separate atomic transaction.
              Different cards are never merged together.
            </DialogDescription>
          </DialogHeader>

          {bulkError && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription className="text-xs">{bulkError}</AlertDescription>
            </Alert>
          )}

          {/* Final Summary List */}
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Groups to combine
            </p>
            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
              {selectedBulkGroups.map((group) => {
                const chosenIds = new Set(
                  selections[group.key] ?? group.records.map((r) => r.id)
                );
                const chosen = group.records.filter((r) => chosenIds.has(r.id));
                const qty = chosen.reduce(
                  (sum, r) => sum + Math.max(0, Number(r.quantity) || 0),
                  0
                );
                return (
                  <div
                    key={group.key}
                    className="flex items-center justify-between gap-3 rounded-md border bg-muted/20 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">{group.cardName}</p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {[
                          group.setName,
                          group.cardNumber ? `#${group.cardNumber}` : null,
                          formatConditionLabel(group.condition || "near_mint"),
                          group.finish,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <p className="font-semibold">Qty {qty}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {chosen.length} records → 1
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Location Options */}
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Location handling
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setBulkStrategy("keep");
                  setBulkError(null);
                }}
                className={cn(
                  "rounded-lg border p-3 text-left text-xs transition-colors",
                  bulkStrategy === "keep"
                    ? "border-primary bg-primary/5"
                    : "hover:bg-muted/40"
                )}
              >
                <span className="flex items-center gap-1.5 font-medium">
                  <MapPin className="h-3.5 w-3.5" />
                  Keep Existing Locations
                </span>
                <span className="mt-1 block text-[11px] text-muted-foreground">
                  Preserve location-level quantities for every combined card.
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setBulkStrategy("single");
                  setBulkError(null);
                }}
                className={cn(
                  "rounded-lg border p-3 text-left text-xs transition-colors",
                  bulkStrategy === "single"
                    ? "border-primary bg-primary/5"
                    : "hover:bg-muted/40"
                )}
              >
                <span className="flex items-center gap-1.5 font-medium">
                  <MapPin className="h-3.5 w-3.5" />
                  Move All to One Location
                </span>
                <span className="mt-1 block text-[11px] text-muted-foreground">
                  Consolidate stock into one location and record transfers.
                </span>
              </button>
            </div>

            {bulkStrategy === "single" && (
              <div className="space-y-1.5 pt-1">
                <Label htmlFor="bulk-destination-location" className="text-xs">
                  Destination location
                </Label>
                <Select
                  items={Object.fromEntries(
                    locations.map((loc) => [loc.id, `${loc.code} — ${loc.path}`])
                  )}
                  value={bulkDestinationId}
                  onValueChange={(value) => setBulkDestinationId(value ?? "")}
                >
                  <SelectTrigger
                    id="bulk-destination-location"
                    className="h-9 w-full text-xs"
                  >
                    <SelectValue placeholder="Choose a destination location..." />
                  </SelectTrigger>
                  <SelectContent>
                    {locations.map((loc) => (
                      <SelectItem key={loc.id} value={loc.id}>
                        {loc.code} — {loc.path}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          {bulkRunning && bulkProgress && (
            <div className="flex items-center gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Combining group {bulkProgress.done} of {bulkProgress.total}...
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setBulkOpen(false)}
              disabled={bulkRunning}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void handleBulkCombine()}
              disabled={bulkRunning || selectedBulkGroups.length === 0}
            >
              {bulkRunning ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <GitMerge className="mr-1.5 h-4 w-4" />
              )}
              Confirm &amp; Combine ({selectedBulkGroups.length})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
