"use client";

import { useState } from "react";
import { Loader2, MapPin, Pencil } from "lucide-react";
import type { InventoryLocationOption } from "@/components/scanning/types";
import { useToast } from "@/components/shared/toast-provider";
import { Button } from "@/components/ui/button";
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

interface BulkEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "edit" | "location";
  selectedIds: string[];
  locations: InventoryLocationOption[];
  onUpdated: () => void;
}

export function BulkEditDialog({
  open,
  onOpenChange,
  mode,
  selectedIds,
  locations,
  onUpdated,
}: BulkEditDialogProps) {
  const { notify } = useToast();
  const [condition, setCondition] = useState<string>("unchanged");
  const [finish, setFinish] = useState<string>("");
  const [language, setLanguage] = useState<string>("unchanged");
  const [rarity, setRarity] = useState<string>("");
  const [quantity, setQuantity] = useState<string>("");
  const [locationId, setLocationId] = useState<string>("unchanged");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (selectedIds.length === 0) return;

    const payload: Record<string, unknown> = { itemIds: selectedIds };
    const manualOverrides: Record<string, unknown> = {};

    if (mode === "edit") {
      if (condition !== "unchanged") payload.conditionOverride = condition;
      if (finish.trim()) payload.finishOverride = finish.trim();
      if (language !== "unchanged") payload.languageOverride = language;
      if (rarity.trim()) manualOverrides.rarity = rarity.trim();
      if (quantity.trim()) {
        const parsedQty = Number.parseInt(quantity.trim(), 10);
        if (!Number.isInteger(parsedQty) || parsedQty < 1 || parsedQty > 9999) {
          setError("Quantity must be a whole number between 1 and 9999.");
          return;
        }
        manualOverrides.quantity = parsedQty;
      }
    }

    if (locationId !== "unchanged") {
      payload.targetLocationId = locationId === "none" ? null : locationId;
    }

    if (Object.keys(manualOverrides).length > 0) {
      payload.manualOverrides = manualOverrides;
    }

    if (Object.keys(payload).length <= 1) {
      setError("Choose at least one field to update.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/scanning/items/bulk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Bulk update failed.");
        return;
      }
      notify({
        variant: "success",
        title:
          mode === "location"
            ? `Assigned location to ${selectedIds.length} card(s)`
            : `Updated ${selectedIds.length} selected card(s)`,
      });
      onUpdated();
      onOpenChange(false);
    } catch {
      setError("Network error while updating selected cards.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            {mode === "location" ? (
              <MapPin className="h-4 w-4 text-primary" />
            ) : (
              <Pencil className="h-4 w-4 text-primary" />
            )}
            {mode === "location"
              ? `Assign Location (${selectedIds.length} Selected)`
              : `Edit ${selectedIds.length} Selected Card${selectedIds.length === 1 ? "" : "s"}`}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {mode === "location"
              ? "Set the destination inventory location used when these cards are added to inventory."
              : "Leave any field blank or unchanged to preserve existing values. Catalog records remain intact."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSave} className="space-y-3 py-1">
          {mode === "edit" && (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    Condition
                  </label>
                  <Select
                    value={condition}
                    onValueChange={(v) => v && setCondition(v)}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="unchanged">No change</SelectItem>
                      <SelectItem value="near_mint">Near Mint</SelectItem>
                      <SelectItem value="lightly_played">
                        Lightly Played
                      </SelectItem>
                      <SelectItem value="moderately_played">
                        Moderately Played
                      </SelectItem>
                      <SelectItem value="heavily_played">
                        Heavily Played
                      </SelectItem>
                      <SelectItem value="damaged">Damaged</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    Language
                  </label>
                  <Select
                    value={language}
                    onValueChange={(v) => v && setLanguage(v)}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="unchanged">No change</SelectItem>
                      <SelectItem value="en">English (EN)</SelectItem>
                      <SelectItem value="ja">Japanese (JA)</SelectItem>
                      <SelectItem value="fr">French (FR)</SelectItem>
                      <SelectItem value="de">German (DE)</SelectItem>
                      <SelectItem value="es">Spanish (ES)</SelectItem>
                      <SelectItem value="it">Italian (IT)</SelectItem>
                      <SelectItem value="ko">Korean (KO)</SelectItem>
                      <SelectItem value="zh">Chinese (ZH)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    Finish
                  </label>
                  <Input
                    className="h-8 text-xs"
                    placeholder="e.g. Foil, Reverse Holo, Normal"
                    value={finish}
                    onChange={(e) => setFinish(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    Rarity
                  </label>
                  <Input
                    className="h-8 text-xs"
                    placeholder="e.g. Ultra Rare, Mythic"
                    value={rarity}
                    onChange={(e) => setRarity(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  Quantity per Scan
                </label>
                <Input
                  type="number"
                  min={1}
                  max={9999}
                  className="h-8 text-xs"
                  placeholder="Leave blank for no change"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                />
              </div>
            </>
          )}

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">
              Inventory Location
            </label>
            <Select
              value={locationId}
              onValueChange={(v) => v && setLocationId(v)}
            >
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="Choose location" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unchanged">No change</SelectItem>
                <SelectItem value="none">Unassigned</SelectItem>
                {locations.map((loc) => (
                  <SelectItem key={loc.id} value={loc.id}>
                    {loc.path} ({loc.code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {error && <p className="text-xs text-destructive">{error}</p>}

          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Apply Changes
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
