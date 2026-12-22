"use client";

import { useState } from "react";
import {
  AlertCircle,
  ExternalLink,
  Loader2,
  Pencil,
  RefreshCw,
  Save,
  Send,
  X,
} from "lucide-react";
import type { ListingRow } from "@/components/listings/listing-types";
import type { InventoryGroup, InventoryPublication } from "@/lib/listings/inventory-groups";
import type { EstimatedFeeResult } from "@/lib/marketplaces/fee-schedules";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ListingActionId } from "@/lib/listings/dashboard";
import { cn } from "@/lib/utils";

export interface MarketplaceListingRow {
  group: InventoryGroup;
  publication: InventoryPublication;
  listing: ListingRow;
}

interface MarketplaceListingsViewProps {
  rows: MarketplaceListingRow[];
  selectedIds: Set<string>;
  onToggleSelect: (inventoryItemId: string) => void;
  feeEstimateById: Map<string, EstimatedFeeResult>;
  syncingItemIds: Set<string>;
  busy: boolean;
  showFees: boolean;
  showProfit: boolean;
  onOpenDetails: (listingId: string) => void;
  onEdit: (listing: ListingRow) => void;
  onRowAction: (listing: ListingRow, action: ListingActionId) => void;
  onInlineUpdate: (
    listingId: string,
    patch: { listing_price?: number; quantity?: number }
  ) => Promise<boolean>;
  onSyncItem: (inventoryItemId: string) => void;
  onResetFilters: () => void;
  hasActiveFilters: boolean;
}

function formatMoney(value: number | null | undefined, currency: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency || "USD",
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency || "USD"} ${value.toFixed(2)}`;
  }
}

function listingStatusLabel(listing: ListingRow): {
  label: string;
  className: string;
} {
  const status = (listing.status || "unknown").toLowerCase();
  const hasError = Boolean(listing.last_error);
  if (hasError || status === "error" || status === "failed") {
    return {
      label: status === "active" ? "Sync issue" : "Needs attention",
      className: "border-destructive/40 bg-destructive/10 text-destructive",
    };
  }
  switch (status) {
    case "active":
      return {
        label: "Active",
        className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
      };
    case "draft":
    case "pending":
      return { label: "Draft", className: "border-border bg-muted/50 text-muted-foreground" };
    case "syncing":
      return { label: "Syncing", className: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300" };
    case "ended":
    case "sold_out":
      return { label: "Ended", className: "border-border bg-muted/50 text-muted-foreground" };
    default:
      return { label: status.replace(/_/g, " "), className: "border-border bg-muted/50 text-muted-foreground" };
  }
}

export function MarketplaceListingsView({
  rows,
  selectedIds,
  onToggleSelect,
  feeEstimateById,
  syncingItemIds,
  busy,
  showFees,
  showProfit,
  onOpenDetails,
  onEdit,
  onRowAction,
  onInlineUpdate,
  onSyncItem,
  onResetFilters,
  hasActiveFilters,
}: MarketplaceListingsViewProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [priceDraft, setPriceDraft] = useState("");
  const [qtyDraft, setQtyDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);

  function startEdit(listing: ListingRow) {
    setEditingId(listing.id);
    setPriceDraft(String(listing.listing_price ?? ""));
    setQtyDraft(String(listing.quantity ?? ""));
    setInlineError(null);
  }

  async function saveEdit(listing: ListingRow) {
    const price = Number(priceDraft);
    const qty = Number(qtyDraft);
    if (!Number.isFinite(price) || price < 0) {
      setInlineError("Price must be 0 or more.");
      return;
    }
    if (!Number.isFinite(qty) || qty < 0 || !Number.isInteger(qty)) {
      setInlineError("Quantity must be a whole number.");
      return;
    }
    setSaving(true);
    setInlineError(null);
    const ok = await onInlineUpdate(listing.id, { listing_price: price, quantity: qty });
    setSaving(false);
    if (ok) {
      setEditingId(null);
    } else {
      setInlineError("Could not save listing changes.");
    }
  }

  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-dashed bg-card p-8 text-center">
        <p className="text-sm font-medium">No marketplace listings in this view</p>
        <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
          Publish an inventory item or adjust the status, marketplace, and search filters to see
          individual marketplace listings here.
        </p>
        {hasActiveFilters && (
          <Button size="xs" variant="outline" className="mt-3" onClick={onResetFilters}>
            Reset Filters
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-lg border bg-card shadow-xs">
      {inlineError && (
        <p className="border-b bg-destructive/10 px-3 py-2 text-xs text-destructive">{inlineError}</p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px] text-xs">
          <thead className="border-b bg-muted/40 text-muted-foreground">
            <tr>
              <th className="w-9 px-3 py-2 text-left font-medium">
                <span className="sr-only">Select</span>
              </th>
              <th className="px-2.5 py-2 text-left font-medium">Card / Listing</th>
              <th className="px-2.5 py-2 text-left font-medium">Marketplace</th>
              <th className="px-2.5 py-2 text-left font-medium">Status</th>
              <th className="px-2.5 py-2 text-right font-medium">Price</th>
              <th className="px-2.5 py-2 text-right font-medium">Quantity</th>
              {showFees && <th className="px-2.5 py-2 text-right font-medium">Est. Fees</th>}
              {showProfit && <th className="px-2.5 py-2 text-right font-medium">Est. Profit</th>}
              <th className="px-2.5 py-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map(({ group, listing }) => {
              const inv = group.inventory;
              const conn = Array.isArray(listing.connection)
                ? listing.connection[0] ?? null
                : listing.connection;
              const provider = (conn?.provider || "unknown").toLowerCase();
              const account =
                conn?.shop_domain || conn?.account_identifier || group.accountGroups[0]?.displayLabel || "Connected account";
              const status = listingStatusLabel(listing);
              const feeEstimate = feeEstimateById.get(listing.id) ?? null;
              const isEditing = editingId === listing.id;
              const isSelected = selectedIds.has(group.inventoryItemId);
              const isSyncing =
                syncingItemIds.has(group.inventoryItemId) ||
                (group.publications.some((p) => p.listingId === listing.id) && busy);
              const canPublish =
                !["active", "syncing"].includes((listing.status || "").toLowerCase()) || Boolean(listing.last_error);
              const currency = listing.currency || inv.currency || "USD";

              return (
                <tr key={listing.id} className={cn("align-top hover:bg-muted/25", isSelected && "bg-primary/[0.03]")}>
                  <td className="px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => onToggleSelect(group.inventoryItemId)}
                      aria-label={`Select ${inv.card_name}`}
                      className="mt-0.5 h-3.5 w-3.5 accent-primary"
                    />
                  </td>
                  <td className="max-w-[260px] px-2.5 py-2.5">
                    <p className="truncate font-medium text-foreground">{inv.card_name}</p>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={listing.title}>
                      {listing.title}
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                      {listing.sku || inv.sku || "No SKU"}
                    </p>
                  </td>
                  <td className="px-2.5 py-2.5">
                    <Badge variant="outline" className="h-5 px-1.5 text-[10px] uppercase">
                      {provider}
                    </Badge>
                    <p className="mt-1 max-w-[150px] truncate text-[11px] text-muted-foreground" title={account}>
                      {account}
                    </p>
                  </td>
                  <td className="max-w-[180px] px-2.5 py-2.5">
                    <span
                      className={cn(
                        "inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-medium",
                        status.className
                      )}
                    >
                      {status.label}
                    </span>
                    {listing.last_error && (
                      <p
                        className="mt-1 line-clamp-2 text-[10px] leading-snug text-destructive"
                        title={listing.last_error}
                      >
                        <AlertCircle className="mr-0.5 inline h-3 w-3" />
                        {listing.last_error}
                      </p>
                    )}
                  </td>
                  <td className="px-2.5 py-2.5 text-right">
                    {isEditing ? (
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={priceDraft}
                        onChange={(e) => setPriceDraft(e.target.value)}
                        aria-label={`Listing price for ${inv.card_name}`}
                        className="h-7 w-20 rounded-md border bg-background px-1.5 text-right text-xs tabular-nums"
                      />
                    ) : (
                      <span className="tabular-nums">{formatMoney(Number(listing.listing_price), currency)}</span>
                    )}
                  </td>
                  <td className="px-2.5 py-2.5 text-right">
                    {isEditing ? (
                      <input
                        type="number"
                        min={0}
                        step="1"
                        value={qtyDraft}
                        onChange={(e) => setQtyDraft(e.target.value)}
                        aria-label={`Listing quantity for ${inv.card_name}`}
                        className="h-7 w-16 rounded-md border bg-background px-1.5 text-right text-xs tabular-nums"
                      />
                    ) : (
                      <span className="tabular-nums">{Number(listing.quantity ?? 0)}</span>
                    )}
                  </td>
                  {showFees && (
                    <td className="px-2.5 py-2.5 text-right tabular-nums">
                      {feeEstimate?.totalEstimatedFees !== null && feeEstimate?.totalEstimatedFees !== undefined
                        ? formatMoney(feeEstimate.totalEstimatedFees, currency)
                        : "—"}
                    </td>
                  )}
                  {showProfit && (
                    <td className="px-2.5 py-2.5 text-right tabular-nums">
                      {feeEstimate?.profit.estimatedProfit !== null && feeEstimate?.profit.estimatedProfit !== undefined
                        ? formatMoney(feeEstimate.profit.estimatedProfit, currency)
                        : "—"}
                    </td>
                  )}
                  <td className="px-2.5 py-2.5">
                    <div className="flex flex-wrap items-center justify-end gap-1">
                      {isEditing ? (
                        <>
                          <Button
                            type="button"
                            size="xs"
                            disabled={saving}
                            onClick={() => void saveEdit(listing)}
                            aria-label={`Save ${inv.card_name}`}
                          >
                            {saving ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Save className="h-3 w-3" />
                            )}
                            Save
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            disabled={saving}
                            onClick={() => setEditingId(null)}
                            aria-label="Cancel inline edit"
                          >
                            <X className="h-3 w-3" />
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => startEdit(listing)}
                          >
                            <Pencil className="h-3 w-3" />
                            Price/Qty
                          </Button>
                          {canPublish && (
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={busy}
                              onClick={() => onRowAction(listing, listing.last_error ? "retry" : "publish")}
                            >
                              <Send className="h-3 w-3" />
                              {listing.last_error ? "Retry" : "Publish"}
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            disabled={busy || isSyncing}
                            onClick={() => onSyncItem(group.inventoryItemId)}
                            aria-label={`Sync ${inv.card_name}`}
                            title="Sync listing"
                          >
                            {isSyncing ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <RefreshCw className="h-3 w-3" />
                            )}
                          </Button>
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button type="button" size="xs" variant="ghost" aria-label="More listing actions">
                                  ⋯
                                </Button>
                              }
                            />
                            <DropdownMenuContent align="end" className="w-40">
                              <DropdownMenuItem onClick={() => onOpenDetails(listing.id)}>
                                <ExternalLink className="h-3.5 w-3.5" />
                                Details
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => onEdit(listing)}>
                                <Pencil className="h-3.5 w-3.5" />
                                Edit Title
                              </DropdownMenuItem>
                              {(listing.status || "").toLowerCase() === "active" && (
                                <DropdownMenuItem
                                  className="text-destructive"
                                  onClick={() => {
                                    if (window.confirm("End this external listing? This stops the marketplace listing but keeps your inventory.")) {
                                      onRowAction(listing, "end");
                                    }
                                  }}
                                >
                                  End Listing
                                </DropdownMenuItem>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
