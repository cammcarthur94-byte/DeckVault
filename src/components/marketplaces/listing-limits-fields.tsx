"use client";

import { Gauge } from "lucide-react";
import type {
  ListingLimitStatus,
  ListingLimits,
} from "@/lib/marketplaces/listing-limits";
import {
  LISTING_LIMIT_WINDOWS,
  normalizeListingLimit,
} from "@/lib/marketplaces/listing-limits";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

interface ListingLimitsFieldsProps {
  limits: ListingLimits;
  onChange: (next: ListingLimits) => void;
  status?: ListingLimitStatus | null;
  disabled?: boolean;
  idPrefix?: string;
  showUsage?: boolean;
  className?: string;
}

export function ListingLimitsFields({
  limits,
  onChange,
  status,
  disabled,
  idPrefix = "listing-limit",
  showUsage = true,
  className,
}: ListingLimitsFieldsProps) {
  return (
    <div className={cn("grid gap-3 sm:grid-cols-3", className)}>
      {LISTING_LIMIT_WINDOWS.map((window) => {
        const limit = limits[window.key];
        const used = status?.usage[window.key] ?? 0;
        const remaining = status?.remaining[window.key] ?? null;
        const percent =
          limit !== null && limit > 0
            ? Math.min(100, Math.round((used / limit) * 100))
            : 0;
        const exhausted = limit !== null && remaining === 0;

        return (
          <div
            key={window.key}
            className={cn(
              "space-y-2 rounded-lg border bg-card p-3",
              exhausted && "border-destructive/40 bg-destructive/5"
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <Label
                htmlFor={`${idPrefix}-${window.key}`}
                className="flex items-center gap-1.5 text-xs font-medium"
              >
                <Gauge className="h-3.5 w-3.5 text-muted-foreground" />
                {window.label}
              </Label>
              {status && (
                <span
                  className={cn(
                    "text-[10px] font-medium tabular-nums",
                    exhausted
                      ? "text-destructive"
                      : "text-muted-foreground"
                  )}
                >
                  {limit === null
                    ? "No limit"
                    : exhausted
                      ? "Limit reached"
                      : `${remaining} left`}
                </span>
              )}
            </div>
            <Input
              id={`${idPrefix}-${window.key}`}
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              disabled={disabled}
              placeholder="No limit"
              className="h-8 text-xs tabular-nums"
              value={limit ?? ""}
              onChange={(e) => {
                const value =
                  e.target.value === ""
                    ? null
                    : normalizeListingLimit(e.target.value);
                onChange({ ...limits, [window.key]: value });
              }}
            />
            {showUsage && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                  <span>
                    {used} sent {window.shortLabel === "day" ? "today" : `this ${window.shortLabel}`}
                  </span>
                  {limit !== null && <span>{limit} max</span>}
                </div>
                {status && limit !== null && (
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all",
                        exhausted
                          ? "bg-destructive"
                          : percent >= 80
                            ? "bg-amber-500"
                            : "bg-primary"
                      )}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                )}
                <p className="text-[10px] text-muted-foreground">
                  {window.helper}
                </p>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
