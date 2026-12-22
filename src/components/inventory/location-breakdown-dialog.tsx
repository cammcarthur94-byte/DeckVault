"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  Combine,
  Loader2,
  MapPin,
  Plus,
  Split,
  Trash2,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Input } from "@/components/ui/input";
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

interface ItemLocationAllocation {
  location_id: string | null;
  quantity: number;
  location: { id: string; name: string; code: string; path: string } | null;
}

export interface LocationManagedItem {
  id: string;
  sku: string;
  card_name: string;
  set_name: string | null;
  card_number: string | null;
  quantity: number;
  location_id: string | null;
  location: { id: string; name: string; code: string; path: string } | null;
  location_allocations?: ItemLocationAllocation[];
}

interface LocationBreakdownDialogProps {
  item: LocationManagedItem | null;
  locations: LocationOption[];
  onClose: () => void;
  onUpdated: () => void | Promise<void>;
}

type Mode = "transfer" | "split" | "consolidate";

export function LocationBreakdownDialog({
  item,
  locations,
  onClose,
  onUpdated,
}: LocationBreakdownDialogProps) {
  const currentLines = useMemo(() => {
    if (!item) return [];
    const allocs = (item.location_allocations ?? []).filter((a) => a.quantity > 0);
    if (allocs.length > 0) {
      return allocs.map((a) => ({
        locationId: a.location_id,
        code: a.location?.code ?? (a.location_id ? "Location" : "Unassigned"),
        path: a.location?.path ?? (a.location_id ? "" : "Unassigned"),
        quantity: a.quantity,
      }));
    }
    if (item.quantity > 0) {
      return [
        {
          locationId: item.location_id,
          code: item.location?.code ?? (item.location_id ? "Location" : "Unassigned"),
          path: item.location?.path ?? (item.location_id ? "" : "Unassigned"),
          quantity: item.quantity,
        },
      ];
    }
    return [];
  }, [item]);

  const [mode, setMode] = useState<Mode>("transfer");
  const [fromLoc, setFromLoc] = useState<string>(
    currentLines[0]?.locationId ?? "unassigned"
  );
  const [toLoc, setToLoc] = useState<string>(locations[0]?.id ?? "unassigned");
  const [transferQty, setTransferQty] = useState("1");
  const [splitRows, setSplitRows] = useState<
    Array<{ locationId: string; quantity: string }>
  >(() =>
    currentLines.length > 0
      ? currentLines.map((line) => ({
          locationId: line.locationId ?? "unassigned",
          quantity: String(line.quantity),
        }))
      : [{ locationId: locations[0]?.id ?? "unassigned", quantity: String(item?.quantity ?? 0) }]
  );
  const [consolidateLoc, setConsolidateLoc] = useState<string>(
    locations[0]?.id ?? "unassigned"
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const locationItems = useMemo(
    () => ({
      unassigned: "Unassigned",
      ...Object.fromEntries(locations.map((l) => [l.id, `${l.code} — ${l.path}`])),
    }),
    [locations]
  );

  const splitTotal = splitRows.reduce(
    (sum, r) => sum + Math.max(0, Math.floor(Number(r.quantity) || 0)),
    0
  );
  const totalQty = item?.quantity ?? 0;

  async function handleSubmit() {
    if (!item || busy) return;
    setBusy(true);
    setError(null);

    try {
      let body: Record<string, unknown>;
      if (mode === "transfer") {
        const qty = Math.floor(Number(transferQty) || 0);
        if (qty < 1) {
          setError("Enter a valid quantity of at least 1.");
          setBusy(false);
          return;
        }
        body = {
          action: "transfer",
          fromLocationId: fromLoc === "unassigned" ? null : fromLoc,
          toLocationId: toLoc === "unassigned" ? null : toLoc,
          quantity: qty,
        };
      } else if (mode === "split") {
        if (splitTotal !== totalQty) {
          setError(
            `Split quantities (${splitTotal}) must equal total stock (${totalQty}).`
          );
          setBusy(false);
          return;
        }
        body = {
          action: "split",
          allocations: splitRows.map((row) => ({
            locationId: row.locationId === "unassigned" ? null : row.locationId,
            quantity: Math.max(0, Math.floor(Number(row.quantity) || 0)),
          })),
        };
      } else {
        body = {
          action: "consolidate",
          toLocationId: consolidateLoc === "unassigned" ? null : consolidateLoc,
        };
      }

      const res = await fetch(`/api/inventory/${item.id}/locations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Could not update storage locations.");
        return;
      }
      await onUpdated();
      onClose();
    } catch {
      setError("Network error while updating storage locations.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={Boolean(item)} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-primary" />
            Storage Locations
          </DialogTitle>
          <DialogDescription>
            {item
              ? `${item.card_name}${item.card_number ? ` #${item.card_number}` : ""} · Total Stock: ${item.quantity}`
              : ""}
          </DialogDescription>
        </DialogHeader>

        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        {/* Current Visual Location Breakdown */}
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Current Breakdown
          </p>
          {currentLines.length === 0 ? (
            <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
              No stock currently on hand.
            </p>
          ) : (
            <div className="space-y-1.5">
              {currentLines.map((line, idx) => {
                const pct =
                  totalQty > 0 ? Math.round((line.quantity / totalQty) * 100) : 0;
                return (
                  <div
                    key={`${line.locationId ?? "unassigned"}-${idx}`}
                    className="rounded-lg border bg-muted/20 p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {line.code}
                        </Badge>
                        {line.path && line.path !== line.code && (
                          <span className="truncate text-muted-foreground">
                            {line.path}
                          </span>
                        )}
                      </div>
                      <span className="font-semibold tabular-nums">
                        {line.quantity} ({pct}%)
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary/70 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Mode Selector */}
        <div className="grid grid-cols-3 gap-1.5 rounded-lg border bg-muted/30 p-1">
          <button
            type="button"
            onClick={() => {
              setMode("transfer");
              setError(null);
            }}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors",
              mode === "transfer"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
            Transfer
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("split");
              setError(null);
            }}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors",
              mode === "split"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <Split className="h-3.5 w-3.5" />
            Split
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("consolidate");
              setError(null);
            }}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors",
              mode === "consolidate"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <Combine className="h-3.5 w-3.5" />
            Combine All
          </button>
        </div>

        {/* Mode Forms */}
        {mode === "transfer" && (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">From location</Label>
              <Select
                items={Object.fromEntries(
                  currentLines.map((l) => [
                    l.locationId ?? "unassigned",
                    `${l.code} (${l.quantity} available)`,
                  ])
                )}
                value={fromLoc}
                onValueChange={(v) => v && setFromLoc(v)}
              >
                <SelectTrigger className="h-9 w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {currentLines.map((l) => (
                    <SelectItem
                      key={l.locationId ?? "unassigned"}
                      value={l.locationId ?? "unassigned"}
                    >
                      {l.code} ({l.quantity} available)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2 space-y-1">
                <Label className="text-xs">To location</Label>
                <Select
                  items={locationItems}
                  value={toLoc}
                  onValueChange={(v) => v && setToLoc(v)}
                >
                  <SelectTrigger className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unassigned">Unassigned</SelectItem>
                    {locations.map((loc) => (
                      <SelectItem key={loc.id} value={loc.id}>
                        {loc.code} — {loc.path}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Quantity</Label>
                <Input
                  type="number"
                  min={1}
                  max={totalQty}
                  className="h-9 text-xs"
                  value={transferQty}
                  onChange={(e) => setTransferQty(e.target.value)}
                />
              </div>
            </div>
          </div>
        )}

        {mode === "split" && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                Allocate all {totalQty} unit(s) across storage locations:
              </span>
              <span
                className={cn(
                  "font-semibold tabular-nums",
                  splitTotal === totalQty
                    ? "text-emerald-600"
                    : "text-amber-600"
                )}
              >
                {splitTotal} / {totalQty}
              </span>
            </div>
            <div className="space-y-2">
              {splitRows.map((row, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <div className="flex-1">
                    <Select
                      items={locationItems}
                      value={row.locationId}
                      onValueChange={(v) => {
                        if (!v) return;
                        setSplitRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, locationId: v } : r))
                        );
                      }}
                    >
                      <SelectTrigger className="h-8 w-full text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="unassigned">Unassigned</SelectItem>
                        {locations.map((loc) => (
                          <SelectItem key={loc.id} value={loc.id}>
                            {loc.code} — {loc.path}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Input
                    type="number"
                    min={0}
                    max={totalQty}
                    className="h-8 w-20 text-xs tabular-nums"
                    value={row.quantity}
                    onChange={(e) =>
                      setSplitRows((prev) =>
                        prev.map((r, i) =>
                          i === idx ? { ...r, quantity: e.target.value } : r
                        )
                      )
                    }
                  />
                  {splitRows.length > 1 && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
                      onClick={() =>
                        setSplitRows((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() =>
                setSplitRows((prev) => [
                  ...prev,
                  {
                    locationId: locations[0]?.id ?? "unassigned",
                    quantity: String(Math.max(0, totalQty - splitTotal)),
                  },
                ])
              }
            >
              <Plus className="mr-1 h-3 w-3" />
              Add Location
            </Button>
          </div>
        )}

        {mode === "consolidate" && (
          <div className="space-y-2">
            <Label className="text-xs">Move all {totalQty} unit(s) into:</Label>
            <Select
              items={locationItems}
              value={consolidateLoc}
              onValueChange={(v) => v && setConsolidateLoc(v)}
            >
              <SelectTrigger className="h-9 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unassigned">Unassigned</SelectItem>
                {locations.map((loc) => (
                  <SelectItem key={loc.id} value={loc.id}>
                    {loc.code} — {loc.path}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void handleSubmit()} disabled={busy}>
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Save Locations
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
