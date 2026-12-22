"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  History,
  Loader2,
  RotateCcw,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface MergeHistoryRow {
  id: string;
  canonical_inventory_item_id: string;
  source_inventory_item_ids: string[];
  location_strategy: "keep" | "single";
  combined_quantity: number;
  final_quantity: number;
  final_reserved: number;
  original_records: Array<{
    id?: string;
    sku?: string;
    card_name?: string;
    set_name?: string | null;
    card_number?: string | null;
    quantity?: number;
    acquisition_cost?: number | string | null;
    currency?: string | null;
  }>;
  marketplace_mappings: Array<{
    listing_id?: string;
    external_listing_id?: string | null;
  }>;
  created_at: string;
  undone_at: string | null;
}

interface GuidedRecoveryState {
  merge: MergeHistoryRow;
  reasons: string[];
  subsequentMovements: Array<{
    id: string;
    movement_type: string;
    quantity_delta: number;
    notes: string | null;
    created_at: string;
  }>;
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

export function RecentCombinesPanel() {
  const [merges, setMerges] = useState<MergeHistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [undoTarget, setUndoTarget] = useState<MergeHistoryRow | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [recovery, setRecovery] = useState<GuidedRecoveryState | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/inventory/merge/history", { cache: "no-store" })
      .then(async (res) => (res.ok ? await res.json() : { merges: [] }))
      .then((json) => {
        if (cancelled) return;
        setMerges(Array.isArray(json.merges) ? json.merges : []);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  async function executeUndo(merge: MergeHistoryRow) {
    setUndoBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/inventory/merge/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mergeId: merge.id }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.status === "unsafe") {
          setUndoTarget(null);
          setRecovery({
            merge,
            reasons: Array.isArray(json.reasons) ? json.reasons : [json.error],
            subsequentMovements: Array.isArray(json.subsequentMovements)
              ? json.subsequentMovements
              : [],
          });
          return;
        }
        setFeedback({
          type: "error",
          message: json.error || "Could not undo this combine.",
        });
        setUndoTarget(null);
        return;
      }

      setUndoTarget(null);
      setFeedback({
        type: "success",
        message: `Restored ${json.restoredCount ?? merge.source_inventory_item_ids.length} original inventory records, quantities, locations, and marketplace mappings.`,
      });
      setReloadToken((v) => v + 1);
    } catch {
      setFeedback({
        type: "error",
        message: "Network error while undoing combine.",
      });
      setUndoTarget(null);
    } finally {
      setUndoBusy(false);
    }
  }

  if (loading || merges.length === 0) return null;

  return (
    <>
      <Card className="shadow-xs">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="flex items-center gap-2 text-left"
            >
              {expanded ? (
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              ) : (
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              )}
              <History className="h-4 w-4 text-muted-foreground" />
              <CardTitle className="text-sm font-semibold">
                Recent Combines &amp; Safe Undo ({merges.length})
              </CardTitle>
            </button>
            <span className="text-[11px] text-muted-foreground">
              Original records, locations &amp; cost lots are safely preserved
            </span>
          </div>
        </CardHeader>

        {expanded && (
          <CardContent className="space-y-2.5 pt-2">
            {feedback && (
              <Alert variant={feedback.type === "error" ? "destructive" : undefined}>
                {feedback.type === "error" ? (
                  <AlertTriangle className="h-4 w-4" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                )}
                <AlertDescription className="text-xs">
                  {feedback.message}
                </AlertDescription>
              </Alert>
            )}

            <div className="space-y-2">
              {merges.map((merge) => {
                const first = merge.original_records?.[0];
                const cardLabel = [
                  first?.card_name || "Combined card",
                  first?.set_name,
                  first?.card_number ? `#${first.card_number}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                const costLots = (merge.original_records ?? [])
                  .filter(
                    (r) =>
                      r.acquisition_cost !== null &&
                      r.acquisition_cost !== undefined &&
                      Number(r.quantity ?? 0) > 0
                  )
                  .map(
                    (r) =>
                      `${r.quantity ?? 0} × ${formatMoney(r.acquisition_cost, r.currency)}`
                  );

                return (
                  <div
                    key={merge.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/15 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{cardLabel}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {merge.source_inventory_item_ids.length} records → Qty{" "}
                          {merge.final_quantity}
                        </Badge>
                        {merge.undone_at && (
                          <Badge
                            variant="secondary"
                            className="text-[10px] text-muted-foreground"
                          >
                            Undone
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Combined {new Date(merge.created_at).toLocaleString()} ·{" "}
                        {merge.location_strategy === "single"
                          ? "Moved to one location"
                          : "Kept existing locations"}
                        {costLots.length > 0 && ` · Cost lots: ${costLots.join(" + ")}`}
                      </p>
                    </div>

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      disabled={Boolean(merge.undone_at) || undoBusy}
                      onClick={() => setUndoTarget(merge)}
                    >
                      <RotateCcw className="mr-1.5 h-3 w-3" />
                      {merge.undone_at ? "Restored" : "Undo Combine"}
                    </Button>
                  </div>
                );
              })}
            </div>
          </CardContent>
        )}
      </Card>

      {/* Confirm Undo Dialog */}
      <Dialog
        open={Boolean(undoTarget)}
        onOpenChange={(open) => !open && !undoBusy && setUndoTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Undo Combine?</DialogTitle>
            <DialogDescription>
              This will verify no sales, transfers, or stock changes happened after
              the combine, then restore all{" "}
              {undoTarget?.source_inventory_item_ids.length ?? 0} original records,
              their quantities, locations, cost lots, and marketplace mappings.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setUndoTarget(null)}
              disabled={undoBusy}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => undoTarget && void executeUndo(undoTarget)}
              disabled={undoBusy}
            >
              {undoBusy ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <RotateCcw className="mr-1.5 h-4 w-4" />
              )}
              Confirm Undo
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Guided Recovery Dialog (when post-merge changes prevent automatic undo) */}
      <Dialog
        open={Boolean(recovery)}
        onOpenChange={(open) => !open && setRecovery(null)}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4" />
              Guided Recovery Required
            </DialogTitle>
            <DialogDescription>
              Automatic undo was blocked to protect your stock accuracy because
              changes occurred after this combine.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs">
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
              <p className="font-semibold text-amber-900 dark:text-amber-200">
                Why automatic undo is unsafe:
              </p>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-amber-900/90 dark:text-amber-200/90">
                {recovery?.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>

            {recovery && recovery.subsequentMovements.length > 0 && (
              <div className="space-y-1">
                <p className="font-semibold">Recent activity on this item:</p>
                <div className="max-h-36 space-y-1 overflow-y-auto rounded-md border bg-muted/20 p-2">
                  {recovery.subsequentMovements.map((mov) => (
                    <div
                      key={mov.id}
                      className="flex items-center justify-between gap-2 text-[11px]"
                    >
                      <span>
                        <span className="font-medium">
                          {mov.movement_type.replace(/_/g, " ")}
                        </span>
                        {mov.notes ? ` — ${mov.notes}` : ""}
                      </span>
                      <span className="shrink-0 text-muted-foreground tabular-nums">
                        {mov.quantity_delta >= 0
                          ? `+${mov.quantity_delta}`
                          : mov.quantity_delta}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-lg border bg-muted/20 p-3 space-y-1">
              <p className="font-semibold">Recommended manual recovery steps:</p>
              <ol className="list-decimal space-y-1 pl-4 text-muted-foreground">
                <li>
                  Open the combined card in{" "}
                  <Link href="/inventory" className="font-medium text-primary underline">
                    Inventory
                  </Link>{" "}
                  and verify remaining stock after recent orders or transfers.
                </li>
                <li>
                  Use <strong>Split / Transfer Locations</strong> or{" "}
                  <strong>Add Card</strong> to separate remaining units back into
                  distinct rows with their original cost basis.
                </li>
                <li>
                  Review marketplace listings in{" "}
                  <Link href="/listings" className="font-medium text-primary underline">
                    Listings
                  </Link>{" "}
                  to confirm synced stock matches physical inventory.
                </li>
              </ol>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" onClick={() => setRecovery(null)}>
              Got it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
