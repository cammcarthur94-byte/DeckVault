"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitMerge,
  Image as ImageIcon,
  Info,
  Loader2,
  MapPin,
  Store,
} from "lucide-react";
import type {
  MergeInventoryRecord,
  MergeLocationStrategy,
  MergePreview,
  NearMissGroup,
  SelectionPartitionResult,
} from "@/lib/inventory/merge";
import {
  formatPlainConflictMessages,
  getRecordLocationLines,
  weightedAverage,
} from "@/lib/inventory/merge";
import { formatConditionLabel } from "@/components/scanning/types";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

interface LocationOption {
  id: string;
  code: string;
  path: string;
}

export interface CombineResultPayload {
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
}

interface CombineCardsDialogProps {
  open: boolean;
  itemIds: string[];
  locations: LocationOption[];
  confirmLabel?: string;
  onClose: () => void;
  onMerged: (result: CombineResultPayload) => void;
}

function makeRequestKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `merge-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function locationSummaryText(record: MergeInventoryRecord): string {
  const lines = getRecordLocationLines(record);
  if (lines.length === 0) return "Unassigned";
  return lines.map((line) => `${line.code} (${line.quantity})`).join(" · ");
}

export function CombineCardsDialog({
  open,
  itemIds,
  locations,
  confirmLabel,
  onClose,
  onMerged,
}: CombineCardsDialogProps) {
  const [strategy, setStrategy] = useState<MergeLocationStrategy>("keep");
  const [destinationLocationId, setDestinationLocationId] = useState("");
  const [canonicalItemId, setCanonicalItemId] = useState(itemIds[0] ?? "");
  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());
  const [showSkus, setShowSkus] = useState(false);

  // Mixed-selection group checkboxes + expanded near-miss details
  const [selectedGroupKeys, setSelectedGroupKeys] = useState<Set<string> | null>(null);
  const [expandedNearMissKeys, setExpandedNearMissKeys] = useState<Set<string>>(new Set());
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<Set<string>>(new Set());

  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [partition, setPartition] = useState<SelectionPartitionResult | null>(null);
  const [initialRecords, setInitialRecords] = useState<MergeInventoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitProgress, setSubmitProgress] = useState<{ done: number; total: number } | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const activeItemIds = useMemo(
    () => itemIds.filter((id) => !excludedIds.has(id)),
    [itemIds, excludedIds]
  );
  const activeIdsKey = activeItemIds.join(",");

  // Stable idempotency key per active selection so double-clicks cannot duplicate a merge
  const [requestKeyState, setRequestKeyState] = useState(() => ({
    selectionKey: activeIdsKey,
    key: makeRequestKey(),
  }));
  if (requestKeyState.selectionKey !== activeIdsKey) {
    setRequestKeyState({ selectionKey: activeIdsKey, key: makeRequestKey() });
  }
  const requestKey =
    requestKeyState.selectionKey === activeIdsKey
      ? requestKeyState.key
      : makeRequestKey();

  useEffect(() => {
    if (activeItemIds.length < 2) {
      return;
    }
    let cancelled = false;
    const body = {
      itemIds: activeItemIds,
      strategy,
      destinationLocationId:
        strategy === "single" && destinationLocationId
          ? destinationLocationId
          : null,
      canonicalItemId:
        canonicalItemId && activeItemIds.includes(canonicalItemId)
          ? canonicalItemId
          : activeItemIds[0] || null,
    };

    fetch("/api/inventory/merge/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
      .then(async (res) => ({ ok: res.ok, json: await res.json().catch(() => ({})) }))
      .then(({ ok, json }) => {
        if (cancelled) return;
        if (!ok) {
          setPreview(null);
          setPartition(null);
          setError(json.error || "Could not load combine preview.");
        } else {
          const nextPreview: MergePreview | null = json.preview ?? null;
          const nextPartition: SelectionPartitionResult | null = json.partition ?? null;
          setPreview(nextPreview);
          setPartition(nextPartition);
          setError(null);
          if (nextPreview?.records?.length) {
            setInitialRecords((prev) =>
              prev.length === 0 ? nextPreview.records : prev
            );
            setCanonicalItemId((current) =>
              current &&
              nextPreview.records.some((r: { id: string }) => r.id === current)
                ? current
                : nextPreview.records[0].id
            );
          }
          if (nextPartition?.compatibleGroups) {
            setSelectedGroupKeys((current) => {
              if (current !== null) return current;
              return new Set(nextPartition.compatibleGroups.map((g) => g.key));
            });
          }
        }
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError("Network error while loading combine preview.");
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // activeIdsKey tracks the active (non-excluded) record set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIdsKey, strategy, destinationLocationId, canonicalItemId, reloadToken]);

  const isMixedMode = Boolean(partition && partition.isMixedSelection);
  const compatibleGroups = useMemo(
    () => partition?.compatibleGroups ?? [],
    [partition]
  );
  const nearMissGroups = useMemo(
    () => partition?.nearMissGroups ?? [],
    [partition]
  );
  const unmatchedRecords = useMemo(
    () => partition?.unmatchedRecords ?? [],
    [partition]
  );

  const selectedCompatibleGroups = useMemo(() => {
    if (!isMixedMode) return [];
    const keySet =
      selectedGroupKeys ?? new Set(compatibleGroups.map((g) => g.key));
    return compatibleGroups.filter((g) => keySet.has(g.key));
  }, [isMixedMode, compatibleGroups, selectedGroupKeys]);

  function changeStrategy(next: MergeLocationStrategy) {
    if (next === strategy) return;
    if (!isMixedMode) setLoading(true);
    setError(null);
    setStrategy(next);
  }

  function toggleExcludeRecord(recordId: string) {
    setError(null);
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(recordId)) next.delete(recordId);
      else next.add(recordId);
      const remaining = itemIds.filter((id) => !next.has(id));
      if (remaining.length >= 2) {
        setLoading(true);
      }
      return next;
    });
  }

  function toggleMixedGroup(groupKey: string) {
    setSelectedGroupKeys((prev) => {
      const base = prev ?? new Set(compatibleGroups.map((g) => g.key));
      const next = new Set(base);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  }

  async function handleConfirmSingleGroup() {
    if (!preview || !preview.canCombine || submitting || activeItemIds.length < 2) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const expected = Object.fromEntries(
        preview.records.map((record) => [
          record.id,
          {
            quantity: record.quantity,
            reserved_quantity: record.reserved_quantity,
          },
        ])
      );
      const res = await fetch("/api/inventory/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestKey,
          itemIds: activeItemIds,
          canonicalItemId: preview.canonicalItemId,
          strategy,
          destinationLocationId:
            strategy === "single" ? destinationLocationId || null : null,
          expected,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Could not combine cards.");
        if (res.status === 409) setReloadToken((value) => value + 1);
        return;
      }
      onMerged({
        canonicalInventoryItemId: String(json.canonicalInventoryItemId || ""),
        combinedQuantity: Number(json.finalQuantity ?? json.combinedQuantity ?? 0),
        groupsCombined: 1,
        duplicateRequest: Boolean(json.duplicateRequest),
        sync: json.sync,
      });
    } catch {
      setError("Network error while combining cards. Refresh inventory before retrying.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmMixedGroups() {
    if (selectedCompatibleGroups.length === 0 || submitting) return;
    if (strategy === "single" && !destinationLocationId) {
      setError("Choose a destination location to move all stock into.");
      return;
    }

    setSubmitting(true);
    setError(null);
    setSubmitProgress({ done: 0, total: selectedCompatibleGroups.length });

    let succeeded = 0;
    let totalCombinedQty = 0;
    let lastCanonicalId = "";
    let lastSync: CombineResultPayload["sync"];
    const failures: string[] = [];

    for (let i = 0; i < selectedCompatibleGroups.length; i += 1) {
      const group = selectedCompatibleGroups[i];
      const groupIds = group.records.map((r) => r.id);
      try {
        const expected = Object.fromEntries(
          group.records.map((record) => [
            record.id,
            {
              quantity: record.quantity,
              reserved_quantity: record.reserved_quantity,
            },
          ])
        );
        const res = await fetch("/api/inventory/merge", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requestKey: makeRequestKey(),
            itemIds: groupIds,
            canonicalItemId: group.canonicalItemId,
            strategy,
            destinationLocationId:
              strategy === "single" ? destinationLocationId || null : null,
            expected,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          failures.push(`${group.cardName}: ${json.error || "Merge failed."}`);
        } else {
          succeeded += 1;
          totalCombinedQty += Number(json.finalQuantity ?? group.combinedQuantity);
          lastCanonicalId = String(json.canonicalInventoryItemId || lastCanonicalId);
          if (json.sync) lastSync = json.sync;
        }
      } catch {
        failures.push(`${group.cardName}: Network error.`);
      }
      setSubmitProgress({ done: i + 1, total: selectedCompatibleGroups.length });
    }

    setSubmitting(false);
    setSubmitProgress(null);

    if (failures.length > 0 && succeeded === 0) {
      setError(failures.join(" "));
      return;
    }

    onMerged({
      canonicalInventoryItemId: lastCanonicalId,
      combinedQuantity: totalCombinedQty,
      groupsCombined: succeeded,
      sync: lastSync,
    });
  }

  const singleGroupHeader = useMemo(() => {
    const first = preview?.records[0] ?? initialRecords[0];
    if (!first) return null;
    return {
      cardName: first.card_name,
      imageUrl:
        preview?.records.find((r) => r.image_url)?.image_url ??
        first.image_url ??
        null,
      subtitle: [
        first.set_name,
        first.card_number ? `#${first.card_number}` : null,
        formatConditionLabel(first.condition || "near_mint"),
        first.finish,
        first.rarity,
        first.edition,
        first.language?.toUpperCase(),
      ]
        .filter(Boolean)
        .join(" · "),
    };
  }, [preview, initialRecords]);

  const recordsToDisplay = useMemo(() => {
    if (initialRecords.length > 0) return initialRecords;
    return preview?.records ?? [];
  }, [initialRecords, preview]);

  const canConfirm = isMixedMode
    ? selectedCompatibleGroups.length > 0 &&
      (strategy === "keep" || Boolean(destinationLocationId)) &&
      !submitting &&
      !loading
    : Boolean(
        preview &&
          preview.canCombine &&
          activeItemIds.length >= 2 &&
          !submitting &&
          !loading
      );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !submitting && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GitMerge className="h-4 w-4 text-primary" />
            {isMixedMode ? "Review Compatible Groups" : "Combine Duplicate Cards"}
          </DialogTitle>
          <DialogDescription>
            {isMixedMode
              ? "Your selection contains different cards. Compatible duplicates have been separated automatically — incompatible records will stay unchanged."
              : "Review quantities, locations, and marketplace connections before combining into a single inventory record."}
          </DialogDescription>
        </DialogHeader>

        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle className="text-xs font-semibold">Action needed</AlertTitle>
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        {loading && !preview && !partition ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Analyzing selected cards...
          </div>
        ) : isMixedMode && partition ? (
          /* ===================== MIXED SELECTION VIEW ===================== */
          <div className="space-y-4">
            <div className="rounded-lg border bg-muted/25 px-3.5 py-2.5 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">
                {partition.totalSelected} selected records
              </span>{" "}
              organized into{" "}
              <span className="font-medium text-foreground">
                {compatibleGroups.length} compatible duplicate group
                {compatibleGroups.length === 1 ? "" : "s"}
              </span>
              {nearMissGroups.length > 0 && (
                <>
                  ,{" "}
                  <span className="font-medium text-amber-700 dark:text-amber-300">
                    {nearMissGroups.length} incompatible group
                    {nearMissGroups.length === 1 ? "" : "s"}
                  </span>
                </>
              )}
              {unmatchedRecords.length > 0 && (
                <>
                  , and{" "}
                  <span className="font-medium text-foreground">
                    {unmatchedRecords.length} record
                    {unmatchedRecords.length === 1 ? "" : "s"} without duplicates
                  </span>
                </>
              )}
              .
            </div>

            {/* 1. Compatible Duplicate Groups */}
            {compatibleGroups.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Compatible groups ready to combine ({compatibleGroups.length})
                </h3>
                <div className="space-y-2">
                  {compatibleGroups.map((group) => {
                    const checked = selectedCompatibleGroups.some(
                      (g) => g.key === group.key
                    );
                    const expanded = expandedGroupKeys.has(group.key);
                    return (
                      <div
                        key={group.key}
                        className={cn(
                          "overflow-hidden rounded-lg border transition-colors",
                          checked ? "border-primary/40 bg-primary/[0.02]" : "opacity-70"
                        )}
                      >
                        <div className="flex items-center gap-3 p-3">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleMixedGroup(group.key)}
                            className="h-4 w-4 shrink-0 cursor-pointer accent-primary"
                            aria-label={`Combine ${group.cardName}`}
                          />
                          <CardThumb url={group.imageUrl} alt={group.cardName} />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="truncate text-sm font-semibold">
                                {group.cardName}
                              </p>
                              <Badge
                                variant="outline"
                                className="border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300"
                              >
                                {group.matchLabel}
                              </Badge>
                            </div>
                            <p className="truncate text-xs text-muted-foreground">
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
                          <div className="shrink-0 text-right text-xs tabular-nums">
                            <p className="font-semibold">Qty {group.combinedQuantity}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {group.recordCount} records · {group.locationCount} loc
                            </p>
                          </div>
                          <button
                            type="button"
                            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                            onClick={() =>
                              setExpandedGroupKeys((prev) => {
                                const next = new Set(prev);
                                if (next.has(group.key)) next.delete(group.key);
                                else next.add(group.key);
                                return next;
                              })
                            }
                            aria-label={`Toggle details for ${group.cardName}`}
                          >
                            {expanded ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </button>
                        </div>

                        {expanded && (
                          <div className="space-y-1 border-t bg-muted/20 px-3 py-2 text-xs">
                            {group.records.map((rec, idx) => (
                              <div
                                key={rec.id}
                                className="flex items-center justify-between gap-2 text-[11px]"
                              >
                                <span className="text-muted-foreground">
                                  Record #{idx + 1} · {locationSummaryText(rec)}
                                </span>
                                <span className="font-medium tabular-nums">
                                  Qty {rec.quantity}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* 2. Incompatible / Near-Miss Cards (Plain-English Explanations) */}
            {nearMissGroups.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Cannot be combined — will stay separate ({nearMissGroups.length})
                </h3>
                <div className="space-y-2">
                  {nearMissGroups.map((group) => (
                    <NearMissCard
                      key={group.key}
                      group={group}
                      expanded={expandedNearMissKeys.has(group.key)}
                      onToggle={() =>
                        setExpandedNearMissKeys((prev) => {
                          const next = new Set(prev);
                          if (next.has(group.key)) next.delete(group.key);
                          else next.add(group.key);
                          return next;
                        })
                      }
                    />
                  ))}
                </div>
              </section>
            )}

            {/* 3. Unmatched Single Records */}
            {unmatchedRecords.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  No matching duplicates — will remain unchanged ({unmatchedRecords.length})
                </h3>
                <div className="max-h-36 space-y-1 overflow-y-auto rounded-lg border bg-muted/15 p-2">
                  {unmatchedRecords.map((rec) => (
                    <div
                      key={rec.id}
                      className="flex items-center justify-between gap-2 rounded px-2 py-1 text-xs"
                    >
                      <span className="truncate">
                        <span className="font-medium">{rec.card_name}</span>
                        <span className="ml-1.5 text-muted-foreground">
                          {[
                            rec.set_name,
                            rec.card_number ? `#${rec.card_number}` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                        Qty {rec.quantity}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Location Options (when at least 1 compatible group exists) */}
            {compatibleGroups.length > 0 && (
              <LocationOptionsSection
                strategy={strategy}
                destinationLocationId={destinationLocationId}
                locations={locations}
                onChangeStrategy={changeStrategy}
                onChangeDestination={setDestinationLocationId}
              />
            )}

            {compatibleGroups.length === 0 && (
              <Alert>
                <Info className="h-4 w-4" />
                <AlertTitle className="text-xs font-semibold">
                  No compatible duplicates in this selection
                </AlertTitle>
                <AlertDescription className="text-xs">
                  None of the selected cards share identical printing, finish,
                  condition, and grading attributes. Use{" "}
                  <span className="font-medium">Find Duplicates</span> to
                  automatically locate compatible groups across your inventory.
                </AlertDescription>
              </Alert>
            )}

            {submitting && submitProgress && (
              <div className="flex items-center gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Combining group {submitProgress.done} of {submitProgress.total}...
              </div>
            )}
          </div>
        ) : preview ? (
          /* ================= SINGLE COMPATIBLE GROUP PREVIEW ================= */
          <div className="space-y-4">
            {/* Card Header with Thumbnail */}
            {singleGroupHeader && (
              <div className="flex items-center gap-3.5 rounded-lg border bg-muted/20 p-3.5">
                <CardThumb
                  url={singleGroupHeader.imageUrl}
                  alt={singleGroupHeader.cardName}
                  large
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="truncate text-base font-semibold">
                    {singleGroupHeader.cardName}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {singleGroupHeader.subtitle}
                  </p>
                </div>
              </div>
            )}

            {/* Compact KPI Strip */}
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-lg border bg-muted/15 p-2.5">
                <dt className="text-[11px] text-muted-foreground">Records</dt>
                <dd className="mt-0.5 text-lg font-semibold tabular-nums">
                  {activeItemIds.length}
                </dd>
              </div>
              <div className="rounded-lg border bg-muted/15 p-2.5">
                <dt className="text-[11px] text-muted-foreground">Combined Qty</dt>
                <dd className="mt-0.5 text-lg font-semibold tabular-nums">
                  {activeItemIds.length >= 2 ? preview.combinedQuantity : "—"}
                </dd>
              </div>
              <div className="rounded-lg border bg-muted/15 p-2.5">
                <dt className="text-[11px] text-muted-foreground">Reserved</dt>
                <dd className="mt-0.5 text-lg font-semibold tabular-nums">
                  {activeItemIds.length >= 2 ? preview.combinedReserved : "—"}
                </dd>
              </div>
              <div className="rounded-lg border bg-muted/15 p-2.5">
                <dt className="text-[11px] text-muted-foreground">Available</dt>
                <dd className="mt-0.5 text-lg font-semibold tabular-nums">
                  {activeItemIds.length >= 2 ? preview.combinedAvailable : "—"}
                </dd>
              </div>
            </dl>

            {/* Preserved Acquisition Cost Lots Summary */}
            {activeItemIds.length >= 2 &&
              preview.records.some(
                (r) =>
                  r.acquisition_cost !== null &&
                  r.acquisition_cost !== undefined &&
                  r.acquisition_cost !== ""
              ) && (() => {
                const currency = (preview.records[0]?.currency || "USD").toUpperCase();
                const avgCost = weightedAverage(preview.records, "acquisition_cost");
                const fmt = (v: number) =>
                  new Intl.NumberFormat("en-US", {
                    style: "currency",
                    currency,
                    maximumFractionDigits: 2,
                  }).format(v);
                const lots = preview.records
                  .filter(
                    (r) =>
                      r.acquisition_cost !== null &&
                      r.acquisition_cost !== undefined &&
                      r.acquisition_cost !== "" &&
                      Number(r.quantity) > 0
                  )
                  .map((r) => `${r.quantity} × ${fmt(Number(r.acquisition_cost))}`);
                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-emerald-500/[0.04] border-emerald-500/25 px-3 py-2 text-xs">
                    <div>
                      <p className="font-medium text-foreground">
                        Acquisition cost lots preserved
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {lots.join(" + ")}
                      </p>
                    </div>
                    {avgCost !== null && (
                      <div className="text-right tabular-nums">
                        <p className="text-[11px] text-muted-foreground">
                          Weighted Avg Cost
                        </p>
                        <p className="font-semibold text-emerald-700 dark:text-emerald-300">
                          {fmt(avgCost)} / card
                        </p>
                      </div>
                    )}
                  </div>
                );
              })()}

            {/* Plain-English Conflict Warning if any */}
            {preview.conflicts.length > 0 && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle className="text-xs font-semibold">
                  These records cannot be combined
                </AlertTitle>
                <AlertDescription className="space-y-1 text-xs">
                  {formatPlainConflictMessages(preview.conflicts).map((msg) => (
                    <p key={msg}>{msg}</p>
                  ))}
                </AlertDescription>
              </Alert>
            )}

            {preview.blockers.length > 0 && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription className="text-xs">
                  {preview.blockers.join(" ")}
                </AlertDescription>
              </Alert>
            )}

            {/* Original Records with Exclude Checkboxes */}
            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Original records
                </h3>
                <button
                  type="button"
                  className="text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  onClick={() => setShowSkus((v) => !v)}
                >
                  {showSkus ? "Hide SKUs" : "Show SKUs"}
                </button>
              </div>

              {activeItemIds.length < 2 && (
                <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                  Keep at least 2 records checked to combine.
                </p>
              )}

              <div className="space-y-1.5">
                {recordsToDisplay.map((record, index) => {
                  const included = !excludedIds.has(record.id);
                  const isPrimary =
                    included && record.id === preview.canonicalItemId;
                  return (
                    <div
                      key={record.id}
                      className={cn(
                        "flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-xs transition-colors",
                        included
                          ? isPrimary
                            ? "border-primary/40 bg-primary/[0.03]"
                            : "bg-background"
                          : "bg-muted/30 opacity-60"
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={included}
                          onChange={() => toggleExcludeRecord(record.id)}
                          className="h-4 w-4 shrink-0 cursor-pointer accent-primary"
                          aria-label={`Include record ${index + 1}`}
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">Record #{index + 1}</span>
                            {isPrimary ? (
                              <Badge
                                variant="outline"
                                className="border-primary/30 bg-primary/10 text-[10px] text-primary"
                              >
                                Primary record
                              </Badge>
                            ) : included ? (
                              <button
                                type="button"
                                className="text-[11px] text-muted-foreground hover:text-primary hover:underline"
                                onClick={() => {
                                  setLoading(true);
                                  setCanonicalItemId(record.id);
                                }}
                              >
                                Make primary
                              </button>
                            ) : (
                              <span className="text-[11px] text-muted-foreground">
                                Excluded
                              </span>
                            )}
                            {showSkus && (
                              <span className="font-mono text-[11px] text-muted-foreground">
                                {record.sku}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                            <MapPin className="h-3 w-3 shrink-0" />
                            {locationSummaryText(record)}
                          </p>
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
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Merged records are safely archived (never deleted) with full order,
                acquisition, and audit history preserved.
              </p>
            </section>

            {/* Location Options + Before/After Summary */}
            <LocationOptionsSection
              strategy={strategy}
              destinationLocationId={destinationLocationId}
              locations={locations}
              onChangeStrategy={changeStrategy}
              onChangeDestination={(val) => {
                setLoading(true);
                setDestinationLocationId(val);
              }}
            />

            {activeItemIds.length >= 2 && (
              <div className="grid gap-2 sm:grid-cols-2">
                <LocationSummary
                  title="Existing locations"
                  lines={preview.locationsBefore}
                  emptyText="Unassigned"
                />
                <LocationSummary
                  title="Locations after combining"
                  lines={preview.locationsAfter}
                  emptyText={
                    strategy === "single"
                      ? "Choose a destination location."
                      : "Unassigned"
                  }
                />
              </div>
            )}

            {/* Marketplace Listing Connections */}
            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Store className="h-3.5 w-3.5" />
                Marketplace listing connections
              </h3>
              {preview.marketplaceListings.length === 0 ? (
                <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                  No active marketplace listings are linked to these records.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {preview.marketplaceListings.map((listing) => (
                    <div
                      key={listing.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium">{listing.title}</p>
                        <p className="text-muted-foreground">
                          {[
                            listing.provider?.toUpperCase(),
                            listing.account_identifier || listing.shop_domain,
                            `Qty ${Number(listing.quantity ?? 0)}`,
                            (listing.status || "active").replace(/_/g, " "),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <Badge variant="secondary" className="text-[10px]">
                        Preserved &amp; Synced
                      </Badge>
                    </div>
                  ))}
                  <p className="text-[11px] text-muted-foreground">
                    Existing eBay and Shopify listings stay linked to the combined
                    record and automatically sync with the updated total stock.
                  </p>
                </div>
              )}
            </section>
          </div>
        ) : null}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() =>
              void (isMixedMode
                ? handleConfirmMixedGroups()
                : handleConfirmSingleGroup())
            }
            disabled={!canConfirm}
          >
            {submitting ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="mr-1.5 h-4 w-4" />
            )}
            {isMixedMode
              ? `Combine ${selectedCompatibleGroups.length} Compatible Group${
                  selectedCompatibleGroups.length === 1 ? "" : "s"
                }`
              : (confirmLabel ??
                `Combine ${activeItemIds.length} Card${
                  activeItemIds.length === 1 ? "" : "s"
                }`)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CardThumb({
  url,
  alt,
  large = false,
}: {
  url: string | null;
  alt: string;
  large?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded border bg-muted",
        large ? "h-16 w-12" : "h-12 w-9"
      )}
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={alt} className="h-full w-full object-cover" />
      ) : (
        <ImageIcon className="h-4 w-4 text-muted-foreground" />
      )}
    </div>
  );
}

function NearMissCard({
  group,
  expanded,
  onToggle,
}: {
  group: NearMissGroup;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-amber-500/30 bg-amber-500/[0.04]">
      <div className="flex items-start gap-3 p-3">
        <CardThumb url={group.imageUrl} alt={group.cardName} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="truncate text-sm font-semibold">{group.cardName}</p>
            <button
              type="button"
              onClick={onToggle}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800 hover:underline dark:text-amber-300"
            >
              {expanded ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              {expanded ? "Hide differences" : "View differences"}
            </button>
          </div>
          <ul className="space-y-0.5 text-xs text-amber-900 dark:text-amber-200">
            {group.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      </div>

      {expanded && (
        <div className="space-y-1.5 border-t border-amber-500/20 bg-background/60 px-3 py-2.5 text-xs">
          {group.records.map((rec, idx) => (
            <div
              key={rec.id}
              className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
            >
              <span className="text-muted-foreground">
                <span className="font-medium text-foreground">
                  Card #{idx + 1}:
                </span>{" "}
                {[
                  rec.set_name || "No set",
                  rec.card_number ? `#${rec.card_number}` : null,
                  rec.finish || "Standard finish",
                  formatConditionLabel(rec.condition || "near_mint"),
                  rec.rarity,
                  rec.language?.toUpperCase(),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <span className="font-medium tabular-nums">Qty {rec.quantity}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function LocationOptionsSection({
  strategy,
  destinationLocationId,
  locations,
  onChangeStrategy,
  onChangeDestination,
}: {
  strategy: MergeLocationStrategy;
  destinationLocationId: string;
  locations: LocationOption[];
  onChangeStrategy: (next: MergeLocationStrategy) => void;
  onChangeDestination: (locationId: string) => void;
}) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Location options
      </h3>
      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => onChangeStrategy("keep")}
          className={cn(
            "rounded-lg border p-3 text-left text-xs transition-colors",
            strategy === "keep"
              ? "border-primary bg-primary/5"
              : "hover:bg-muted/40"
          )}
          aria-pressed={strategy === "keep"}
        >
          <span className="flex items-center gap-1.5 text-sm font-medium">
            <MapPin className="h-3.5 w-3.5" />
            Keep Existing Locations
          </span>
          <span className="mt-1 block text-[11px] text-muted-foreground">
            Preserve location-level quantities across all current bins or binders.
          </span>
        </button>
        <button
          type="button"
          onClick={() => onChangeStrategy("single")}
          className={cn(
            "rounded-lg border p-3 text-left text-xs transition-colors",
            strategy === "single"
              ? "border-primary bg-primary/5"
              : "hover:bg-muted/40"
          )}
          aria-pressed={strategy === "single"}
        >
          <span className="flex items-center gap-1.5 text-sm font-medium">
            <MapPin className="h-3.5 w-3.5" />
            Move All to One Location
          </span>
          <span className="mt-1 block text-[11px] text-muted-foreground">
            Consolidate all stock into one destination and record transfers.
          </span>
        </button>
      </div>

      {strategy === "single" && (
        <div className="space-y-1.5">
          <Label htmlFor="combine-destination-location" className="text-xs">
            Destination location
          </Label>
          <Select
            items={Object.fromEntries(
              locations.map((loc) => [loc.id, `${loc.code} — ${loc.path}`])
            )}
            value={destinationLocationId}
            onValueChange={(value) => onChangeDestination(value ?? "")}
          >
            <SelectTrigger
              id="combine-destination-location"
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
    </section>
  );
}

function LocationSummary({
  title,
  lines,
  emptyText,
}: {
  title: string;
  lines: MergePreview["locationsBefore"];
  emptyText: string;
}) {
  const total = lines.reduce((sum, line) => sum + line.quantity, 0);
  return (
    <div className="rounded-lg border bg-muted/10 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium">{title}</p>
        <span className="tabular-nums text-muted-foreground">{total} units</span>
      </div>
      {lines.length === 0 ? (
        <p className="mt-1.5 text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="mt-1.5 space-y-1">
          {lines.map((line, index) => (
            <li
              key={`${line.location_id ?? "unassigned"}-${index}`}
              className="flex items-center justify-between gap-2"
            >
              <span className="truncate">
                {line.code}
                {line.path && line.path !== line.code ? (
                  <span className="text-muted-foreground"> — {line.path}</span>
                ) : null}
              </span>
              <span className="font-medium tabular-nums">{line.quantity}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
