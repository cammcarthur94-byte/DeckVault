"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Loader2,
  MapPin,
  Plus,
  Sparkles,
  XCircle,
} from "lucide-react";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import {
  computeImportSummary,
  isFinishUnconfirmed,
  isItemEligibleForInventory,
  resolveEffectiveCardFields,
  type InventoryLocationOption,
  type ScanItemRecord,
} from "@/components/scanning/types";
import {
  computeSmartLocationSuggestion,
  getRememberedLastLocationName,
  rememberLastLocationName,
} from "@/lib/scanning/location-suggestions";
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
  const [routingMode, setRoutingMode] = useState<"single" | "per_game">("single");
  const [perGameLocations, setPerGameLocations] = useState<Record<string, string>>({});
  const [createTargetGame, setCreateTargetGame] = useState<string | null>(null);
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

  const smartSuggestion = useMemo(
    () =>
      computeSmartLocationSuggestion(
        locations,
        getRememberedLastLocationName()
      ),
    [locations]
  );

  const summary = useMemo(() => computeImportSummary(items), [items]);
  const eligibleItems = useMemo(
    () => items.filter(isItemEligibleForInventory),
    [items]
  );
  const eligibleIds = useMemo(
    () => eligibleItems.map((i) => i.id),
    [eligibleItems]
  );
  const gamesInBatch = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of eligibleItems) {
      const slug = resolveEffectiveCardFields(item).gameSlug || "other";
      counts.set(slug, (counts.get(slug) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([slug, count]) => ({
      slug,
      name:
        SUPPORTED_GAMES.find((g) => g.slug === slug)?.name ??
        slug.toUpperCase(),
      count,
    }));
  }, [eligibleItems]);
  const hasMultipleGames = gamesInBatch.length > 1;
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
      if (routingMode === "per_game" && createTargetGame) {
        setPerGameLocations((prev) => ({
          ...prev,
          [createTargetGame]: created.id,
        }));
      } else {
        setSelectedLocationId(created.id);
      }
      rememberLastLocationName(created.name);
      setNewLocName("");
      setCreateTargetGame(null);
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

  async function handleApplySmartSuggestion() {
    if (!smartSuggestion) return;
    if (smartSuggestion.existingLocation) {
      setSelectedLocationId(smartSuggestion.existingLocation.id);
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
          name: smartSuggestion.suggestedName,
          locationType: smartSuggestion.suggestedType,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setLocError(json.error || "Could not create suggested location.");
        return;
      }
      const created: InventoryLocationOption = json.location;
      onLocationCreated(created);
      setSelectedLocationId(created.id);
      rememberLastLocationName(created.name);
      setShowCreateLocation(false);
      notify({
        variant: "success",
        title: `Created & selected "${created.name}"`,
      });
    } catch {
      setLocError("Network error while creating suggested location.");
    } finally {
      setCreatingLoc(false);
    }
  }

  async function handleConfirmImport() {
    if (eligibleIds.length === 0) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const locationByGamePayload =
        hasMultipleGames && routingMode === "per_game"
          ? Object.fromEntries(
              gamesInBatch.map((g) => {
                const chosen = perGameLocations[g.slug];
                return [g.slug, chosen && chosen !== "none" ? chosen : null];
              })
            )
          : undefined;

      const res = await fetch("/api/scanning/items/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemIds: eligibleIds,
          locationId:
            hasMultipleGames && routingMode === "per_game"
              ? null
              : selectedLocationId === "none"
                ? null
                : selectedLocationId,
          locationByGame: locationByGamePayload,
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
      const chosenLoc = locations.find((l) => l.id === selectedLocationId);
      if (chosenLoc) {
        rememberLastLocationName(chosenLoc.name);
      }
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

            <DialogFooter className="gap-2">
              {result.addedCount > 0 && (
                <Button
                  size="sm"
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
                  Open in Listing Studio →
                </Button>
              )}
              <Button
                size="sm"
                variant={result.addedCount > 0 ? "outline" : "default"}
                onClick={() => onOpenChange(false)}
              >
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

            {/* Destination Inventory Location + Smart Sequential Suggestion */}
            <div className="space-y-2.5 rounded-md border border-primary/25 bg-primary/[0.03] p-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <label className="text-xs font-semibold flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-primary" />
                    Specify Storage Location for This Batch
                  </label>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Assign a box, shelf, or binder so pick lists can locate these cards immediately.
                  </p>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="h-6 text-[11px] shrink-0"
                  onClick={() => setShowCreateLocation((v) => !v)}
                >
                  <Plus className="mr-1 h-3 w-3" />
                  {showCreateLocation ? "Hide Form" : "New Location"}
                </Button>
              </div>

              {hasMultipleGames && (
                <div className="space-y-2 rounded-md border bg-background p-2.5">
                  <p className="text-[11px] font-medium text-foreground">
                    Multiple games in this scan session ({gamesInBatch.map((g) => g.name).join(", ")})
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant={routingMode === "single" ? "default" : "outline"}
                      onClick={() => setRoutingMode("single")}
                    >
                      Same Location for All
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant={routingMode === "per_game" ? "default" : "outline"}
                      onClick={() => setRoutingMode("per_game")}
                    >
                      Location per Game
                    </Button>
                  </div>
                </div>
              )}

              {hasMultipleGames && routingMode === "per_game" ? (
                <div className="space-y-2">
                  {gamesInBatch.map((g) => (
                    <div
                      key={g.slug}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium">{g.name}</p>
                        <p className="text-[10px] text-muted-foreground">
                          {g.count} card{g.count === 1 ? "" : "s"}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Select
                          value={perGameLocations[g.slug] || "none"}
                          onValueChange={(v) => {
                            if (v) {
                              setPerGameLocations((prev) => ({
                                ...prev,
                                [g.slug]: v,
                              }));
                            }
                          }}
                        >
                          <SelectTrigger className="h-7 w-48 text-xs">
                            <SelectValue placeholder="Choose location" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Unassigned</SelectItem>
                            {locations.map((loc) => (
                              <SelectItem key={loc.id} value={loc.id}>
                                {loc.path} ({loc.code})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            setCreateTargetGame(g.slug);
                            setNewLocName(`${g.name} Box 01`);
                            setShowCreateLocation(true);
                          }}
                        >
                          <Plus className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  {smartSuggestion && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/30 bg-background px-2.5 py-2 text-xs">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 font-medium text-foreground">
                          <Sparkles className="h-3.5 w-3.5 text-primary shrink-0" />
                          <span>
                            Suggested next:{" "}
                            <span className="font-semibold text-primary">
                              {smartSuggestion.suggestedName}
                            </span>
                          </span>
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          Based on previous location ({smartSuggestion.basisName})
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="xs"
                        variant={
                          smartSuggestion.existingLocation &&
                          selectedLocationId === smartSuggestion.existingLocation.id
                            ? "default"
                            : "secondary"
                        }
                        disabled={creatingLoc}
                        onClick={handleApplySmartSuggestion}
                      >
                        {creatingLoc && (
                          <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                        )}
                        {smartSuggestion.existingLocation
                          ? selectedLocationId === smartSuggestion.existingLocation.id
                            ? "Selected ✓"
                            : `Use ${smartSuggestion.suggestedName}`
                          : `Create & Use ${smartSuggestion.suggestedName}`}
                      </Button>
                    </div>
                  )}

                  {locations.length > 0 ? (
                    <Select
                      value={selectedLocationId}
                      onValueChange={(v) => {
                        if (v) setSelectedLocationId(v);
                      }}
                    >
                      <SelectTrigger className="h-8 text-xs w-full bg-background">
                        <SelectValue placeholder="Choose storage location" />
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
                      No storage locations created yet. Create your first location below (e.g.{" "}
                      <span className="font-mono">Box A 01</span>).
                    </p>
                  )}
                </>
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
