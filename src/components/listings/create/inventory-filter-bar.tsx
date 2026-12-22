"use client";

import { useState } from "react";
import {
  ArrowUpDown,
  ChevronDown,
  Filter,
  LayoutGrid,
  List,
  Search,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  formatConditionLabel,
  formatFinishLabel,
} from "@/components/listings/listing-types";
import {
  countActiveCreateFilters,
  DEFAULT_CREATE_LISTINGS_FILTERS,
  formatGameDisplayLabel,
  getConnectionDisplayTitle,
  type CreateInventoryFacets,
  type CreateListingsFilterState,
  type CreateListingsSortOption,
  type DateAddedFilterOption,
  type ListingStateFilterOption,
  type QuantityFilterOption,
} from "@/lib/listings/create-workflow";
import type { StudioMarketplaceConnection } from "@/lib/listings/readiness";
import { cn } from "@/lib/utils";

export type InventoryViewMode = "grid" | "table";

interface InventoryFilterBarProps {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  filters: CreateListingsFilterState;
  onFiltersChange: (next: CreateListingsFilterState) => void;
  onClearAllFilters: () => void;
  sort: CreateListingsSortOption;
  onSortChange: (sort: CreateListingsSortOption) => void;
  viewMode: InventoryViewMode;
  onViewModeChange: (mode: InventoryViewMode) => void;
  facets: CreateInventoryFacets;
  connections: StudioMarketplaceConnection[];
  selectedConnectionIds: string[];
  filteredCount: number;
  totalCount: number;
  searching: boolean;
}

const CONDITION_OPTIONS = [
  { value: "near_mint", label: "Near Mint" },
  { value: "lightly_played", label: "Lightly Played" },
  { value: "moderately_played", label: "Moderately Played" },
  { value: "heavily_played", label: "Heavily Played" },
  { value: "damaged", label: "Damaged" },
];

const SORT_OPTIONS: Array<{ value: CreateListingsSortOption; label: string }> = [
  { value: "newest", label: "Newest First" },
  { value: "oldest", label: "Oldest First" },
  { value: "name_asc", label: "Name A–Z" },
  { value: "name_desc", label: "Name Z–A" },
  { value: "price_asc", label: "Price Low–High" },
  { value: "price_desc", label: "Price High–Low" },
  { value: "qty_desc", label: "Quantity High–Low" },
  { value: "qty_asc", label: "Quantity Low–High" },
  { value: "set_asc", label: "Set" },
  { value: "collector_number", label: "Collector Number" },
  { value: "rarity", label: "Rarity" },
];

const QUANTITY_LABELS: Record<QuantityFilterOption, string> = {
  all: "All quantities",
  in_stock: "In stock (1+)",
  multiple: "Multiple copies (2+)",
  out_of_stock: "Out of stock (0)",
};

const LISTING_STATE_LABELS: Record<ListingStateFilterOption, string> = {
  all: "All statuses",
  unlisted: "Unlisted only",
  listed: "Listed",
  draft: "Drafts",
};

const DATE_ADDED_LABELS: Record<DateAddedFilterOption, string> = {
  all: "Any time",
  today: "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  "90d": "Last 90 days",
};

function toggleArrayValue(list: string[], value: string): string[] {
  return list.includes(value)
    ? list.filter((item) => item !== value)
    : [...list, value];
}

interface FilterChip {
  key: string;
  label: string;
  onRemove: () => void;
}

export function InventoryFilterBar({
  searchInput,
  onSearchInputChange,
  filters,
  onFiltersChange,
  onClearAllFilters,
  sort,
  onSortChange,
  viewMode,
  onViewModeChange,
  facets,
  connections,
  selectedConnectionIds,
  filteredCount,
  totalCount,
  searching,
}: InventoryFilterBarProps) {
  const [filtersOpen, setFiltersOpen] = useState(false);

  const activeFilterCount = countActiveCreateFilters(filters);

  const activeChips: FilterChip[] = [];

  for (const game of filters.games) {
    activeChips.push({
      key: `game:${game}`,
      label: `Game: ${formatGameDisplayLabel(game)}`,
      onRemove: () =>
        onFiltersChange({
          ...filters,
          games: filters.games.filter((g) => g !== game),
        }),
    });
  }
  for (const setName of filters.sets) {
    activeChips.push({
      key: `set:${setName}`,
      label: `Set: ${setName}`,
      onRemove: () =>
        onFiltersChange({
          ...filters,
          sets: filters.sets.filter((s) => s !== setName),
        }),
    });
  }
  for (const cond of filters.conditions) {
    activeChips.push({
      key: `cond:${cond}`,
      label: `Cond: ${formatConditionLabel(cond)}`,
      onRemove: () =>
        onFiltersChange({
          ...filters,
          conditions: filters.conditions.filter((c) => c !== cond),
        }),
    });
  }
  for (const rarity of filters.rarities) {
    activeChips.push({
      key: `rarity:${rarity}`,
      label: `Rarity: ${rarity}`,
      onRemove: () =>
        onFiltersChange({
          ...filters,
          rarities: filters.rarities.filter((r) => r !== rarity),
        }),
    });
  }
  for (const finish of filters.finishes) {
    activeChips.push({
      key: `finish:${finish}`,
      label: `Finish: ${formatFinishLabel(finish)}`,
      onRemove: () =>
        onFiltersChange({
          ...filters,
          finishes: filters.finishes.filter((f) => f !== finish),
        }),
    });
  }
  for (const lang of filters.languages) {
    activeChips.push({
      key: `lang:${lang}`,
      label: `Lang: ${lang.toUpperCase()}`,
      onRemove: () =>
        onFiltersChange({
          ...filters,
          languages: filters.languages.filter((l) => l !== lang),
        }),
    });
  }
  for (const locId of filters.locationIds) {
    const locName =
      locId === "unassigned"
        ? "Unassigned"
        : facets.locations.find((l) => l.id === locId)?.name ?? "Location";
    activeChips.push({
      key: `loc:${locId}`,
      label: `Location: ${locName}`,
      onRemove: () =>
        onFiltersChange({
          ...filters,
          locationIds: filters.locationIds.filter((l) => l !== locId),
        }),
    });
  }
  if (filters.minPrice.trim() !== "" || filters.maxPrice.trim() !== "") {
    const label =
      filters.minPrice && filters.maxPrice
        ? `Price: $${filters.minPrice}–$${filters.maxPrice}`
        : filters.minPrice
          ? `Price ≥ $${filters.minPrice}`
          : `Price ≤ $${filters.maxPrice}`;
    activeChips.push({
      key: "price",
      label,
      onRemove: () =>
        onFiltersChange({ ...filters, minPrice: "", maxPrice: "" }),
    });
  }
  if (filters.quantityFilter !== DEFAULT_CREATE_LISTINGS_FILTERS.quantityFilter) {
    activeChips.push({
      key: "qty",
      label: QUANTITY_LABELS[filters.quantityFilter],
      onRemove: () =>
        onFiltersChange({
          ...filters,
          quantityFilter: DEFAULT_CREATE_LISTINGS_FILTERS.quantityFilter,
        }),
    });
  }
  if (filters.listingState !== "all") {
    activeChips.push({
      key: "listingState",
      label: LISTING_STATE_LABELS[filters.listingState],
      onRemove: () => onFiltersChange({ ...filters, listingState: "all" }),
    });
  }
  if (filters.marketplaceFilter !== "all") {
    let label = "Marketplace filter";
    if (filters.marketplaceFilter === "unlisted_selected") {
      label = "Not listed on selected marketplaces";
    } else if (filters.marketplaceFilter.startsWith("listed:")) {
      const id = filters.marketplaceFilter.slice("listed:".length);
      const conn = connections.find((c) => c.id === id);
      label = `Listed on ${conn ? getConnectionDisplayTitle(conn, connections) : "marketplace"}`;
    } else if (filters.marketplaceFilter.startsWith("unlisted:")) {
      const id = filters.marketplaceFilter.slice("unlisted:".length);
      const conn = connections.find((c) => c.id === id);
      label = `Not listed on ${conn ? getConnectionDisplayTitle(conn, connections) : "marketplace"}`;
    }
    activeChips.push({
      key: "mpFilter",
      label,
      onRemove: () =>
        onFiltersChange({ ...filters, marketplaceFilter: "all" }),
    });
  }
  if (filters.dateAdded !== "all") {
    activeChips.push({
      key: "dateAdded",
      label: `Added: ${DATE_ADDED_LABELS[filters.dateAdded]}`,
      onRemove: () => onFiltersChange({ ...filters, dateAdded: "all" }),
    });
  }

  return (
    <div className="space-y-2.5 border-b px-4 py-3">
      {/* Top toolbar: Search + Filter toggle + Sort + View toggle */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={searchInput}
            onChange={(e) => onSearchInputChange(e.target.value)}
            placeholder="Search name, set, #, SKU, game, rarity, finish, language..."
            aria-label="Search inventory"
            className="h-9 pl-8 pr-8 text-xs sm:text-sm"
          />
          {searchInput.length > 0 && (
            <button
              type="button"
              onClick={() => onSearchInputChange("")}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant={filtersOpen || activeFilterCount > 0 ? "secondary" : "outline"}
            size="sm"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((v) => !v)}
            className="h-9 gap-1.5 px-2.5 text-xs"
          >
            <Filter className="h-3.5 w-3.5" />
            Filters
            {activeFilterCount > 0 && (
              <Badge
                variant="default"
                className="h-4 min-w-4 rounded-full px-1 text-[10px] tabular-nums"
              >
                {activeFilterCount}
              </Badge>
            )}
            <ChevronDown
              className={cn(
                "h-3.5 w-3.5 transition-transform",
                filtersOpen && "rotate-180"
              )}
            />
          </Button>

          <div className="relative flex items-center">
            <ArrowUpDown
              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground"
              aria-hidden="true"
            />
            <select
              value={sort}
              onChange={(e) =>
                onSortChange(e.target.value as CreateListingsSortOption)
              }
              aria-label="Sort inventory"
              className="h-9 rounded-lg border border-input bg-background pl-8 pr-2.5 text-xs font-medium outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div
            role="group"
            aria-label="Inventory view mode"
            className="inline-flex h-9 items-center rounded-lg border bg-muted/40 p-0.5"
          >
            <button
              type="button"
              onClick={() => onViewModeChange("grid")}
              aria-pressed={viewMode === "grid"}
              aria-label="Grid view"
              title="Grid view"
              className={cn(
                "inline-flex h-7.5 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors",
                viewMode === "grid"
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Grid</span>
            </button>
            <button
              type="button"
              onClick={() => onViewModeChange("table")}
              aria-pressed={viewMode === "table"}
              aria-label="Compact table view"
              title="Compact table view"
              className={cn(
                "inline-flex h-7.5 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors",
                viewMode === "table"
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <List className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Table</span>
            </button>
          </div>
        </div>
      </div>

      {/* Collapsible Advanced Filter Panel */}
      {filtersOpen && (
        <div className="space-y-3 rounded-lg border bg-muted/25 p-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {/* Game (multi-select pills) */}
            {facets.games.length > 0 && (
              <div className="space-y-1.5 sm:col-span-2 lg:col-span-3">
                <p className="text-[11px] font-medium text-muted-foreground">
                  Trading-Card Game
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {facets.games.map((game) => {
                    const active = filters.games.includes(game);
                    return (
                      <button
                        key={game}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          onFiltersChange({
                            ...filters,
                            games: toggleArrayValue(filters.games, game),
                          })
                        }
                        className={cn(
                          "rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
                          active
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-input bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                        )}
                      >
                        {formatGameDisplayLabel(game)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Condition (multi-select pills) */}
            <div className="space-y-1.5 sm:col-span-2 lg:col-span-3">
              <p className="text-[11px] font-medium text-muted-foreground">
                Condition
              </p>
              <div className="flex flex-wrap gap-1.5">
                {CONDITION_OPTIONS.map((cond) => {
                  const active = filters.conditions.includes(cond.value);
                  return (
                    <button
                      key={cond.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        onFiltersChange({
                          ...filters,
                          conditions: toggleArrayValue(
                            filters.conditions,
                            cond.value
                          ),
                        })
                      }
                      className={cn(
                        "rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
                        active
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-input bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                      )}
                    >
                      {cond.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Set */}
            <div className="space-y-1">
              <label
                htmlFor="filter-set"
                className="text-[11px] font-medium text-muted-foreground"
              >
                Set ({facets.sets.length})
              </label>
              <select
                id="filter-set"
                value=""
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) return;
                  onFiltersChange({
                    ...filters,
                    sets: toggleArrayValue(filters.sets, val),
                  });
                }}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring"
              >
                <option value="">
                  {filters.sets.length > 0
                    ? `${filters.sets.length} selected — add/toggle...`
                    : "All sets"}
                </option>
                {facets.sets.map((s) => (
                  <option key={s} value={s}>
                    {filters.sets.includes(s) ? `✓ ${s}` : s}
                  </option>
                ))}
              </select>
            </div>

            {/* Rarity */}
            <div className="space-y-1">
              <label
                htmlFor="filter-rarity"
                className="text-[11px] font-medium text-muted-foreground"
              >
                Rarity
              </label>
              <select
                id="filter-rarity"
                value=""
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) return;
                  onFiltersChange({
                    ...filters,
                    rarities: toggleArrayValue(filters.rarities, val),
                  });
                }}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring"
              >
                <option value="">
                  {filters.rarities.length > 0
                    ? `${filters.rarities.length} selected — add/toggle...`
                    : "All rarities"}
                </option>
                {facets.rarities.map((r) => (
                  <option key={r} value={r}>
                    {filters.rarities.includes(r) ? `✓ ${r}` : r}
                  </option>
                ))}
              </select>
            </div>

            {/* Finish */}
            <div className="space-y-1">
              <label
                htmlFor="filter-finish"
                className="text-[11px] font-medium text-muted-foreground"
              >
                Finish
              </label>
              <select
                id="filter-finish"
                value=""
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) return;
                  onFiltersChange({
                    ...filters,
                    finishes: toggleArrayValue(filters.finishes, val),
                  });
                }}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring"
              >
                <option value="">
                  {filters.finishes.length > 0
                    ? `${filters.finishes.length} selected — add/toggle...`
                    : "All finishes"}
                </option>
                {facets.finishes.map((f) => (
                  <option key={f} value={f}>
                    {filters.finishes.includes(f)
                      ? `✓ ${formatFinishLabel(f)}`
                      : formatFinishLabel(f)}
                  </option>
                ))}
              </select>
            </div>

            {/* Language */}
            <div className="space-y-1">
              <label
                htmlFor="filter-language"
                className="text-[11px] font-medium text-muted-foreground"
              >
                Language
              </label>
              <select
                id="filter-language"
                value=""
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) return;
                  onFiltersChange({
                    ...filters,
                    languages: toggleArrayValue(filters.languages, val),
                  });
                }}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring"
              >
                <option value="">
                  {filters.languages.length > 0
                    ? `${filters.languages.length} selected — add/toggle...`
                    : "All languages"}
                </option>
                {facets.languages.map((lang) => (
                  <option key={lang} value={lang}>
                    {filters.languages.includes(lang)
                      ? `✓ ${lang.toUpperCase()}`
                      : lang.toUpperCase()}
                  </option>
                ))}
              </select>
            </div>

            {/* Price Range */}
            <div className="space-y-1">
              <span className="text-[11px] font-medium text-muted-foreground">
                Price Range
              </span>
              <div className="flex items-center gap-1.5">
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step={0.5}
                  placeholder="Min $"
                  aria-label="Minimum price"
                  value={filters.minPrice}
                  onChange={(e) =>
                    onFiltersChange({ ...filters, minPrice: e.target.value })
                  }
                  className="h-8 text-xs tabular-nums"
                />
                <span className="text-xs text-muted-foreground">–</span>
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step={0.5}
                  placeholder="Max $"
                  aria-label="Maximum price"
                  value={filters.maxPrice}
                  onChange={(e) =>
                    onFiltersChange({ ...filters, maxPrice: e.target.value })
                  }
                  className="h-8 text-xs tabular-nums"
                />
              </div>
            </div>

            {/* Available Quantity */}
            <div className="space-y-1">
              <label
                htmlFor="filter-quantity"
                className="text-[11px] font-medium text-muted-foreground"
              >
                Available Quantity
              </label>
              <select
                id="filter-quantity"
                value={filters.quantityFilter}
                onChange={(e) =>
                  onFiltersChange({
                    ...filters,
                    quantityFilter: e.target.value as QuantityFilterOption,
                  })
                }
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring"
              >
                <option value="in_stock">In stock (1+)</option>
                <option value="multiple">Multiple copies (2+)</option>
                <option value="all">All quantities</option>
                <option value="out_of_stock">Out of stock (0)</option>
              </select>
            </div>

            {/* Inventory Location */}
            <div className="space-y-1">
              <label
                htmlFor="filter-location"
                className="text-[11px] font-medium text-muted-foreground"
              >
                Inventory Location
              </label>
              <select
                id="filter-location"
                value=""
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) return;
                  onFiltersChange({
                    ...filters,
                    locationIds: toggleArrayValue(filters.locationIds, val),
                  });
                }}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring"
              >
                <option value="">
                  {filters.locationIds.length > 0
                    ? `${filters.locationIds.length} selected — add/toggle...`
                    : "All locations"}
                </option>
                {facets.locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {filters.locationIds.includes(loc.id)
                      ? `✓ ${loc.name}`
                      : loc.name}
                  </option>
                ))}
                {facets.hasUnassignedLocation && (
                  <option value="unassigned">
                    {filters.locationIds.includes("unassigned")
                      ? "✓ Unassigned"
                      : "Unassigned"}
                  </option>
                )}
              </select>
            </div>

            {/* Listed / Unlisted */}
            <div className="space-y-1">
              <label
                htmlFor="filter-listing-state"
                className="text-[11px] font-medium text-muted-foreground"
              >
                Listing Status
              </label>
              <select
                id="filter-listing-state"
                value={filters.listingState}
                onChange={(e) =>
                  onFiltersChange({
                    ...filters,
                    listingState: e.target.value as ListingStateFilterOption,
                  })
                }
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring"
              >
                <option value="all">All statuses</option>
                <option value="unlisted">Unlisted only</option>
                <option value="listed">Listed</option>
                <option value="draft">Drafts</option>
              </select>
            </div>

            {/* Marketplace-specific listing status */}
            <div className="space-y-1">
              <label
                htmlFor="filter-marketplace-status"
                className="text-[11px] font-medium text-muted-foreground"
              >
                Marketplace Status
              </label>
              <select
                id="filter-marketplace-status"
                value={filters.marketplaceFilter}
                onChange={(e) =>
                  onFiltersChange({
                    ...filters,
                    marketplaceFilter: e.target.value,
                  })
                }
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring"
              >
                <option value="all">Any marketplace status</option>
                {selectedConnectionIds.length > 0 && (
                  <option value="unlisted_selected">
                    Not listed on selected marketplaces
                  </option>
                )}
                {connections.map((conn) => {
                  const title = getConnectionDisplayTitle(conn, connections);
                  return (
                    <optgroup key={conn.id} label={title}>
                      <option value={`unlisted:${conn.id}`}>
                        Not listed on {title}
                      </option>
                      <option value={`listed:${conn.id}`}>
                        Listed on {title}
                      </option>
                    </optgroup>
                  );
                })}
              </select>
            </div>

            {/* Date Added */}
            <div className="space-y-1">
              <label
                htmlFor="filter-date-added"
                className="text-[11px] font-medium text-muted-foreground"
              >
                Date Added
              </label>
              <select
                id="filter-date-added"
                value={filters.dateAdded}
                onChange={(e) =>
                  onFiltersChange({
                    ...filters,
                    dateAdded: e.target.value as DateAddedFilterOption,
                  })
                }
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring"
              >
                <option value="all">Any time</option>
                <option value="today">Last 24 hours</option>
                <option value="7d">Last 7 days</option>
                <option value="30d">Last 30 days</option>
                <option value="90d">Last 90 days</option>
              </select>
            </div>
          </div>

          {activeFilterCount > 0 && (
            <div className="flex justify-end border-t pt-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 text-xs text-muted-foreground hover:text-foreground"
                onClick={onClearAllFilters}
              >
                Clear All Filters
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Active filter chips + result count */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {searching
              ? "Searching inventory..."
              : `Showing ${filteredCount} of ${totalCount} card${totalCount === 1 ? "" : "s"}`}
          </span>
          {activeChips.map((chip) => (
            <span
              key={chip.key}
              className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-primary/8 px-2 py-0.5 text-[11px] font-medium text-primary"
            >
              <span className="max-w-[180px] truncate">{chip.label}</span>
              <button
                type="button"
                onClick={chip.onRemove}
                aria-label={`Remove filter ${chip.label}`}
                className="rounded-full p-0.5 hover:bg-primary/15"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          ))}
          {(activeChips.length > 0 || searchInput.trim() !== "") && (
            <button
              type="button"
              onClick={onClearAllFilters}
              className="text-[11px] font-medium text-muted-foreground hover:text-foreground hover:underline"
            >
              Clear all
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
