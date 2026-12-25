"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  ExternalLink,
  Loader2,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Send,
  X,
} from "lucide-react";
import type { ListingRow } from "@/components/listings/listing-types";
import type { InventoryGroup, InventoryPublication } from "@/lib/listings/inventory-groups";
import type { EstimatedFeeResult } from "@/lib/marketplaces/fee-schedules";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ClearFiltersButton,
  SortableHeader,
  TableColumnsMenu,
  TablePagination,
  useSortableRows,
  useTablePrefs,
  type TableColumnDef,
} from "@/components/shared/data-table";
import { Card, CardContent } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ListingActionId } from "@/lib/listings/dashboard";
import { formatCurrencyValue } from "@/lib/pricing/currency";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmationDialog } from "@/components/shared/confirmation-dialog";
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
  return formatCurrencyValue(value, currency || "USD");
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
  const [endTarget, setEndTarget] = useState<ListingRow | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "active" | "draft" | "ended" | "attention"
  >("all");
  const [page, setPage] = useState(1);

  const columns = useMemo<TableColumnDef[]>(() => {
    const base: TableColumnDef[] = [
      { id: "card", label: "Card / Listing", locked: true },
      { id: "marketplace", label: "Marketplace" },
      { id: "status", label: "Status" },
      { id: "price", label: "Price" },
      { id: "quantity", label: "Quantity" },
    ];
    if (showFees) base.push({ id: "fees", label: "Est. Fees" });
    if (showProfit) base.push({ id: "profit", label: "Est. Profit" });
    return base;
  }, [showFees, showProfit]);

  const prefs = useTablePrefs("marketplace-listings", columns, {
    defaultPageSize: 25,
  });

  function statusBucket(listing: ListingRow): "active" | "draft" | "ended" | "attention" {
    const status = (listing.status || "unknown").toLowerCase();
    if (listing.last_error || status === "error" || status === "failed") return "attention";
    if (status === "active" || status === "syncing") return "active";
    if (status === "ended" || status === "sold_out") return "ended";
    return "draft";
  }

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(({ group, listing }) => {
      if (statusFilter !== "all" && statusBucket(listing) !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const inv = group.inventory;
      const conn = Array.isArray(listing.connection)
        ? listing.connection[0] ?? null
        : listing.connection;
      const haystack = [
        inv.card_name,
        listing.title,
        listing.sku || inv.sku || "",
        conn?.provider ?? "",
        conn?.shop_domain || conn?.account_identifier || group.accountGroups[0]?.displayLabel || "",
        listing.status ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [rows, search, statusFilter]);

  const accessors = useMemo(
    () => ({
      card: ({ group, listing }: MarketplaceListingRow) =>
        `${group.inventory.card_name} ${listing.sku || group.inventory.sku || ""}`,
      marketplace: ({ group, listing }: MarketplaceListingRow) => {
        const conn = Array.isArray(listing.connection)
          ? listing.connection[0] ?? null
          : listing.connection;
        return `${conn?.provider ?? ""} ${conn?.shop_domain || conn?.account_identifier || group.accountGroups[0]?.displayLabel || ""}`;
      },
      status: ({ listing }: MarketplaceListingRow) =>
        listingStatusLabel(listing).label,
      price: ({ listing }: MarketplaceListingRow) =>
        Number(listing.listing_price ?? 0),
      quantity: ({ listing }: MarketplaceListingRow) =>
        Number(listing.quantity ?? 0),
      fees: ({ listing }: MarketplaceListingRow) =>
        feeEstimateById.get(listing.id)?.totalEstimatedFees ?? null,
      profit: ({ listing }: MarketplaceListingRow) =>
        feeEstimateById.get(listing.id)?.profit.estimatedProfit ?? null,
    }),
    [feeEstimateById]
  );

  const { sortedRows, sortKey, sortDirection, toggleSort } =
    useSortableRows<MarketplaceListingRow>(filteredRows, accessors);
  const pageCount = Math.max(1, Math.ceil(sortedRows.length / prefs.pageSize));
  const safePage = Math.min(page, pageCount);
  const pagedRows = sortedRows.slice(
    (safePage - 1) * prefs.pageSize,
    safePage * prefs.pageSize
  );
  const rowPad = prefs.density === "compact" ? "py-1.5" : "py-2.5";
  const visibleColumnCount =
    1 +
    columns.filter((col) => prefs.isVisible(col.id)).length +
    1;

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
      <Card className="shadow-xs">
        <CardContent className="py-2">
          <EmptyState
            compact
            icon={<Send className="h-4 w-4" />}
            title="No marketplace listings in this view"
            description="Publish an inventory item or adjust the status, marketplace, and search filters to see individual marketplace listings here."
            action={
              hasActiveFilters ? (
                <Button size="xs" variant="outline" onClick={onResetFilters}>
                  Reset Filters
                </Button>
              ) : undefined
            }
          />
        </CardContent>
      </Card>
    );
  }

  const hasLocalFilters = Boolean(search.trim()) || statusFilter !== "all";
  const statusChips: Array<{ value: typeof statusFilter; label: string }> = [
    { value: "all", label: "All" },
    { value: "active", label: "Active" },
    { value: "draft", label: "Draft" },
    { value: "attention", label: "Needs attention" },
    { value: "ended", label: "Ended" },
  ];

  return (
    <div className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-xs">
      <div className="flex flex-col gap-2 border-b px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between print:hidden">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search card, SKU, account…"
            aria-label="Search marketplace listings"
            className="h-8 pl-8 pr-7 text-xs"
          />
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setPage(1);
              }}
              aria-label="Clear listing search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {statusChips.map((chip) => {
            const active = statusFilter === chip.value;
            return (
              <button
                key={chip.value}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setStatusFilter(chip.value);
                  setPage(1);
                }}
                className={cn(
                  "h-7 rounded-full border px-2.5 text-[11px] font-medium transition-colors duration-150",
                  active
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
              >
                {chip.label}
              </button>
            );
          })}
          <ClearFiltersButton
            show={hasLocalFilters}
            onClick={() => {
              setSearch("");
              setStatusFilter("all");
              setPage(1);
            }}
          />
          <TableColumnsMenu columns={columns} prefs={prefs} />
        </div>
      </div>
      {inlineError && (
        <p className="border-b bg-destructive/10 px-3 py-2 text-xs text-destructive">{inlineError}</p>
      )}
      <div className="table-scroll max-h-[680px] overflow-y-auto">
        <table className="w-full min-w-[980px] text-xs">
          <thead className="sticky top-0 z-10 border-b bg-muted/95 text-[11px] text-muted-foreground backdrop-blur">
            <tr>
              <th className="w-9 px-3 py-2 text-left font-medium">
                <span className="sr-only">Select</span>
              </th>
              {prefs.isVisible("card") && (
                <SortableHeader label="Card / Listing" columnKey="card" sortKey={sortKey} sortDirection={sortDirection} onSort={toggleSort} />
              )}
              {prefs.isVisible("marketplace") && (
                <SortableHeader label="Marketplace" columnKey="marketplace" sortKey={sortKey} sortDirection={sortDirection} onSort={toggleSort} />
              )}
              {prefs.isVisible("status") && (
                <SortableHeader label="Status" columnKey="status" sortKey={sortKey} sortDirection={sortDirection} onSort={toggleSort} />
              )}
              {prefs.isVisible("price") && (
                <SortableHeader label="Price" columnKey="price" sortKey={sortKey} sortDirection={sortDirection} onSort={toggleSort} align="right" />
              )}
              {prefs.isVisible("quantity") && (
                <SortableHeader label="Quantity" columnKey="quantity" sortKey={sortKey} sortDirection={sortDirection} onSort={toggleSort} align="right" />
              )}
              {showFees && prefs.isVisible("fees") && (
                <SortableHeader label="Est. Fees" columnKey="fees" sortKey={sortKey} sortDirection={sortDirection} onSort={toggleSort} align="right" />
              )}
              {showProfit && prefs.isVisible("profit") && (
                <SortableHeader label="Est. Profit" columnKey="profit" sortKey={sortKey} sortDirection={sortDirection} onSort={toggleSort} align="right" />
              )}
              <th className="px-2.5 py-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {pagedRows.length === 0 ? (
              <tr>
                <td colSpan={visibleColumnCount} className="px-3 py-10 text-center text-muted-foreground">
                  <p className="text-sm font-semibold text-foreground">No listings match</p>
                  <p className="mt-1 text-xs">Adjust the search or status filter, or clear the filters.</p>
                </td>
              </tr>
            ) : pagedRows.map(({ group, listing }) => {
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
                <tr key={listing.id} className={cn("table-row-hover align-top hover:bg-muted/30", isSelected && "bg-primary/[0.03]")}>
                  <td className={`px-3 ${rowPad}`}>
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => onToggleSelect(group.inventoryItemId)}
                      aria-label={`Select ${inv.card_name}`}
                      className="mt-0.5 h-3.5 w-3.5 accent-primary"
                    />
                  </td>
                  {prefs.isVisible("card") && (
                  <td className={`max-w-[260px] px-3 ${rowPad}`}>
                    <p className="break-words font-medium text-foreground" title={inv.card_name}>{inv.card_name}</p>
                    <p className="mt-0.5 break-words text-[11px] text-muted-foreground" title={listing.title}>
                      {listing.title}
                    </p>
                    <p className="mt-0.5 break-all font-mono text-[10px] text-muted-foreground">
                      {listing.sku || inv.sku || "No SKU"}
                    </p>
                  </td>
                  )}
                  {prefs.isVisible("marketplace") && (
                  <td className={`px-3 ${rowPad}`}>
                    <Badge variant="outline" className="h-5 px-1.5 text-[10px] uppercase">
                      {provider}
                    </Badge>
                    <p className="mt-1 max-w-[150px] break-words text-[11px] text-muted-foreground" title={account}>
                      {account}
                    </p>
                  </td>
                  )}
                  {prefs.isVisible("status") && (
                  <td className={`max-w-[180px] px-3 ${rowPad}`}>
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
                  )}
                  {prefs.isVisible("price") && (
                  <td className={`whitespace-nowrap px-3 ${rowPad} text-right`}>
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
                  )}
                  {prefs.isVisible("quantity") && (
                  <td className={`whitespace-nowrap px-3 ${rowPad} text-right`}>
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
                  )}
                  {showFees && prefs.isVisible("fees") && (
                    <td className={`whitespace-nowrap px-3 ${rowPad} text-right tabular-nums`}>
                      {feeEstimate?.totalEstimatedFees !== null && feeEstimate?.totalEstimatedFees !== undefined
                        ? formatMoney(feeEstimate.totalEstimatedFees, currency)
                        : "—"}
                    </td>
                  )}
                  {showProfit && prefs.isVisible("profit") && (
                    <td className={`whitespace-nowrap px-3 ${rowPad} text-right tabular-nums`}>
                      {feeEstimate?.profit.estimatedProfit !== null && feeEstimate?.profit.estimatedProfit !== undefined
                        ? formatMoney(feeEstimate.profit.estimatedProfit, currency)
                        : "—"}
                    </td>
                  )}
                  <td className={`px-3 ${rowPad}`}>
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
                                  onClick={() => setEndTarget(listing)}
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
      {sortedRows.length > prefs.pageSize && (
        <TablePagination
          page={safePage}
          pageCount={pageCount}
          pageSize={prefs.pageSize}
          total={sortedRows.length}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            prefs.setPageSize(size);
            setPage(1);
          }}
        />
      )}
      <ConfirmationDialog
        open={endTarget !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setEndTarget(null);
        }}
        title="End external listing?"
        description={
          endTarget
            ? `End "${endTarget.title || endTarget.sku || "this listing"}"? This stops the marketplace listing but keeps your inventory.`
            : "This stops the marketplace listing but keeps your inventory."
        }
        confirmLabel="End listing"
        destructive
        onConfirm={() => {
          const target = endTarget;
          setEndTarget(null);
          if (target) onRowAction(target, "end");
        }}
      />
    </div>
  );
}
