"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MapPin,
  Store,
} from "lucide-react";
import type {
  MergeLocationStrategy,
  MergePreview,
} from "@/lib/inventory/merge";
import { formatConditionLabel } from "@/components/scanning/types";
import { Button } from "@/components/ui/button";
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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { cn } from "@/lib/utils";

interface LocationOption {
  id: string;
  code: string;
  path: string;
}

interface CombineCardsDialogProps {
  open: boolean;
  itemIds: string[];
  locations: LocationOption[];
  confirmLabel?: string;
  onClose: () => void;
  onMerged: (result: {
    canonicalInventoryItemId: string;
    combinedQuantity: number;
    duplicateRequest?: boolean;
    sync?: {
      ok: boolean;
      queued: number;
      completed: number;
      failed: number;
      error?: string;
    };
  }) => void;
}

function makeRequestKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `merge-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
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
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  const itemIdsKey = itemIds.join(",");
  // A new selection must get a new idempotency key. A retry of the same
  // selection keeps its key so a repeated submit cannot combine twice.
  const [requestKeyState, setRequestKeyState] = useState(() => ({
    selectionKey: itemIdsKey,
    key: makeRequestKey(),
  }));
  if (requestKeyState.selectionKey !== itemIdsKey) {
    setRequestKeyState({ selectionKey: itemIdsKey, key: makeRequestKey() });
  }
  const requestKey =
    requestKeyState.selectionKey === itemIdsKey
      ? requestKeyState.key
      : makeRequestKey();

  useEffect(() => {
    let cancelled = false;
    const body = {
      itemIds,
      strategy,
      destinationLocationId:
        strategy === "single" && destinationLocationId
          ? destinationLocationId
          : null,
      canonicalItemId: canonicalItemId || itemIds[0] || null,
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
          setError(json.error || "Could not load merge preview.");
        } else {
          setPreview(json.preview ?? null);
          setError(null);
          if (json.preview?.records?.length) {
            setCanonicalItemId((current) =>
              current && json.preview.records.some((r: { id: string }) => r.id === current)
                ? current
                : json.preview.records[0].id
            );
          }
        }
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError("Network error while loading merge preview.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // itemIdsKey tracks the selected record set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemIdsKey, strategy, destinationLocationId, canonicalItemId, reloadToken]);

  const selectedRecord = useMemo(
    () => preview?.records.find((record) => record.id === canonicalItemId) ?? null,
    [preview, canonicalItemId]
  );

  function changeStrategy(next: MergeLocationStrategy) {
    if (next === strategy) return;
    setLoading(true);
    setError(null);
    setStrategy(next);
  }

  async function handleConfirm() {
    if (!preview || !preview.canCombine || submitting) return;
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
          itemIds,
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
        duplicateRequest: Boolean(json.duplicateRequest),
        sync: json.sync,
      });
    } catch {
      setError("Network error while combining cards. Refresh inventory before retrying.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !submitting && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Combine Duplicate Cards</DialogTitle>
          <DialogDescription>
            Review the selected records, card attributes, quantities, locations,
            and marketplace listings before confirming. Stock is combined from
            DeckLedger inventory quantities only.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Cannot combine yet</AlertTitle>
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        {loading && !preview ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading merge preview...
          </div>
        ) : preview ? (
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-lg border bg-muted/20 p-3">
                <dt className="text-[11px] text-muted-foreground">Selected records</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums">
                  {preview.records.length}
                </dd>
              </div>
              <div className="rounded-lg border bg-muted/20 p-3">
                <dt className="text-[11px] text-muted-foreground">Combined quantity</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums">
                  {preview.combinedQuantity}
                </dd>
              </div>
              <div className="rounded-lg border bg-muted/20 p-3">
                <dt className="text-[11px] text-muted-foreground">Reserved</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums">
                  {preview.combinedReserved}
                </dd>
              </div>
              <div className="rounded-lg border bg-muted/20 p-3">
                <dt className="text-[11px] text-muted-foreground">Available</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums">
                  {preview.combinedAvailable}
                </dd>
              </div>
            </dl>

            {preview.conflicts.length > 0 && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>
                  Card attributes conflict — resolve before combining
                </AlertTitle>
                <AlertDescription className="space-y-2 text-xs">
                  <p>
                    These records are different printings, conditions, variants,
                    or grading. Remove incompatible records or edit their
                    attributes first. DeckLedger will not combine them silently.
                  </p>
                  <ul className="space-y-1.5">
                    {preview.conflicts.map((conflict) => (
                      <li key={conflict.field} className="rounded border border-destructive/20 bg-background/40 p-2 text-foreground">
                        <span className="font-medium">{conflict.label}:</span>{" "}
                        {conflict.values
                          .map(
                            (entry) =>
                              `${entry.sku} = ${entry.value ?? "Not set"}`
                          )
                          .join(" · ")}
                      </li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}

            {preview.blockers.length > 0 && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Resolve these items before combining</AlertTitle>
                <AlertDescription className="text-xs">
                  <ul className="list-disc pl-4">
                    {preview.blockers.map((blocker) => (
                      <li key={blocker}>{blocker}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}

            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Selected card records
              </h3>
              <div className="space-y-2">
                {preview.records.map((record) => {
                  const isCanonical = record.id === preview.canonicalItemId;
                  const locationLines = (record.allocations ?? []).filter(
                    (allocation) => Number(allocation.quantity) > 0
                  );
                  return (
                    <label
                      key={record.id}
                      className={cn(
                        "flex cursor-pointer flex-wrap items-start justify-between gap-3 rounded-lg border p-3",
                        isCanonical && "border-primary/50 bg-primary/5"
                      )}
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <input
                          type="radio"
                          name="canonical-inventory-record"
                          className="mt-1"
                          checked={isCanonical}
                          onChange={() => {
                            if (canonicalItemId !== record.id) {
                              setLoading(true);
                              setCanonicalItemId(record.id);
                            }
                          }}
                          aria-label={`Use ${record.sku} as the canonical record`}
                        />
                        <div className="min-w-0 space-y-0.5 text-xs">
                          <p className="text-sm font-semibold">{record.card_name}</p>
                          <p className="text-muted-foreground">
                            {[
                              record.game_slug.toUpperCase(),
                              record.set_name,
                              record.card_number ? `#${record.card_number}` : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                          <p className="text-muted-foreground">
                            {[
                              record.finish,
                              record.printing,
                              record.edition,
                              record.language?.toUpperCase(),
                            ]
                              .filter(Boolean)
                              .join(" · ") || "Variant not set"}
                          </p>
                          <p className="text-muted-foreground">
                            {formatConditionLabel(record.condition || "near_mint")}
                            {record.grading_company || record.grade_value
                              ? ` · ${[record.grading_company, record.grade_value]
                                  .filter(Boolean)
                                  .join(" ")}`
                              : ""}
                          </p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {record.sku}
                          </p>
                          <div className="pt-1 text-[11px] text-muted-foreground">
                            {locationLines.length > 0 ? (
                              locationLines.map((alloc, index) => (
                                <span key={`${alloc.location_id ?? "none"}-${index}`}>
                                  {index > 0 ? " · " : ""}
                                  {alloc.location?.code || "Unassigned"}:{" "}
                                  {Number(alloc.quantity)}
                                </span>
                              ))
                            ) : (
                              <span>
                                {record.location?.code || "Unassigned"}:{" "}
                                {record.quantity}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="text-right text-xs">
                        <p className="font-semibold tabular-nums">
                          Qty {record.quantity}
                        </p>
                        {record.reserved_quantity > 0 && (
                          <p className="text-muted-foreground">
                            {record.reserved_quantity} reserved
                          </p>
                        )}
                        {isCanonical && (
                          <span className="mt-1 inline-block rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                            Canonical record
                          </span>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
              <p className="text-[11px] text-muted-foreground">
                The canonical record keeps its SKU and becomes the single combined
                inventory row. Other selected records are archived, not deleted.
              </p>
            </section>

            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Location strategy
              </h3>
              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => changeStrategy("keep")}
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
                    Keep existing locations
                  </span>
                  <span className="mt-1 block text-muted-foreground">
                    Preserve each location quantity. Location-level stock stays
                    visible under the combined row.
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => changeStrategy("single")}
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
                    Move all to one location
                  </span>
                  <span className="mt-1 block text-muted-foreground">
                    Transfer all selected stock to one existing location and
                    record the inventory transfer.
                  </span>
                </button>
              </div>

              {strategy === "single" && (
                <div className="space-y-1.5">
                  <Label htmlFor="combine-destination-location" className="text-xs">
                    Destination location
                  </Label>
                  <Select
                    items={{
                      ...Object.fromEntries(
                        locations.map((loc) => [loc.id, `${loc.code} — ${loc.path}`])
                      ),
                    }}
                    value={destinationLocationId}
                    onValueChange={(value) => {
                      setLoading(true);
                      setDestinationLocationId(value ?? "");
                    }}
                  >
                    <SelectTrigger id="combine-destination-location" className="h-9 w-full text-xs">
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

              <div className="grid gap-2 sm:grid-cols-2">
                <LocationSummary
                  title="Existing locations"
                  lines={preview.locationsBefore}
                  emptyText="No stock in selected locations."
                />
                <LocationSummary
                  title="Locations after combining"
                  lines={
                    strategy === "single" && destinationLocationId
                      ? preview.locationsAfter
                      : preview.locationsAfter
                  }
                  emptyText={
                    strategy === "single"
                      ? "Choose a destination location."
                      : "No stock to allocate."
                  }
                />
              </div>
            </section>

            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Store className="h-3.5 w-3.5" />
                Marketplace listing connections
              </h3>
              {preview.marketplaceListings.length === 0 ? (
                <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                  None of the selected records have marketplace listings.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {preview.marketplaceListings.map((listing) => (
                    <div
                      key={listing.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium">{listing.title}</p>
                        <p className="text-muted-foreground">
                          {[
                            listing.provider?.toUpperCase(),
                            listing.account_identifier || listing.shop_domain,
                            `Qty ${Number(listing.quantity ?? 0)}`,
                            `Status: ${(listing.status || "unknown").replace(/_/g, " ")}`,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {listing.inventory_item_id.slice(0, 8)}
                      </span>
                    </div>
                  ))}
                  <p className="text-[11px] text-muted-foreground">
                    Listings are reassigned to the combined record and keep their
                    own marketplace connection. No new listings are created and
                    separate listings are not merged together. Quantities are
                    synchronized after the combine.
                  </p>
                </div>
              )}
            </section>

            {selectedRecord && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                Combined row will use {selectedRecord.sku} with total quantity{" "}
                <span className="font-semibold text-foreground">
                  {preview.combinedQuantity}
                </span>
                .
              </p>
            )}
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
            onClick={() => void handleConfirm()}
            disabled={!preview || !preview.canCombine || submitting || loading}
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            {confirmLabel ?? (preview ? preview.combineButtonLabel : "Combine Cards")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
