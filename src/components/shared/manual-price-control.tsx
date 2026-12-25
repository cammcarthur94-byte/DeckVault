"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  MANUAL_PRICE_BADGE,
  PRICE_UNAVAILABLE_LABEL,
  RESET_TO_MARKET_LABEL,
  formatMoney,
  getEffectivePrice,
  getManualPrice,
  validateManualPriceInput,
} from "@/lib/pricing/effective-price";

interface ManualPriceControlProps {
  target: "scan_item" | "inventory_item";
  itemId: string;
  manualPrice?: number | string | null;
  marketPrice?: number | string | null;
  legacyPrice?: number | string | null;
  currency?: string | null;
  compact?: boolean;
  onSaved?: () => Promise<void> | void;
}

/**
 * Inline price display with "Set Price", "Manual" badge, and
 * "Reset to Market Price". Validation runs here and on the API route.
 */
export function ManualPriceControl({
  target,
  itemId,
  manualPrice,
  marketPrice,
  legacyPrice,
  currency,
  compact = false,
  onSaved,
}: ManualPriceControlProps) {
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const item = {
    manual_price: manualPrice ?? null,
    market_price: marketPrice ?? null,
    estimated_market_value: target === "inventory_item" ? legacyPrice ?? null : null,
    market_price_snapshot: target === "scan_item" ? legacyPrice ?? null : null,
  };
  const effective = getEffectivePrice(item);
  const manual = getManualPrice(item) !== null;
  const displayCurrency = (currency || "USD").toUpperCase();

  async function submit(nextValue: number | null) {
    if (nextValue !== null) {
      const checked = validateManualPriceInput(nextValue);
      if (!checked.ok) {
        setError(checked.error);
        return;
      }
      nextValue = checked.price;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/pricing/override", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target,
          id: itemId,
          manual_price: nextValue,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof json.error === "string" ? json.error : "Could not save price.");
        return;
      }
      setEditing(false);
      setInput("");
      await onSaved?.();
    } catch {
      setError("Network error while saving price.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap items-center justify-end gap-1">
        {manual && (
          <Badge variant="secondary" className="text-[10px]" title="Manual price override">
            {MANUAL_PRICE_BADGE}
          </Badge>
        )}
        <span
          className={`whitespace-nowrap tabular-nums ${
            effective === null
              ? "text-[11px] text-muted-foreground"
              : compact
                ? "text-xs font-medium"
                : "text-xs font-semibold"
          }`}
          title={manual ? "Manual price override" : undefined}
        >
          {effective === null
            ? compact
              ? "—"
              : PRICE_UNAVAILABLE_LABEL
            : formatMoney(effective, displayCurrency)}
        </span>
        {!editing && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="h-5 px-1.5 text-[10px]"
            disabled={saving}
            onClick={() => {
              setEditing(true);
              setError(null);
              setInput(
                (getManualPrice(item) ?? effective) !== null
                  ? String(getManualPrice(item) ?? effective)
                  : ""
              );
            }}
          >
            Set Price
          </Button>
        )}
      </div>

      {editing && (
        <div className="flex flex-col items-end gap-1">
          <div className="flex items-center gap-1">
            <Input
              type="number"
              step="0.01"
              min="0.01"
              inputMode="decimal"
              aria-label="Manual price"
              placeholder="0.00"
              className="h-7 w-24 text-right text-xs"
              value={input}
              disabled={saving}
              onChange={(event) => {
                setInput(event.target.value);
                setError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  const checked = validateManualPriceInput(input);
                  if (checked.ok) void submit(checked.price);
                  else setError(checked.error);
                }
                if (event.key === "Escape") {
                  setEditing(false);
                  setError(null);
                }
              }}
            />
            <Button
              type="button"
              size="xs"
              disabled={saving}
              onClick={() => {
                const checked = validateManualPriceInput(input);
                if (!checked.ok) {
                  setError(checked.error);
                  return;
                }
                void submit(checked.price);
              }}
            >
              Save
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={saving}
              onClick={() => {
                setEditing(false);
                setError(null);
              }}
            >
              Cancel
            </Button>
          </div>
          {manual && (
            <Button
              type="button"
              size="xs"
              variant="link"
              className="h-5 px-0 text-[10px]"
              disabled={saving}
              onClick={() => void submit(null)}
            >
              {RESET_TO_MARKET_LABEL}
            </Button>
          )}
          {error && (
            <span className="max-w-[220px] break-words text-right text-[10px] text-destructive">
              {error}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
