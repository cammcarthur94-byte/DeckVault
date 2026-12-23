"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, PencilLine, Tag } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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

interface LocationOption {
  id: string;
  code: string;
  path: string;
}

interface BulkEditDialogProps {
  open: boolean;
  itemIds: string[];
  listedCount: number;
  locations: LocationOption[];
  onClose: () => void;
  onApplied: (updatedCount: number) => void | Promise<void>;
}

const CONDITION_OPTIONS: Record<string, string> = {
  unchanged: "Keep existing condition",
  near_mint: "Near Mint",
  lightly_played: "Lightly Played",
  moderately_played: "Moderately Played",
  heavily_played: "Heavily Played",
  damaged: "Damaged",
};

const REVIEW_OPTIONS: Record<string, string> = {
  unchanged: "Keep existing review status",
  mark: "Mark for review",
  clear: "Clear review flag",
};

export function BulkEditDialog({
  open,
  itemIds,
  listedCount,
  locations,
  onClose,
  onApplied,
}: BulkEditDialogProps) {
  const [locationChoice, setLocationChoice] = useState("unchanged");
  const [conditionChoice, setConditionChoice] = useState("unchanged");
  const [costInput, setCostInput] = useState("");
  const [clearCost, setClearCost] = useState(false);
  const [listingPriceInput, setListingPriceInput] = useState("");
  const [clearListingPrice, setClearListingPrice] = useState(false);
  const [marketValueInput, setMarketValueInput] = useState("");
  const [clearMarketValue, setClearMarketValue] = useState(false);
  const [tagsInput, setTagsInput] = useState("");
  const [tagMode, setTagMode] = useState<"add" | "replace">("add");
  const [reviewChoice, setReviewChoice] = useState("unchanged");
  const [confirmedGuard, setConfirmedGuard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const locationItems = useMemo(
    () => ({
      unchanged: "Keep existing location",
      unassigned: "Clear location (Unassigned)",
      ...Object.fromEntries(locations.map((l) => [l.id, `${l.code} — ${l.path}`])),
    }),
    [locations]
  );

  const parsedTags = useMemo(
    () =>
      tagsInput
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t.length > 0),
    [tagsInput]
  );

  const affectsIdentityOrListings =
    conditionChoice !== "unchanged" ||
    (listedCount > 0 && locationChoice !== "unchanged");

  const hasChanges =
    locationChoice !== "unchanged" ||
    conditionChoice !== "unchanged" ||
    clearCost ||
    costInput.trim() !== "" ||
    clearListingPrice ||
    listingPriceInput.trim() !== "" ||
    clearMarketValue ||
    marketValueInput.trim() !== "" ||
    parsedTags.length > 0 ||
    reviewChoice !== "unchanged";

  async function handleSubmit() {
    if (!hasChanges || busy) return;
    if (affectsIdentityOrListings && !confirmedGuard) {
      setError("Please confirm the warning before applying changes.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = { itemIds };
      if (locationChoice !== "unchanged") {
        payload.targetLocationId =
          locationChoice === "unassigned" ? null : locationChoice;
      }
      if (conditionChoice !== "unchanged") {
        payload.condition = conditionChoice;
        payload.confirmedIdentityChange = true;
      }
      if (clearCost) {
        payload.acquisitionCost = null;
      } else if (costInput.trim() !== "") {
        const num = Number(costInput);
        if (!Number.isFinite(num) || num < 0) {
          setError("Enter a valid non-negative acquisition cost.");
          setBusy(false);
          return;
        }
        payload.acquisitionCost = num;
      }
      if (clearListingPrice) {
        payload.listingPrice = null;
      } else if (listingPriceInput.trim() !== "") {
        const num = Number(listingPriceInput);
        if (!Number.isFinite(num) || num < 0) {
          setError("Enter a valid non-negative listing price.");
          setBusy(false);
          return;
        }
        payload.listingPrice = num;
      }
      if (clearMarketValue) {
        payload.estimatedMarketValue = null;
      } else if (marketValueInput.trim() !== "") {
        const num = Number(marketValueInput);
        if (!Number.isFinite(num) || num < 0) {
          setError("Enter a valid non-negative market value.");
          setBusy(false);
          return;
        }
        payload.estimatedMarketValue = num;
      }
      if (parsedTags.length > 0) {
        payload.tags = parsedTags;
        payload.tagMode = tagMode;
      }
      if (reviewChoice === "mark") payload.needsReview = true;
      else if (reviewChoice === "clear") payload.needsReview = false;

      const res = await fetch("/api/inventory/bulk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Bulk edit failed.");
        return;
      }
      await onApplied(Number(json.updatedCount ?? itemIds.length));
      onClose();
    } catch {
      setError("Network error while applying bulk edit.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PencilLine className="h-4 w-4 text-primary" />
            Bulk Edit {itemIds.length} Inventory Record
            {itemIds.length === 1 ? "" : "s"}
          </DialogTitle>
          <DialogDescription>
            Leave any field unchanged to preserve its existing value. Changes are
            recorded in each item&apos;s activity history.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        <div className="space-y-3.5 text-xs">
          {/* Storage Location / Code */}
          <div className="space-y-1">
            <Label className="text-xs">Storage Location / Physical Code</Label>
            <Select
              items={locationItems}
              value={locationChoice}
              onValueChange={(v) => v && setLocationChoice(v)}
            >
              <SelectTrigger className="h-9 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unchanged">Keep existing location</SelectItem>
                <SelectItem value="unassigned">
                  Clear location (Unassigned)
                </SelectItem>
                {locations.map((loc) => (
                  <SelectItem key={loc.id} value={loc.id}>
                    {loc.code} — {loc.path}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Condition */}
          <div className="space-y-1">
            <Label className="text-xs">Condition</Label>
            <Select
              items={CONDITION_OPTIONS}
              value={conditionChoice}
              onValueChange={(v) => {
                if (v) {
                  setConditionChoice(v);
                  setConfirmedGuard(false);
                }
              }}
            >
              <SelectTrigger className="h-9 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(CONDITION_OPTIONS).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Acquisition Cost */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label htmlFor="bulk-cost-input" className="text-xs">
                Acquisition Cost (per card)
              </Label>
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground">
                <input
                  type="checkbox"
                  checked={clearCost}
                  onChange={(e) => {
                    setClearCost(e.target.checked);
                    if (e.target.checked) setCostInput("");
                  }}
                />
                Clear cost basis
              </label>
            </div>
            <Input
              id="bulk-cost-input"
              type="number"
              min="0"
              step="0.01"
              disabled={clearCost}
              placeholder="Leave blank to keep existing cost"
              className="h-9 text-xs"
              value={costInput}
              onChange={(e) => setCostInput(e.target.value)}
            />
          </div>

          {/* Listing Price */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label htmlFor="bulk-listing-price-input" className="text-xs">
                Listing Price (manual)
              </Label>
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground">
                <input
                  type="checkbox"
                  checked={clearListingPrice}
                  onChange={(e) => {
                    setClearListingPrice(e.target.checked);
                    if (e.target.checked) setListingPriceInput("");
                  }}
                />
                Clear listing price
              </label>
            </div>
            <Input
              id="bulk-listing-price-input"
              type="number"
              min="0"
              step="0.01"
              disabled={clearListingPrice}
              placeholder="Leave blank to keep existing listing price"
              className="h-9 text-xs"
              value={listingPriceInput}
              onChange={(e) => setListingPriceInput(e.target.value)}
            />
          </div>

          {/* Market Value */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label htmlFor="bulk-market-value-input" className="text-xs">
                Market Value
              </Label>
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground">
                <input
                  type="checkbox"
                  checked={clearMarketValue}
                  onChange={(e) => {
                    setClearMarketValue(e.target.checked);
                    if (e.target.checked) setMarketValueInput("");
                  }}
                />
                Clear market value
              </label>
            </div>
            <Input
              id="bulk-market-value-input"
              type="number"
              min="0"
              step="0.01"
              disabled={clearMarketValue}
              placeholder="Leave blank to keep existing market value"
              className="h-9 text-xs"
              value={marketValueInput}
              onChange={(e) => setMarketValueInput(e.target.value)}
            />
          </div>

          {/* Inventory Tags */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label
                htmlFor="bulk-tags-input"
                className="flex items-center gap-1 text-xs"
              >
                <Tag className="h-3 w-3" />
                Inventory Tags
              </Label>
              <div className="flex items-center gap-2 text-[11px]">
                <label className="flex cursor-pointer items-center gap-1">
                  <input
                    type="radio"
                    name="bulk-tag-mode"
                    checked={tagMode === "add"}
                    onChange={() => setTagMode("add")}
                  />
                  Add to existing
                </label>
                <label className="flex cursor-pointer items-center gap-1">
                  <input
                    type="radio"
                    name="bulk-tag-mode"
                    checked={tagMode === "replace"}
                    onChange={() => setTagMode("replace")}
                  />
                  Replace
                </label>
              </div>
            </div>
            <Input
              id="bulk-tags-input"
              placeholder="Comma-separated, e.g. high-value, showcase, binder-pull"
              className="h-9 text-xs"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
            />
          </div>

          {/* Review Flag */}
          <div className="space-y-1">
            <Label className="text-xs">Review Flag</Label>
            <Select
              items={REVIEW_OPTIONS}
              value={reviewChoice}
              onValueChange={(v) => v && setReviewChoice(v)}
            >
              <SelectTrigger className="h-9 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(REVIEW_OPTIONS).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Confirmation guard for identity / marketplace-linked changes */}
          {affectsIdentityOrListings && (
            <Alert className="border-amber-500/40 bg-amber-500/10">
              <AlertTriangle className="h-4 w-4 text-amber-700 dark:text-amber-300" />
              <AlertTitle className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                Confirmation required
              </AlertTitle>
              <AlertDescription className="space-y-2 text-xs text-amber-900/90 dark:text-amber-200/90">
                <p>
                  {conditionChoice !== "unchanged"
                    ? "Changing card condition modifies card identity and may affect duplicate matching or active marketplace listings."
                    : `${listedCount} selected card(s) have active marketplace listings.`}
                </p>
                <label className="flex cursor-pointer items-start gap-2 font-medium text-foreground">
                  <input
                    type="checkbox"
                    className="mt-0.5 accent-primary"
                    checked={confirmedGuard}
                    onChange={(e) => setConfirmedGuard(e.target.checked)}
                  />
                  I understand and want to apply these changes to {itemIds.length}{" "}
                  record(s).
                </label>
              </AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={
              !hasChanges ||
              busy ||
              (affectsIdentityOrListings && !confirmedGuard)
            }
          >
            {busy ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="mr-1.5 h-4 w-4" />
            )}
            Apply Bulk Edit
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
