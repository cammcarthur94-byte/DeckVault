"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Loader2,
  MapPin,
  Plus,
  XCircle,
} from "lucide-react";
import {
  computeImportSummary,
  isFinishUnconfirmed,
  isItemEligibleForInventory,
  type InventoryLocationOption,
  type ScanItemRecord,
} from "@/components/scanning/types";
import { useToast } from "@/components/shared/toast-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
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

interface ImportResultPayload {
  addedCount: number;
  skippedCount: number;
  failedCount: number;
  succeeded: Array<{ id: string; cardName: string; sku: string; quantity: number }>;
  failed: Array<{ id: string; cardName: string; reason: string }>;
  skipped: Array<{ id: string; cardName: string; reason: string }>;
}

interface AddToInventoryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "all" | "selected";
  items: ScanItemRecord[];
  locations: InventoryLocationOption[];
  onLocationCreated: (loc: InventoryLocationOption) => void;
  onCompleted: () => void;
}

export function AddToInventoryDialog({
  open,
  onOpenChange,
  mode,
  items,
  locations,
  onLocationCreated,
  onCompleted,
}: AddToInventoryDialogProps) {
  const { notify } = useToast();
  const [selectedLocationId, setSelectedLocationId] = useState<string>("none");
  const [showCreateLocation, setShowCreateLocation] = useState(
    locations.length === 0
  );
  const [newLocName, setNewLocName] = useState("");
  const [newLocType, setNewLocType] = useState("box");
  const [creatingLoc, setCreatingLoc] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResultPayload | null>(null);

  const summary = useMemo(() => computeImportSummary(items), [items]);
  const eligibleIds = useMemo(
    () => items.filter(isItemEligibleForInventory).map((i) => i.id),
    [items]
  );
  const unconfirmedFinishCount = useMemo(
    () =>
      items.filter(
        (i) => isItemEligibleForInventory(i) && isFinishUnconfirmed(i)
      ).length,
    [items]
  );

  async function handleCreateLocation(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newLocName.trim();
    if (!trimmed) {
      setLocError("Enter a location name (e.g. Box 01 or Main Shelf).");
      return;
    }
    setCreatingLoc(true);
    setLocError(null);
    try {
      const res = await fetch("/api/locations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "single",
          name: trimmed,
          locationType: newLocType,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setLocError(json.error || "Could not create location.");
        return;
      }
      const created: InventoryLocationOption = json.location;
      onLocationCreated(created);
      setSelectedLocationId(created.id);
      setNewLocName("");
      setShowCreateLocation(false);
      notify({
        variant: "success",
        title: `Created location "${created.name}"`,
      });
    } catch {
      setLocError("Network error while creating location.");
    } finally {
      setCreatingLoc(false);
    }
  }

  async function handleConfirmImport() {
    if (eligibleIds.length === 0) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/scanning/items/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemIds: eligibleIds,
          locationId: selectedLocationId === "none" ? null : selectedLocationId,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setSubmitError(json.error || "Failed to add cards to inventory.");
        return;
      }

      const payload: ImportResultPayload = {
        addedCount: json.addedCount ?? 0,
        skippedCount: json.skippedCount ?? 0,
        failedCount: json.failedCount ?? 0,
        succeeded: json.succeeded ?? [],
        failed: json.failed ?? [],
        skipped: json.skipped ?? [],
      };
      setResult(payload);
      onCompleted();

      if (payload.failedCount > 0) {
        notify({
          variant: "error",
          title: `Imported ${payload.addedCount} card(s) with ${payload.failedCount} error(s)`,
          description: "Review the import summary for details.",
        });
      } else {
        notify({
          variant: "success",
          title: `Added ${payload.addedCount} card(s) to inventory`,
          description:
            payload.skippedCount > 0
              ? `${payload.skippedCount} item(s) skipped (already in inventory or unverified).`
              : "Inventory totals and dashboard have been updated.",
        });
      }
    } catch {
      setSubmitError("Network error while adding cards to inventory.");
    } finally {
      setSubmitting(false);
    }
  }

  const title =
    mode === "all"
      ? "Add All Eligible Cards to Inventory"
      : "Add Selected Cards to Inventory";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Boxes className="h-4 w-4 text-primary" />
            {title}
          </DialogTitle>
          <DialogDescription className="text-xs">
            Only verified cards with confirmed catalog matches are eligible.
            Unidentified cards and unconfirmed suggestions are never imported
            automatically.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-4 py-1">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-2.5">
                <p className="text-[11px] text-emerald-300">Added</p>
                <p className="text-xl font-semibold tabular-nums text-emerald-400">
                  {result.addedCount}
                </p>
              </div>
              <div className="rounded-md border bg-muted/40 p-2.5">
                <p className="text-[11px] text-muted-foreground">Skipped</p>
                <p className="text-xl font-semibold tabular-nums">
                  {result.skippedCount}
                </p>
              </div>
              <div className="rounded-md border border-destructive/30 bg-destructive/10 p-2.5">
                <p className="text-[11px] text-destructive">Failed</p>
                <p className="text-xl font-semibold tabular-nums text-destructive">
                  {result.failedCount}
                </p>
              </div>
            </div>

            {result.succeeded.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-medium flex items-center gap-1.5 text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Imported Cards ({result.succeeded.length})
                </p>
                <div className="max-h-36 overflow-y-auto rounded-md border divide-y text-xs">
                  {result.succeeded.map((row) => (
                    <div
                      key={row.id}
                      className="flex items-center justify-between px-2.5 py-1.5"
                    >
                      <span className="truncate font-medium">
                        {row.cardName}
                        {row.quantity > 1 ? ` ×${row.quantity}` : ""}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground ml-2 shrink-0">
                        {row.sku}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {result.failed.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-medium flex items-center gap-1.5 text-destructive">
                  <XCircle className="h-3.5 w-3.5" />
                  Failed Cards ({result.failed.length})
                </p>
                <div className="max-h-32 overflow-y-auto rounded-md border border-destructive/30 divide-y text-xs">
                  {result.failed.map((row) => (
                    <div
                      key={row.id}
                      className="flex items-center justify-between px-2.5 py-1.5 gap-2"
                    >
                      <span className="truncate font-medium">{row.cardName}</span>
                      <span className="text-[11px] text-destructive shrink-0">
                        {row.reason}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <DialogFooter>
              <Button size="sm" onClick={() => onOpenChange(false)}>
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4 py-1">
            {/* Breakdown Stats */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <div className="rounded-md border p-2.5">
                <p className="text-[11px] text-muted-foreground">
                  {mode === "all" ? "Total Scanned" : "Selected"}
                </p>
                <p className="text-lg font-semibold tabular-nums">
                  {summary.total}
                </p>
              </div>
              <div className="rounded-md border p-2.5">
                <p className="text-[11px] text-muted-foreground">Eligible</p>
                <p className="text-lg font-semibold tabular-nums text-emerald-400">
                  {summary.eligible}
                </p>
              </div>
              <div className="rounded-md border p-2.5">
                <p className="text-[11px] text-muted-foreground">
                  Requiring Review
                </p>
                <p className="text-lg font-semibold tabular-nums text-amber-400">
                  {summary.needsReview}
                </p>
              </div>
              <div className="rounded-md border p-2.5">
                <p className="text-[11px] text-muted-foreground">
                  Already in Inventory
                </p>
                <p className="text-lg font-semibold tabular-nums text-muted-foreground">
                  {summary.alreadyInInventory}
                </p>
              </div>
              <div className="col-span-2 rounded-md border border-primary/40 bg-primary/5 p-2.5 flex items-center justify-between">
                <div>
                  <p className="text-[11px] text-muted-foreground">
                    Will Be Added Now
                  </p>
                  <p className="text-lg font-semibold tabular-nums">
                    {summary.willBeAdded}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      card{summary.willBeAdded === 1 ? "" : "s"}
                      {summary.totalUnitsToAdd > summary.willBeAdded
                        ? ` (${summary.totalUnitsToAdd} total units)`
                        : ""}
                    </span>
                  </p>
                </div>
                <Badge variant="secondary" className="text-[11px]">
                  Verified Only
                </Badge>
              </div>
              {unconfirmedFinishCount > 0 && (
                <div className="col-span-2 flex items-start gap-2 rounded-md border border-amber-400/50 bg-amber-50/70 dark:bg-amber-950/30 p-2.5 text-xs text-amber-800 dark:text-amber-200">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <p>
                    <span className="font-semibold">
                      {unconfirmedFinishCount} card
                      {unconfirmedFinishCount === 1 ? "" : "s"}
                    </span>{" "}
                    still {unconfirmedFinishCount === 1 ? "has" : "have"} an
                    unconfirmed finish. They will be imported with market price
                    unassigned and automatic repricing paused until you confirm
                    their finish.
                  </p>
                </div>
              )}
            </div>

            {summary.willBeAdded === 0 && (
              <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
                <div>
                  No eligible cards to import. Confirm suggested matches or
                  review unidentified cards first before adding them to
                  inventory.
                </div>
              </div>
            )}

            {/* Destination Inventory Location */}
            <div className="space-y-2 rounded-md border p-3">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-muted-foreground" />
                  Destination Inventory Location
                </label>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="h-6 text-[11px]"
                  onClick={() => setShowCreateLocation((v) => !v)}
                >
                  <Plus className="mr-1 h-3 w-3" />
                  {showCreateLocation ? "Hide Form" : "New Location"}
                </Button>
              </div>

              {locations.length > 0 ? (
                <Select
                  value={selectedLocationId}
                  onValueChange={(v) => {
                    if (v) setSelectedLocationId(v);
                  }}
                >
                  <SelectTrigger className="h-8 text-xs w-full">
                    <SelectValue placeholder="Choose location (optional)" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">
                      Keep per-card location / Unassigned
                    </SelectItem>
                    {locations.map((loc) => (
                      <SelectItem key={loc.id} value={loc.id}>
                        {loc.path} ({loc.code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <p className="text-[11px] text-muted-foreground">
                  No inventory locations created yet. Create one below or import
                  as Unassigned.
                </p>
              )}

              {showCreateLocation && (
                <form
                  onSubmit={handleCreateLocation}
                  className="pt-2 border-t space-y-2"
                >
                  <div className="grid grid-cols-12 gap-2">
                    <Input
                      className="col-span-7 h-8 text-xs"
                      placeholder="Location name (e.g. Box A1)"
                      value={newLocName}
                      onChange={(e) => setNewLocName(e.target.value)}
                      disabled={creatingLoc}
                    />
                    <Select
                      value={newLocType}
                      onValueChange={(v) => {
                        if (v) setNewLocType(v);
                      }}
                    >
                      <SelectTrigger className="col-span-5 h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="warehouse">Warehouse</SelectItem>
                        <SelectItem value="shelf">Shelf</SelectItem>
                        <SelectItem value="box">Box</SelectItem>
                        <SelectItem value="row">Row</SelectItem>
                        <SelectItem value="binder">Binder</SelectItem>
                        <SelectItem value="custom">Custom</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {locError && (
                    <p className="text-[11px] text-destructive">{locError}</p>
                  )}
                  <Button
                    type="submit"
                    size="xs"
                    variant="secondary"
                    disabled={creatingLoc}
                  >
                    {creatingLoc && (
                      <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                    )}
                    Create &amp; Select Location
                  </Button>
                </form>
              )}
            </div>

            {submitError && (
              <p className="text-xs text-destructive">{submitError}</p>
            )}

            <DialogFooter>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={submitting || summary.willBeAdded === 0}
                onClick={handleConfirmImport}
              >
                {submitting ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Boxes className="mr-1.5 h-3.5 w-3.5" />
                )}
                Confirm Import ({summary.willBeAdded})
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
