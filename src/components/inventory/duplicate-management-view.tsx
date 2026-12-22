"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  GitMerge,
  Image as ImageIcon,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  Store,
} from "lucide-react";
import type {
  MergeInventoryRecord,
  MergeLocationStrategy,
  PotentialDuplicateGroup,
} from "@/lib/inventory/merge";
import {
  DUPLICATE_MATCH_LABELS,
  getBulkEligibleDuplicateGroups,
  getRecordLocationLines,
  normalizeMergeValue,
  type DuplicateSummary,
} from "@/lib/inventory/merge";
import { formatConditionLabel } from "@/components/scanning/types";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { cn } from "@/lib/utils";

interface LocationOption {
  id: string;
  code: string;
  path: string;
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
  onBack: () => void;
  onReviewCombine: (itemIds: string[]) => void;
  onInventoryChanged: () => void | Promise<void>;
}

const STATUS_FILTER_ITEMS: Record<string, string> = {
  all: "All Match Types",
  exact_match: "Exact Match",
  needs_review: "Needs Review",
  not_compatible: "Not Compatible",
};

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
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: (currency || "USD").toUpperCase(),
      maximumFractionDigits: 2,
    }).format(num);
  } catch {
    return `${(currency || "USD").toUpperCase()} ${num.toFixed(2)}`;
  }
}

function matchBadgeClass(status: PotentialDuplicateGroup["matchStatus"]): string {
  if (status === "exact_match") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }
  if (status === "needs_review") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300";
  }
  return "border-destructive/30 bg-destructive/10 text-destructive";
}

function locationLinesText(record: MergeInventoryRecord): string {
  const lines = getRecordLocationLines(record);
  if (lines.length === 0) return "No stock in a location";
  return lines
    .map((line) => `${line.code} — ${line.quantity}`)
    .join(" · ");
}

function recordValue(record: MergeInventoryRecord, field: string): string | null {
  const value = (record as unknown as Record<string, unknown>)[field];
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text.length > 0 ? text : null;
}

function RecordRow({
  record,
  group,
  checked,
  onToggle,
}: {
  record: MergeInventoryRecord;
  group: PotentialDuplicateGroup;
  checked: boolean;
  onToggle: () => void;
}) {
  const first = group.records[0];
  const conflictFields = new Set(group.conflicts.map((conflict) => conflict.field));
  const listings = record.marketplace_listings ?? [];
  const differs = (field: string) =>
    conflictFields.has(field) &&
    normalizeMergeValue(recordValue(record, field)) !==
      normalizeMergeValue(recordValue(first, field));

  const attributeFields: Array<{ label: string; field: string; value: string | null }> = [
    { label: "Condition", field: "condition", value: formatConditionLabel(record.condition || "near_mint") },
    { label: "Finish", field: "finish", value: recordValue(record, "finish") ?? "Not set" },
    { label: "Printing", field: "printing", value: recordValue(record, "printing") ?? "Not set" },
    { label: "Rarity", field: "rarity", value: recordValue(record, "rarity") ?? "Not set" },
    { label: "Edition", field: "edition", value: recordValue(record, "edition") ?? "Not set" },
    { label: "Language", field: "language", value: (record.language || "Not set").toUpperCase() },
    {
      label: "Grading",
      field: "grading_status",
      value:
        [record.grading_company, record.grade_value, record.grading_status]
          .filter((part) => part && String(part).trim().length > 0)
          .join(" ") || "Ungraded",
    },
  ];

  return (
    <div
      className={cn(
        "rounded-lg border p-3 text-xs transition-colors",
        checked ? "border-primary/40 bg-primary/5" : "bg-background"
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={checked}
            onChange={onToggle}
            aria-label={`Include ${record.sku} in combine`}
          />
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] font-medium">{record.sku}</span>
              {record.id === first.id && (
                <span className="rounded-full border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  First record (becomes canonical by default)
                </span>
              )}
            </span>
            <span className="mt-1 block text-sm font-semibold">
              Qty {record.quantity}
              {record.reserved_quantity > 0
                ? ` · ${record.reserved_quantity} reserved`
                : ""}
              {record.sold_quantity && record.sold_quantity > 0
                ? ` · ${record.sold_quantity} sold`
                : ""}
            </span>
          </span>
        </label>
        <div className="text-right">
          <p className="text-[11px] text-muted-foreground">Acquisition</p>
          <p className="font-medium tabular-nums">
            Cost {formatMoney(record.acquisition_cost, record.currency)}
          </p>
          <p className="text-[11px] text-muted-foreground">
            Market {formatMoney(record.estimated_market_value, record.currency)} ·
            List {formatMoney(record.listing_price, record.currency)}
          </p>
        </div>
      </div>

      <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-4">
        {attributeFields.map((entry) => (
          <div key={entry.field}>
            <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">
              {entry.label}
            </dt>
            <dd
              className={cn(
                "truncate",
                differs(entry.field) &&
                  "rounded bg-amber-500/15 px-1 font-semibold text-amber-800 dark:text-amber-300"
              )}
              title={differs(entry.field) ? "Differs from the first record" : undefined}
            >
              {entry.value}
            </dd>
          </div>
        ))}
      </dl>

      <div className="mt-2.5 flex flex-wrap items-start gap-x-4 gap-y-1.5 border-t pt-2 text-[11px] text-muted-foreground">
        <span className="flex items-start gap-1">
          <MapPin className="mt-0.5 h-3 w-3 shrink-0" />
          <span>
            <span className="font-medium text-foreground">Locations:</span>{" "}
            {locationLinesText(record)}
          </span>
        </span>
        <span className="flex items-start gap-1">
          <Store className="mt-0.5 h-3 w-3 shrink-0" />
          <span>
            <span className="font-medium text-foreground">Marketplace:</span>{" "}
            {listings.length === 0
              ? "Not listed"
              : listings
                  .map(
                    (listing) =>
                      `${(listing.provider || "marketplace").toUpperCase()} · ${
                        listing.account_identifier || listing.shop_domain || "account"
                      } · Qty ${listing.quantity ?? 0} · ${
                        (listing.status || "unknown").replace(/_/g, " ")
                      }`
                  )
                  .join(" | ")}
          </span>
        </span>
      </div>
    </div>
  );
}

export function DuplicateManagementView({
  locations,
  refreshToken = 0,
  onBack,
  onReviewCombine,
  onInventoryChanged,
}: DuplicateManagementViewProps) {
  const [groups, setGroups] = useState<PotentialDuplicateGroup[]>([]);
  const [summary, setSummary] = useState<DuplicateSummary | null>(null);
  const [selections, setSelections] = useState<Record<string, string[]>>({});
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
  const [bulkSelectedKeys, setBulkSelectedKeys] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkStrategy, setBulkStrategy] = useState<MergeLocationStrategy>("keep");
  const [bulkDestinationId, setBulkDestinationId] = useState("");
  const [bulkRunning, setBulkRunning] = useState(false);
  const [bulkResult, setBulkResult] = useState<BulkCombineResult | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/inventory/duplicates", { cache: "no-store" })
      .then(async (res) => ({ ok: res.ok, json: await res.json().catch(() => ({})) }))
      .then(({ ok, json }) => {
        if (cancelled) return;
        if (!ok) {
          setError(json.error || "Could not search for duplicate records.");
          setLoading(false);
          return;
        }
        const loaded: PotentialDuplicateGroup[] = Array.isArray(json.groups)
          ? json.groups
          : [];
        setGroups(loaded);
        setSummary(json.summary ?? null);
        const nextSelections: Record<string, string[]> = {};
        for (const group of loaded) {
          nextSelections[group.key] = Array.isArray(group.suggestedIds)
            ? group.suggestedIds
            : [];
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
        setError("Network error while searching for duplicate records.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshToken, reloadToken]);

  const exactMatchGroups = useMemo(
    () => getBulkEligibleDuplicateGroups(groups),
    [groups]
  );

  const visibleGroups = useMemo(() => {
    const query = search.trim().toLowerCase();
    return groups.filter((group) => {
      if (statusFilter !== "all" && group.matchStatus !== statusFilter) return false;
      if (!query) return true;
      const haystack = [
        group.label,
        ...group.records.flatMap((record) => [
          record.card_name,
          record.set_name ?? "",
          record.card_number ?? "",
          record.sku,
        ]),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [groups, search, statusFilter]);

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
    setBulkSelectedKeys((prev) => {
      if (prev.size === exactMatchGroups.length && exactMatchGroups.length > 0) {
        return new Set();
      }
      return new Set(exactMatchGroups.map((group) => group.key));
    });
  }

  async function handleBulkCombine() {
    if (bulkRunning) return;
    const selectedGroups = exactMatchGroups.filter((group) =>
      bulkSelectedKeys.has(group.key)
    );
    if (selectedGroups.length === 0) return;
    if (bulkStrategy === "single" && !bulkDestinationId) {
      setBulkError("Choose a destination location for all combined stock.");
      return;
    }
    setBulkRunning(true);
    setBulkError(null);
    const failed: BulkFailure[] = [];
    const syncIssues: BulkFailure[] = [];
    let succeeded = 0;
    for (const group of selectedGroups) {
      const cardName = group.label || "Duplicate group";
      try {
        const itemIds = group.suggestedIds;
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
            card: cardName,
            error:
              previewJson.error ||
              preview?.conflicts?.[0]?.label ||
              "Preview is no longer valid. Refresh and review the group again.",
          });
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
            card: cardName,
            error: mergeJson.error || "Could not combine this group.",
          });
          continue;
        }
        succeeded += 1;
        if (mergeJson.sync && !mergeJson.sync.ok) {
          syncIssues.push({
            card: cardName,
            error:
              mergeJson.sync.error ||
              "Marketplace synchronization needs attention. Retry from marketplace Sync Activity.",
          });
        }
      } catch {
        failed.push({
          card: cardName,
          error: "Network error while combining this group.",
        });
      }
    }
    setBulkResult({
      total: selectedGroups.length,
      succeeded,
      failed,
      syncIssues,
    });
    setBulkSelectedKeys(new Set());
    setBulkOpen(false);
    setBulkRunning(false);
    await onInventoryChanged();
    setReloadToken((value) => value + 1);
  }

  const bulkSelectedCount = exactMatchGroups.filter((group) =>
    bulkSelectedKeys.has(group.key)
  ).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" variant="ghost" className="h-8 -ml-2" onClick={onBack}>
              <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
              Back to Inventory
            </Button>
          </div>
          <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <Copy className="h-4 w-4" />
            Find Duplicate Cards
          </h2>
          <p className="max-w-3xl text-xs text-muted-foreground">
            Potential duplicates are grouped by game, set, collector number, and
            variant attributes. Nothing is merged automatically. Review each group,
            exclude records you want to keep separate, and choose how locations
            should be handled before combining.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8"
          onClick={() => setReloadToken((value) => value + 1)}
          disabled={loading}
        >
          <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", loading && "animate-spin")} />
          Refresh
        </Button>
      </div>

      {bulkResult && (
        <Alert variant={bulkResult.failed.length > 0 ? "destructive" : undefined}>
          {bulkResult.failed.length > 0 ? (
            <AlertTriangle className="h-4 w-4" />
          ) : (
            <CheckCircle2 className="h-4 w-4" />
          )}
          <AlertTitle className="text-sm">
            Combined {bulkResult.succeeded} of {bulkResult.total} duplicate group(s).
          </AlertTitle>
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
        </Alert>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle className="text-sm">Could not find duplicates</AlertTitle>
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}

      {!loading && summary && (
        <section aria-label="Duplicate summary" className="grid grid-cols-2 gap-2.5 xl:grid-cols-4">
          <MetricCard
            compact
            label="Duplicate Groups"
            value={summary.duplicateGroups.toLocaleString()}
            subtext={`${summary.exactMatchGroups} exact match · ${summary.notCompatibleGroups} not compatible`}
            icon={<Copy className="h-3.5 w-3.5" />}
            tone={summary.duplicateGroups > 0 ? "accent" : "default"}
          />
          <MetricCard
            compact
            label="Records Involved"
            value={summary.recordsInvolved.toLocaleString()}
            subtext="Active inventory records in duplicate groups"
            icon={<GitMerge className="h-3.5 w-3.5" />}
          />
          <MetricCard
            compact
            label="Combined Quantity"
            value={summary.combinedQuantity.toLocaleString()}
            subtext="Units in merge-ready records"
            icon={<MapPin className="h-3.5 w-3.5" />}
          />
          <MetricCard
            compact
            label="Needs Review"
            value={summary.needsReview.toLocaleString()}
            subtext={
              summary.needsReview > 0
                ? "Review conflicts or missing attributes"
                : "No groups need manual review"
            }
            icon={<AlertTriangle className="h-3.5 w-3.5" />}
            tone={summary.needsReview > 0 ? "warning" : "default"}
          />
        </section>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-lg border border-dashed py-12 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Searching inventory for potential duplicates...
        </div>
      ) : groups.length === 0 && !error ? (
        <Card className="shadow-xs">
          <CardContent className="p-8 text-center">
            <CheckCircle2 className="mx-auto h-6 w-6 text-emerald-600" />
            <p className="mt-2 text-sm font-semibold">No potential duplicates found</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Every active inventory record has a different game, card, set, or
              collector number combination.
            </p>
            <Button type="button" size="sm" variant="outline" className="mt-4" onClick={onBack}>
              Back to Inventory
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card className="shadow-xs">
          <CardHeader className="space-y-3 pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[220px] flex-1">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  className="h-8 pl-8 text-xs"
                  placeholder="Search duplicate groups by card, set, number, or SKU..."
                  aria-label="Search duplicate groups"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </div>
              <div className="w-48">
                <Select
                  items={STATUS_FILTER_ITEMS}
                  value={statusFilter}
                  onValueChange={(value) => {
                    if (value) setStatusFilter(value);
                  }}
                >
                  <SelectTrigger className="h-8 w-full text-xs" aria-label="Filter duplicate match type">
                    <SelectValue />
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
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2">
              <label className="flex items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={
                    exactMatchGroups.length > 0 &&
                    bulkSelectedCount === exactMatchGroups.length
                  }
                  disabled={exactMatchGroups.length === 0}
                  onChange={toggleAllBulkGroups}
                  aria-label="Select all exact match groups"
                />
                Select all exact match groups ({exactMatchGroups.length})
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">
                  {bulkSelectedCount} group(s) selected
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8"
                  disabled={bulkSelectedCount === 0}
                  onClick={() => {
                    setBulkError(null);
                    setBulkStrategy("keep");
                    setBulkDestinationId("");
                    setBulkOpen(true);
                  }}
                >
                  <GitMerge className="mr-1.5 h-3.5 w-3.5" />
                  Combine Selected Groups
                </Button>
              </div>
            </div>
          </CardHeader>

          <CardContent className="space-y-3 pt-0">
            {visibleGroups.length === 0 ? (
              <div className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
                No duplicate groups match this search or filter.
              </div>
            ) : (
              visibleGroups.map((group) => {
                const first = group.records[0];
                const expanded = expandedKeys.has(group.key);
                const selected = new Set(selections[group.key] ?? []);
                const selectedCount = selected.size;
                const isExact = group.matchStatus === "exact_match";
                return (
                  <div key={group.key} className="overflow-hidden rounded-lg border">
                    <div className="flex flex-wrap items-start gap-3 p-3.5">
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={bulkSelectedKeys.has(group.key)}
                          disabled={!isExact}
                          onChange={() => toggleBulkGroup(group.key)}
                          aria-label={`Select ${group.label} for bulk combine`}
                          title={
                            isExact
                              ? "Include this exact match group in bulk combine"
                              : "Only exact match groups can be bulk combined"
                          }
                        />
                        <div className="flex h-16 w-11 shrink-0 items-center justify-center overflow-hidden rounded border bg-muted">
                          {group.imageUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={group.imageUrl}
                              alt={first?.card_name || "Card thumbnail"}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <ImageIcon className="h-4 w-4 text-muted-foreground" />
                          )}
                        </div>
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold">{first?.card_name}</p>
                          <Badge variant="outline" className={matchBadgeClass(group.matchStatus)}>
                            {DUPLICATE_MATCH_LABELS[group.matchStatus]}
                          </Badge>
                          {group.missingFields.length > 0 && (
                            <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300">
                              Missing: {group.missingFields.join(", ")}
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {[
                            first?.game_slug?.toUpperCase(),
                            first?.set_name,
                            first?.card_number ? `#${first.card_number}` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                          <span>
                            <span className="font-semibold tabular-nums">{group.records.length}</span>{" "}
                            record{group.records.length === 1 ? "" : "s"}
                          </span>
                          <span>
                            <span className="font-semibold tabular-nums">{group.combinedQuantity}</span>{" "}
                            combined qty
                          </span>
                          <span className="text-muted-foreground">
                            {group.locationCount} location{group.locationCount === 1 ? "" : "s"}
                          </span>
                          <span className="text-muted-foreground">
                            {group.verifiedIdentifier
                              ? "Verified card identifier"
                              : "Identifier needs review"}
                          </span>
                        </div>
                        {group.conflicts.length > 0 && (
                          <p className="text-[11px] text-amber-800 dark:text-amber-300">
                            Differences:{" "}
                            {group.conflicts
                              .map((conflict) => conflict.label)
                              .join(", ")}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-8"
                          onClick={() => toggleExpanded(group.key)}
                          aria-expanded={expanded}
                        >
                          {expanded ? (
                            <ChevronDown className="mr-1 h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="mr-1 h-3.5 w-3.5" />
                          )}
                          {expanded ? "Hide details" : "Review"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8"
                          disabled={selectedCount < 2}
                          onClick={() => {
                            const selectedIds = group.records
                              .filter((record) => selected.has(record.id))
                              .map((record) => record.id);
                            onReviewCombine(selectedIds);
                          }}
                        >
                          <GitMerge className="mr-1.5 h-3.5 w-3.5" />
                          Review &amp; Combine
                        </Button>
                      </div>
                    </div>

                    {expanded && (
                      <div className="space-y-3 border-t bg-muted/20 p-3.5">
                        {group.conflicts.length > 0 && (
                          <Alert variant="destructive">
                            <AlertTriangle className="h-4 w-4" />
                            <AlertTitle className="text-xs">
                              These records are not identical
                            </AlertTitle>
                            <AlertDescription className="space-y-1 text-[11px]">
                              {group.conflicts.map((conflict) => (
                                <p key={conflict.field}>
                                  <span className="font-medium">{conflict.label}:</span>{" "}
                                  {conflict.values
                                    .map(
                                      (entry) =>
                                        `${entry.sku} = ${entry.value ?? "Not set"}`
                                    )
                                    .join(" · ")}
                                </p>
                              ))}
                              <p>
                                Uncheck records you want to keep separate. Only
                                identical records can be combined.
                              </p>
                            </AlertDescription>
                          </Alert>
                        )}
                        {group.missingFields.length > 0 && group.conflicts.length === 0 && (
                          <p className="rounded border border-amber-500/25 bg-amber-500/5 p-2 text-[11px] text-amber-800 dark:text-amber-300">
                            Missing attributes: {group.missingFields.join(", ")}.
                            Confirm these records are the same card before combining.
                          </p>
                        )}
                        <p className="text-[11px] text-muted-foreground">
                          {selectedCount} of {group.records.length} record(s) selected
                          for combining. Use the checkboxes to exclude records.
                        </p>
                        <div className="space-y-2">
                          {group.records.map((record) => (
                            <RecordRow
                              key={record.id}
                              record={record}
                              group={group}
                              checked={selected.has(record.id)}
                              onToggle={() => toggleRecord(group.key, record.id)}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      )}

      <Dialog
        open={bulkOpen}
        onOpenChange={(next) => !next && !bulkRunning && setBulkOpen(false)}
      >
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <GitMerge className="h-4 w-4" />
              Combine Selected Groups
            </DialogTitle>
            <DialogDescription>
              Review the selected exact match groups. Each group is combined
              separately in its own transaction. Groups that need review are never
              included in bulk combine.
            </DialogDescription>
          </DialogHeader>

          {bulkError && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription className="text-xs">{bulkError}</AlertDescription>
            </Alert>
          )}

          <div className="space-y-2">
            {exactMatchGroups
              .filter((group) => bulkSelectedKeys.has(group.key))
              .map((group) => (
                <div
                  key={group.key}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-xs"
                >
                  <div>
                    <p className="font-medium">{group.records[0]?.card_name}</p>
                    <p className="text-muted-foreground">
                      {[
                        group.records[0]?.set_name,
                        group.records[0]?.card_number
                          ? `#${group.records[0].card_number}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold tabular-nums">
                      {group.records.length} records → Qty {group.combinedQuantity}
                    </p>
                    <p className="text-muted-foreground">
                      {group.locationCount} location
                      {group.locationCount === 1 ? "" : "s"}
                    </p>
                  </div>
                </div>
              ))}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Location strategy
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setBulkStrategy("keep")}
                className={cn(
                  "rounded-lg border p-3 text-left text-xs transition-colors",
                  bulkStrategy === "keep"
                    ? "border-primary bg-primary/5"
                    : "hover:bg-muted/40"
                )}
                aria-pressed={bulkStrategy === "keep"}
              >
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  <MapPin className="h-3.5 w-3.5" />
                  Keep existing locations
                </span>
                <span className="mt-1 block text-muted-foreground">
                  Preserve every location quantity for each group.
                </span>
              </button>
              <button
                type="button"
                onClick={() => setBulkStrategy("single")}
                className={cn(
                  "rounded-lg border p-3 text-left text-xs transition-colors",
                  bulkStrategy === "single"
                    ? "border-primary bg-primary/5"
                    : "hover:bg-muted/40"
                )}
                aria-pressed={bulkStrategy === "single"}
              >
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  <MapPin className="h-3.5 w-3.5" />
                  Move all to one location
                </span>
                <span className="mt-1 block text-muted-foreground">
                  Consolidate each group into one existing location and record
                  the transfer.
                </span>
              </button>
            </div>
            {bulkStrategy === "single" && (
              <div className="space-y-1.5">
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
                  <SelectTrigger id="bulk-destination-location" className="h-9 w-full text-xs">
                    <SelectValue placeholder="Choose an existing location..." />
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

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setBulkOpen(false)}
              disabled={bulkRunning}
            >
              Cancel
            </Button>
            <Button type="button" onClick={() => void handleBulkCombine()} disabled={bulkRunning}>
              {bulkRunning ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <GitMerge className="mr-1.5 h-4 w-4" />
              )}
              Combine Selected Groups ({bulkSelectedCount})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
