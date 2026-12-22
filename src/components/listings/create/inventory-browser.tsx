"use client";

import { Check, Layers, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ListingCardImage } from "@/components/listings/listing-card-image";
import {
  formatConditionLabel,
  formatFinishLabel,
} from "@/components/listings/listing-types";
import {
  formatGameDisplayLabel,
  getActiveListingConnectionIds,
  getAvailableQuantity,
  getConnectionDisplayTitle,
  getDraftListingConnectionIds,
  resolveCreateItemImageUrls,
} from "@/lib/listings/create-workflow";
import type {
  ExistingListingRef,
  StudioInventoryItem,
  StudioMarketplaceConnection,
} from "@/lib/listings/readiness";
import { formatCurrencyAmount } from "@/lib/marketplaces/fee-schedules";
import type { InventoryViewMode } from "@/components/listings/create/inventory-filter-bar";
import { cn } from "@/lib/utils";

interface InventoryBrowserProps {
  items: StudioInventoryItem[];
  viewMode: InventoryViewMode;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  selectedItemIds: Set<string>;
  onToggleItem: (item: StudioInventoryItem) => void;
  onSelectAllVisible: () => void;
  onDeselectAllVisible: () => void;
  allVisibleEligibleSelected: boolean;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  connections: StudioMarketplaceConnection[];
  existingListings: ExistingListingRef[];
  getEffectivePrice: (item: StudioInventoryItem) => number;
  hasCustomPrice: (itemId: string) => boolean;
  baseCurrency: string;
}

function getMarketplaceStatusSummary(
  item: StudioInventoryItem,
  connections: StudioMarketplaceConnection[],
  existingListings: ExistingListingRef[]
): { kind: "listed" | "draft" | "unlisted"; label: string } {
  const activeIds = getActiveListingConnectionIds(item.id, existingListings);
  if (activeIds.size > 0) {
    const names = connections
      .filter((c) => activeIds.has(c.id))
      .map((c) => getConnectionDisplayTitle(c, connections));
    return {
      kind: "listed",
      label: names.length > 0 ? `Listed: ${names.join(", ")}` : "Listed",
    };
  }
  const draftIds = getDraftListingConnectionIds(item.id, existingListings);
  if (draftIds.size > 0 || item.listing_status === "draft") {
    const names = connections
      .filter((c) => draftIds.has(c.id))
      .map((c) => getConnectionDisplayTitle(c, connections));
    return {
      kind: "draft",
      label: names.length > 0 ? `Draft: ${names.join(", ")}` : "Draft",
    };
  }
  if (
    item.listing_status === "listed" ||
    item.listing_status === "partially_listed"
  ) {
    return { kind: "listed", label: "Listed" };
  }
  return { kind: "unlisted", label: "Unlisted" };
}

export function InventoryBrowserSkeleton({
  viewMode,
}: {
  viewMode: InventoryViewMode;
}) {
  if (viewMode === "table") {
    return (
      <div className="divide-y">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} className="flex items-center gap-3 px-4 py-2.5">
            <div className="h-4 w-4 animate-pulse rounded bg-muted" />
            <div className="h-11 w-8 animate-pulse rounded bg-muted" />
            <div className="flex-1 space-y-1.5">
              <div className="h-3.5 w-44 animate-pulse rounded bg-muted" />
              <div className="h-3 w-32 animate-pulse rounded bg-muted" />
            </div>
            <div className="h-4 w-16 animate-pulse rounded bg-muted" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 2xl:grid-cols-3">
      {Array.from({ length: 6 }).map((_, idx) => (
        <div
          key={idx}
          className="flex items-start gap-2.5 rounded-lg border p-2.5"
        >
          <div className="h-[78px] w-[56px] shrink-0 animate-pulse rounded-md bg-muted" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3.5 w-3/4 animate-pulse rounded bg-muted" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
            <div className="flex gap-1.5">
              <div className="h-4 w-14 animate-pulse rounded bg-muted" />
              <div className="h-4 w-12 animate-pulse rounded bg-muted" />
            </div>
            <div className="h-3.5 w-20 animate-pulse rounded bg-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function InventoryBrowser({
  items,
  viewMode,
  loading,
  loadingMore,
  hasMore,
  onLoadMore,
  selectedItemIds,
  onToggleItem,
  onSelectAllVisible,
  onDeselectAllVisible,
  allVisibleEligibleSelected,
  hasActiveFilters,
  onResetFilters,
  connections,
  existingListings,
  getEffectivePrice,
  hasCustomPrice,
  baseCurrency,
}: InventoryBrowserProps) {
  if (loading) {
    return <InventoryBrowserSkeleton viewMode={viewMode} />;
  }

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted">
          <Layers className="h-5 w-5 text-muted-foreground/70" />
        </div>
        <p className="text-sm font-medium">No inventory cards match</p>
        <p className="max-w-sm text-xs text-muted-foreground">
          {hasActiveFilters
            ? "Try adjusting your search or clearing one or more active filters."
            : "Add cards to your inventory first, then come back to list them."}
        </p>
        {hasActiveFilters && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-1 h-8 text-xs"
            onClick={onResetFilters}
          >
            Reset search &amp; filters
          </Button>
        )}
      </div>
    );
  }

  return (
    <div>
      {viewMode === "grid" ? (
        <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 2xl:grid-cols-3">
          {items.map((item) => {
            const selected = selectedItemIds.has(item.id);
            const available = getAvailableQuantity(item);
            const price = getEffectivePrice(item);
            const custom = hasCustomPrice(item.id);
            const status = getMarketplaceStatusSummary(
              item,
              connections,
              existingListings
            );
            const imageUrls = resolveCreateItemImageUrls(item);

            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={selected}
                onClick={() => onToggleItem(item)}
                disabled={available <= 0}
                className={cn(
                  "group relative flex w-full items-start gap-2.5 rounded-lg border p-2.5 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-55",
                  selected
                    ? "border-primary bg-primary/[0.06] ring-1 ring-primary/25"
                    : "border-border bg-background hover:border-primary/40 hover:bg-muted/35"
                )}
              >
                <div className="relative shrink-0">
                  <ListingCardImage
                    urls={imageUrls}
                    alt={item.card_name}
                    className="h-[82px] w-[58px] rounded-md"
                  />
                  <span
                    aria-hidden="true"
                    className={cn(
                      "absolute -right-1.5 -top-1.5 flex h-4.5 w-4.5 items-center justify-center rounded-full border-2 border-card transition-colors",
                      selected
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-muted-foreground/35 bg-background text-transparent group-hover:border-primary/60"
                    )}
                  >
                    <Check className="h-2.5 w-2.5" />
                  </span>
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-start justify-between gap-1.5">
                    <p className="line-clamp-1 text-xs font-semibold leading-snug sm:text-[13px]">
                      {item.card_name}
                    </p>
                    <span className="shrink-0 text-xs font-semibold tabular-nums">
                      {price > 0
                        ? formatCurrencyAmount(
                            price,
                            item.currency || baseCurrency
                          )
                        : "Set price"}
                    </span>
                  </div>

                  <p className="truncate text-[11px] text-muted-foreground">
                    <span className="font-medium text-foreground/80">
                      {formatGameDisplayLabel(item.game_slug)}
                    </span>
                    {" · "}
                    {item.set_name || "Unknown set"}
                    {item.card_number ? ` #${item.card_number}` : ""}
                  </p>

                  <div className="flex flex-wrap items-center gap-1">
                    <Badge
                      variant="secondary"
                      className="h-4.5 px-1.5 text-[10px] font-medium"
                    >
                      {formatConditionLabel(item.condition)}
                    </Badge>
                    <Badge
                      variant="outline"
                      className="h-4.5 px-1.5 text-[10px] font-medium"
                    >
                      {formatFinishLabel(item.finish)}
                    </Badge>
                    <Badge
                      variant="outline"
                      className={cn(
                        "h-4.5 px-1.5 text-[10px] font-medium tabular-nums",
                        available <= 0 && "border-destructive/40 text-destructive"
                      )}
                    >
                      {available > 0 ? `Avail ${available}` : "Out of stock"}
                    </Badge>
                  </div>

                  <div className="flex items-center justify-between gap-1.5 pt-0.5">
                    <span
                      className={cn(
                        "truncate text-[10px] font-medium",
                        status.kind === "listed"
                          ? "text-amber-700 dark:text-amber-300"
                          : status.kind === "draft"
                            ? "text-sky-700 dark:text-sky-300"
                            : "text-muted-foreground"
                      )}
                    >
                      {status.label}
                    </span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {custom ? "Custom price" : "Suggested"}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b bg-muted/35 text-[11px] font-medium text-muted-foreground">
                <th className="w-9 px-3 py-2">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={allVisibleEligibleSelected}
                    aria-label={
                      allVisibleEligibleSelected
                        ? "Deselect all visible eligible cards"
                        : "Select all visible eligible cards"
                    }
                    onClick={
                      allVisibleEligibleSelected
                        ? onDeselectAllVisible
                        : onSelectAllVisible
                    }
                    className={cn(
                      "flex h-4 w-4 items-center justify-center rounded border transition-colors",
                      allVisibleEligibleSelected
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-muted-foreground/40 bg-background text-transparent hover:border-primary"
                    )}
                  >
                    <Check className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-2 py-2">Card</th>
                <th className="hidden px-2 py-2 md:table-cell">Game / Set</th>
                <th className="hidden px-2 py-2 sm:table-cell">Cond / Finish</th>
                <th className="px-2 py-2 text-right">Avail</th>
                <th className="px-2 py-2 text-right">Price</th>
                <th className="hidden px-3 py-2 lg:table-cell">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((item) => {
                const selected = selectedItemIds.has(item.id);
                const available = getAvailableQuantity(item);
                const price = getEffectivePrice(item);
                const status = getMarketplaceStatusSummary(
                  item,
                  connections,
                  existingListings
                );
                const imageUrls = resolveCreateItemImageUrls(item);

                return (
                  <tr
                    key={item.id}
                    onClick={() => {
                      if (available > 0) onToggleItem(item);
                    }}
                    className={cn(
                      "transition-colors",
                      available > 0
                        ? "cursor-pointer"
                        : "cursor-not-allowed opacity-55",
                      selected
                        ? "bg-primary/[0.06] hover:bg-primary/[0.09]"
                        : "hover:bg-muted/40"
                    )}
                  >
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={selected}
                        aria-label={`Select ${item.card_name}`}
                        disabled={available <= 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleItem(item);
                        }}
                        className={cn(
                          "flex h-4 w-4 items-center justify-center rounded border transition-colors",
                          selected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-muted-foreground/40 bg-background text-transparent hover:border-primary"
                        )}
                      >
                        <Check className="h-3 w-3" />
                      </button>
                    </td>
                    <td className="px-2 py-2">
                      <div className="flex items-center gap-2.5">
                        <ListingCardImage
                          urls={imageUrls}
                          alt={item.card_name}
                          className="h-11 w-8 shrink-0 rounded"
                        />
                        <div className="min-w-0">
                          <p className="max-w-[200px] truncate font-semibold text-foreground sm:max-w-[260px]">
                            {item.card_name}
                          </p>
                          <p className="truncate text-[11px] text-muted-foreground md:hidden">
                            {formatGameDisplayLabel(item.game_slug)}
                            {item.set_name ? ` · ${item.set_name}` : ""}
                            {item.card_number ? ` #${item.card_number}` : ""}
                          </p>
                          <p className="hidden truncate text-[10px] text-muted-foreground md:block">
                            {item.sku}
                            {item.card_number ? ` · #${item.card_number}` : ""}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="hidden px-2 py-2 md:table-cell">
                      <p className="max-w-[180px] truncate font-medium">
                        {item.set_name || "Unknown set"}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {formatGameDisplayLabel(item.game_slug)}
                      </p>
                    </td>
                    <td className="hidden px-2 py-2 sm:table-cell">
                      <p className="font-medium">
                        {formatConditionLabel(item.condition)}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {formatFinishLabel(item.finish)}
                      </p>
                    </td>
                    <td className="px-2 py-2 text-right font-medium tabular-nums">
                      {available > 0 ? (
                        available
                      ) : (
                        <span className="text-destructive">0</span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-right font-semibold tabular-nums">
                      {price > 0
                        ? formatCurrencyAmount(
                            price,
                            item.currency || baseCurrency
                          )
                        : "Set"}
                    </td>
                    <td className="hidden px-3 py-2 lg:table-cell">
                      <Badge
                        variant="outline"
                        className={cn(
                          "h-5 max-w-[160px] truncate px-1.5 text-[10px] font-medium",
                          status.kind === "listed"
                            ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                            : status.kind === "draft"
                              ? "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                              : "text-muted-foreground"
                        )}
                      >
                        {status.label}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {hasMore && (
        <div className="flex justify-center border-t p-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={onLoadMore}
            disabled={loadingMore}
          >
            {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {loadingMore ? "Loading more cards..." : "Load more inventory"}
          </Button>
        </div>
      )}
    </div>
  );
}
