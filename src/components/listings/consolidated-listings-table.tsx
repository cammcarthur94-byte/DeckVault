"use client";

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ChevronDown,
  ExternalLink,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TableEmptyRow } from "@/components/shared/table-empty-row";
import {
  TablePagination,
  useTablePrefs,
  type TableColumnDef,
} from "@/components/shared/data-table";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import { ListingCardImage } from "@/components/listings/listing-card-image";
import {
  CardImageLightbox,
  type CardLightboxImage,
} from "@/components/shared/card-image-lightbox";
import {
  calculateMarketplaceEstimatedFees,
  formatCurrencyAmount,
} from "@/lib/marketplaces/fee-schedules";
import {
  resolveExternalListingUrl,
  type ListingActionId,
  type ListingColumnId,
} from "@/lib/listings/dashboard";
import {
  asProvider,
  formatConditionLabel,
  formatFinishLabel,
  getProviderDisplayName,
  unwrapSingle,
  type ListingRow,
} from "@/components/listings/listing-types";
import type {
  InventoryConflictSnapshot,
  InventoryGroup,
  InventoryGroupStatus,
  InventoryListingSnapshot,
  InventoryPublication,
  InventoryPublicationStatus,
  MarketplaceAccountGroup,
  MarketplaceAccountStatus,
} from "@/lib/listings/inventory-groups";
import { cn } from "@/lib/utils";
import type { IssueConnectionOption } from "@/components/listings/listing-issue-sheet";

type FeeEstimate = ReturnType<typeof calculateMarketplaceEstimatedFees>;

interface ConsolidatedListingsTableProps {
  groups: InventoryGroup[];
  allGroupCount: number;
  connections: IssueConnectionOption[];
  conflicts: InventoryConflictSnapshot[];
  visibleColumns: ListingColumnId[];
  feeEstimateById: Map<string, FeeEstimate>;
  selectedIds: Set<string>;
  onToggleSelect: (inventoryItemId: string) => void;
  onToggleSelectAll: () => void;
  syncingItemIds: Set<string>;
  busy: boolean;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  onOpenDetails: (listingId: string) => void;
  onRowAction: (listing: ListingRow, action: ListingActionId) => void;
  onEdit: (listing: ListingRow) => void;
  onDeleteListing: (listingId: string) => Promise<void>;
  onOpenBreakdown: (listing: ListingRow) => void;
  onInventoryQuantitySave: (
    inventoryItemId: string,
    quantity: number
  ) => Promise<void>;
  onSyncItem: (inventoryItemId: string) => Promise<void>;
  onOpenIssue: (group: InventoryGroup) => void;
}

const GROUP_STATUS_LABEL: Record<InventoryGroupStatus, string> = {
  active: "Active",
  draft: "Draft",
  sold_out: "Sold Out",
  syncing: "Syncing",
  sync_failed: "Needs Attention",
  needs_attention: "Needs Attention",
  ended: "Ended",
  unlisted: "Not Listed",
};

const ACCOUNT_STATUS_LABEL: Record<MarketplaceAccountStatus, string> = {
  active: "Active",
  syncing: "Syncing",
  needs_attention: "Needs Attention",
  draft: "Draft",
  ended: "Ended",
};

const PUBLICATION_STATUS_LABEL: Record<InventoryPublicationStatus, string> = {
  active: "Active",
  draft: "Draft",
  syncing: "Syncing",
  sync_failed: "Needs Attention",
  needs_attention: "Needs Attention",
  ended: "Ended",
};

function statusBadgeClass(status: InventoryGroupStatus): string {
  switch (status) {
    case "active":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
    case "syncing":
      return "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300";
    case "sold_out":
      return "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300";
    case "sync_failed":
    case "needs_attention":
      return "border-destructive/40 bg-destructive/10 text-destructive";
    default:
      return "border-muted-foreground/25 bg-muted/60 text-muted-foreground";
  }
}

function accountDotClass(status: MarketplaceAccountStatus): string {
  switch (status) {
    case "active":
      return "bg-emerald-500";
    case "syncing":
      return "bg-blue-500 animate-pulse";
    case "needs_attention":
      return "bg-destructive";
    default:
      return "bg-muted-foreground/60";
  }
}

function formatSyncTime(value: string | null | undefined): string {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Never";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function resolvePublicationUrl(
  pub: InventoryPublication,
  connections: Array<{
    id: string;
    provider: string;
    shop_domain?: string | null;
  }>
): string | null {
  const provider = (pub.provider || "").toLowerCase();
  const listing = pub.listing;
  if (provider === "ebay") {
    return resolveExternalListingUrl(
      "ebay",
      listing.external_listing_id || listing.external_offer_id
    );
  }
  if (provider === "shopify") {
    const meta = (listing.metadata ?? {}) as Record<string, unknown>;
    const handle =
      typeof meta.handle === "string"
        ? meta.handle
        : typeof meta.productHandle === "string"
          ? meta.productHandle
          : typeof meta.shopifyHandle === "string"
            ? meta.shopifyHandle
            : null;
    const conn = unwrapSingle(listing.connection);
    const domain =
      conn?.shop_domain ||
      connections.find((c) => c.id === listing.connection_id)?.shop_domain;
    if (handle && domain) return `https://${domain}/products/${handle}`;
  }
  return null;
}

function publicationDisplayId(listing: InventoryListingSnapshot): string {
  return (
    listing.external_listing_id ||
    listing.external_offer_id ||
    listing.external_product_id ||
    "—"
  );
}

function GroupThumbnail({
  group,
  size = "sm",
}: {
  group: InventoryGroup;
  size?: "sm" | "md";
}) {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const inv = group.inventory;
  const scannedImg = inv.image_url ?? null;
  const catalogImg = unwrapSingle(inv.card_catalog)?.image_url ?? null;
  const meta = (group.primaryListing?.metadata ?? {}) as Record<
    string,
    unknown
  >;
  const metaImg =
    typeof meta.imageUrl === "string"
      ? meta.imageUrl
      : typeof meta.image_url === "string"
        ? meta.image_url
        : null;
  const primaryUrl = scannedImg || catalogImg || metaImg || null;
  const dims = size === "md" ? "h-14 w-10" : "h-12 w-9";
  const urls = Array.from(
    new Set(
      [primaryUrl, scannedImg, catalogImg].filter((url): url is string =>
        Boolean(url)
      )
    )
  );
  const lightboxImages: CardLightboxImage[] = [];
  if (scannedImg) {
    lightboxImages.push({
      src: scannedImg,
      label:
        catalogImg && catalogImg !== scannedImg ? "Scanned Front" : "Card Image",
      alt: inv.card_name,
    });
  }
  if (catalogImg && catalogImg !== scannedImg) {
    lightboxImages.push({
      src: catalogImg,
      label: scannedImg ? "Catalog Reference" : "Card Image",
      alt: inv.card_name,
    });
  }
  if (!scannedImg && !catalogImg && metaImg) {
    lightboxImages.push({
      src: metaImg,
      label: "Card Image",
      alt: inv.card_name,
    });
  }

  if (urls.length === 0) {
    return (
      <ListingCardImage
        urls={[]}
        alt={inv.card_name}
        className={cn("shrink-0 rounded-md", dims)}
      />
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setLightboxOpen(true);
        }}
        className={cn(
          "group/thumb relative shrink-0 cursor-zoom-in overflow-hidden rounded-md shadow-2xs transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          dims
        )}
        aria-label={`Enlarge card image for ${inv.card_name}`}
        title="Click to enlarge"
      >
        <ListingCardImage
          urls={urls}
          alt={inv.card_name}
          className="h-full w-full rounded-md"
        />
      </button>
      {lightboxOpen && lightboxImages.length > 0 && (
        <CardImageLightbox
          open={lightboxOpen}
          onOpenChange={setLightboxOpen}
          images={lightboxImages}
          title={inv.card_name}
          subtitle={[
            inv.set_name,
            inv.card_number ? `#${inv.card_number}` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        />
      )}
    </>
  );
}

function QuantityEditor({
  group,
  busy,
  onSave,
}: {
  group: InventoryGroup;
  busy: boolean;
  onSave: (quantity: number) => Promise<void>;
}) {
  const [value, setValue] = useState(String(group.numbers.onHandQuantity));
  const [saving, setSaving] = useState(false);
  const parsed = Math.max(0, Math.floor(Number(value) || 0));
  const disabled = busy || saving || parsed === group.numbers.onHandQuantity;

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (disabled) return;
        setSaving(true);
        try {
          await onSave(parsed);
        } finally {
          setSaving(false);
        }
      }}
    >
      <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span>On-hand:</span>
        <Input
          type="number"
          min={Math.max(0, group.numbers.reservedQuantity)}
          step={1}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="h-7 w-20 text-xs tabular-nums"
          aria-label={`On-hand quantity for ${group.inventory.card_name}`}
        />
      </label>
      <Button
        type="submit"
        size="xs"
        variant="outline"
        disabled={disabled}
        className="h-7"
      >
        {saving ? (
          <Loader2 className="mr-1 h-3 w-3 animate-spin" />
        ) : (
          <Save className="mr-1 h-3 w-3" />
        )}
        Update Stock
      </Button>
    </form>
  );
}

function ExpandedMarketplacePanel({
  group,
  feeEstimateById,
  connections,
  openConflicts,
  syncing,
  busy,
  onOpenDetails,
  onRowAction,
  onEdit,
  onRequestDelete,
  onOpenBreakdown,
  onInventoryQuantitySave,
  onSyncItem,
}: {
  group: InventoryGroup;
  feeEstimateById: Map<string, FeeEstimate>;
  connections: Array<{
    id: string;
    provider: string;
    account_identifier?: string | null;
    shop_domain?: string | null;
  }>;
  openConflicts: Array<Record<string, unknown>>;
  syncing: boolean;
  busy: boolean;
  onOpenDetails: (listingId: string) => void;
  onRowAction: (listing: ListingRow, action: ListingActionId) => void;
  onEdit: (listing: ListingRow) => void;
  onRequestDelete: (listing: ListingRow) => void;
  onOpenBreakdown: (listing: ListingRow) => void;
  onInventoryQuantitySave: (
    inventoryItemId: string,
    quantity: number
  ) => Promise<void>;
  onSyncItem: (inventoryItemId: string) => Promise<void>;
}) {
  return (
    <div className="space-y-3 bg-muted/20 px-4 py-3.5">
      {/* Compact Stock Bar + Quick Editor */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-background px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span>
            <span className="text-muted-foreground">Available:</span>{" "}
            <strong className="tabular-nums">
              {group.numbers.availableQuantity}
            </strong>
          </span>
          <span>
            <span className="text-muted-foreground">Total:</span>{" "}
            <strong className="tabular-nums">{group.numbers.totalStock}</strong>
          </span>
          <span>
            <span className="text-muted-foreground">Reserved:</span>{" "}
            <strong className="tabular-nums">
              {group.numbers.reservedQuantity}
            </strong>
          </span>
          <span>
            <span className="text-muted-foreground">Sold:</span>{" "}
            <strong className="tabular-nums">{group.numbers.soldQuantity}</strong>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <QuantityEditor
            key={`${group.inventoryItemId}:${group.numbers.onHandQuantity}`}
            group={group}
            busy={busy}
            onSave={(q) => onInventoryQuantitySave(group.inventoryItemId, q)}
          />
          {group.publications.length > 0 && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="h-7"
              disabled={busy || syncing}
              onClick={() => void onSyncItem(group.inventoryItemId)}
            >
              {syncing ? (
                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="mr-1 h-3 w-3" />
              )}
              Sync Now
            </Button>
          )}
        </div>
      </div>

      {openConflicts.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/35 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div className="space-y-0.5">
            {Array.from(
              new Map(
                openConflicts.map((conflict) => [
                  `${String(conflict.conflict_type)}::${
                    String(
                      (conflict.details as Record<string, unknown> | null)
                        ?.message ||
                        (conflict.details as Record<string, unknown> | null)
                          ?.error ||
                        ""
                    )
                  }`,
                  conflict,
                ])
              ).values()
            ).map((conflict) => (
              <p key={String(conflict.id)}>
                <span className="font-semibold">
                  {String(conflict.conflict_type).replace(/_/g, " ")}:
                </span>{" "}
                {String(
                  (conflict.details as Record<string, unknown> | null)
                    ?.message ||
                    (conflict.details as Record<string, unknown> | null)
                      ?.error ||
                    "Review this inventory conflict."
                )}
              </p>
            ))}
          </div>
        </div>
      )}

      {/* Account-grouped Marketplace Management List */}
      {group.accountGroups.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed bg-background px-3.5 py-3 text-xs text-muted-foreground">
          <span>Not listed on any marketplace yet.</span>
          <Button
            size="xs"
            variant="outline"
            render={
              <Link
                href={`/listings/create?inventoryItemId=${group.inventoryItemId}`}
              />
            }
            nativeButton={false}
          >
            <Plus className="mr-1 h-3 w-3" />
            Create Listing
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          {group.accountGroups.map((account) => (
            <div
              key={account.accountKey}
              className="overflow-hidden rounded-lg border bg-background"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/25 px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <MarketplaceIcon
                    provider={asProvider(account.provider)}
                    size="sm"
                    className="h-4 w-4 rounded-sm shadow-none ring-0"
                  />
                  <span className="font-semibold">
                    {getProviderDisplayName(account.provider)}
                    {account.accountName ? `: ${account.accountName}` : ""}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border bg-background px-2 py-0.5 text-[10px] font-medium">
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        accountDotClass(account.status)
                      )}
                    />
                    {ACCOUNT_STATUS_LABEL[account.status]}
                  </span>
                  {account.listingCount > 1 && (
                    <Badge variant="secondary" className="text-[10px] font-normal">
                      {account.listingCount} listings in this account
                    </Badge>
                  )}
                </div>
                <span className="text-[11px] text-muted-foreground">
                  Last synced: {formatSyncTime(account.latestSyncedAt)}
                </span>
              </div>

              <div className="divide-y">
                {account.publications.map((pub) => {
                  const listing = pub.listing as unknown as ListingRow;
                  const url = resolvePublicationUrl(pub, connections);
                  const fee = feeEstimateById.get(pub.listingId);
                  const profit = fee?.profit.estimatedProfit;
                  return (
                    <div
                      key={pub.listingId}
                      className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-medium">
                            {pub.listing.title}
                          </span>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            ID: {publicationDisplayId(pub.listing)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                          <span className="font-medium text-foreground tabular-nums">
                            {formatCurrencyAmount(
                              Number(pub.listing.listing_price ?? 0),
                              pub.listing.currency || "USD"
                            )}
                          </span>
                          <span>Qty: {pub.quantity}</span>
                          {fee && fee.totalEstimatedFees !== null && (
                            <button
                              type="button"
                              onClick={() => onOpenBreakdown(listing)}
                              className="underline decoration-dotted underline-offset-2 hover:text-primary"
                            >
                              Est. fees{" "}
                              {formatCurrencyAmount(
                                fee.totalEstimatedFees,
                                fee.currency
                              )}
                            </button>
                          )}
                          {profit !== null && profit !== undefined && fee && (
                            <span
                              className={cn(
                                "font-medium tabular-nums",
                                profit < 0
                                  ? "text-destructive"
                                  : "text-emerald-600 dark:text-emerald-400"
                              )}
                            >
                              Net {formatCurrencyAmount(profit, fee.currency)}
                            </span>
                          )}
                          <span>
                            {PUBLICATION_STATUS_LABEL[pub.publicationStatus]}
                          </span>
                        </div>
                        {pub.syncError && (
                          <p className="text-[11px] text-destructive">
                            {pub.syncError}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        {pub.statusKey === "draft" && (
                          <Button
                            size="xs"
                            disabled={busy}
                            onClick={() => onRowAction(listing, "publish")}
                          >
                            Publish
                          </Button>
                        )}
                        {pub.failedSync && (
                          <Button
                            size="xs"
                            variant="destructive"
                            disabled={busy || syncing}
                            onClick={() =>
                              void onSyncItem(group.inventoryItemId)
                            }
                          >
                            <RotateCcw className="mr-1 h-3 w-3" />
                            Retry Sync
                          </Button>
                        )}
                        {pub.syncError && (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => onOpenDetails(pub.listingId)}
                          >
                            View Error
                          </Button>
                        )}
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={busy}
                          onClick={() => onEdit(listing)}
                        >
                          <Pencil className="mr-1 h-3 w-3" />
                          Edit
                        </Button>
                        {url && (
                          <Button
                            size="xs"
                            variant="ghost"
                            render={
                              <a
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                              />
                            }
                            nativeButton={false}
                            title="View on marketplace"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        <Button
                          size="xs"
                          variant="ghost"
                          className="text-muted-foreground hover:text-destructive"
                          disabled={busy}
                          onClick={() => onRequestDelete(listing)}
                          title="Remove listing"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ConsolidatedListingsTable({
  groups,
  allGroupCount,
  connections,
  conflicts,
  visibleColumns,
  feeEstimateById,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  syncingItemIds,
  busy,
  hasActiveFilters,
  onResetFilters,
  onOpenDetails,
  onRowAction,
  onEdit,
  onDeleteListing,
  onOpenBreakdown,
  onInventoryQuantitySave,
  onSyncItem,
  onOpenIssue,
}: ConsolidatedListingsTableProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [inspectedAccount, setInspectedAccount] = useState<{
    group: InventoryGroup;
    account: MarketplaceAccountGroup;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ListingRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [page, setPage] = useState(1);
  const tableColumns = useMemo<TableColumnDef[]>(() => {
    const labels: Record<ListingColumnId, string> = {
      card: "Card",
      quantity: "Available",
      marketplace: "Marketplaces",
      set: "Set",
      rarity: "Rarity",
      finish: "Finish",
      condition: "Condition",
      sku: "SKU",
      marketValue: "Market Value",
      price: "Price",
      fees: "Est. Fees",
      estimatedProfit: "Est. Profit",
      listingTemplate: "Template",
      status: "Status",
      actions: "Actions",
    };
    return visibleColumns.map((id) => ({
      id,
      label: labels[id] ?? id,
      locked: true,
    }));
  }, [visibleColumns]);
  const prefs = useTablePrefs("consolidated-listings", tableColumns, {
    defaultPageSize: 25,
  });
  const pageCount = Math.max(1, Math.ceil(groups.length / prefs.pageSize));
  const safePage = Math.min(page, pageCount);
  const pagedGroups = groups.slice(
    (safePage - 1) * prefs.pageSize,
    safePage * prefs.pageSize
  );

  const hasColumn = (id: ListingColumnId) => visibleColumns.includes(id);
  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allSelected =
    groups.length > 0 &&
    groups.every((g) => selectedIds.has(g.inventoryItemId));

  function handleRowClick(
    event: React.MouseEvent<HTMLElement>,
    group: InventoryGroup
  ) {
    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        "button,a,input,select,textarea,label,[role='menuitem'],[role='menu']"
      )
    ) {
      return;
    }
    if (window.getSelection()?.toString()) return;
    toggleExpanded(group.inventoryItemId);
  }

  function primaryAction(group: InventoryGroup) {
    if (
      group.status === "needs_attention" ||
      group.status === "sync_failed" ||
      group.hasSyncFailure
    ) {
      return (
        <Button
          size="xs"
          variant="destructive"
          onClick={() => onOpenIssue(group)}
        >
          Fix Issue
        </Button>
      );
    }
    if (group.status === "draft" && group.draftListingCount > 0) {
      const draftListing = group.publications.find(
        (pub) => pub.statusKey === "draft"
      );
      if (draftListing) {
        return (
          <Button
            size="xs"
            disabled={busy}
            onClick={() =>
              onRowAction(
                draftListing.listing as unknown as ListingRow,
                "publish"
              )
            }
          >
            Publish
          </Button>
        );
      }
    }
    if (group.accountGroups.length > 0) {
      return (
        <Button
          size="xs"
          variant="outline"
          onClick={() => toggleExpanded(group.inventoryItemId)}
        >
          {expandedIds.has(group.inventoryItemId) ? "Hide" : "Manage"}
        </Button>
      );
    }
    return (
      <Button
        size="xs"
        variant="outline"
        render={
          <Link
            href={`/listings/create?inventoryItemId=${group.inventoryItemId}`}
          />
        }
        nativeButton={false}
      >
        <Plus className="mr-1 h-3 w-3" />
        List
      </Button>
    );
  }

  function renderAccountBadges(group: InventoryGroup) {
    if (group.accountGroups.length === 0) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-dashed px-2 py-0.5 text-[11px] text-muted-foreground">
          <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/50" />
          Not Listed
        </span>
      );
    }

    const MAX_VISIBLE = 3;
    const shown = group.accountGroups.slice(0, MAX_VISIBLE);
    const overflow = group.accountGroups.length - MAX_VISIBLE;

    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {shown.map((account) => (
          <button
            key={account.accountKey}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setInspectedAccount({ group, account });
            }}
            className={cn(
              "inline-flex items-center gap-1 rounded-md border border-transparent bg-muted/40 px-1.5 py-0.5 text-[11px] font-medium transition-colors hover:border-border hover:bg-accent",
              account.status === "needs_attention" &&
                "bg-destructive/5 text-destructive"
            )}
            title={`${account.displayLabel}${account.accountName && !account.displayLabel.includes(account.accountName) ? ` (${account.accountName})` : ""} — ${ACCOUNT_STATUS_LABEL[account.status]}${account.listingCount > 1 ? `. ${account.listingCount} listings on this account. Click to view them.` : ". Click to view this listing."}`}
          >
            <MarketplaceIcon
              provider={asProvider(account.provider)}
              size="sm"
              className="h-3.5 w-3.5 rounded-sm shadow-none ring-0"
            />
            <span className="max-w-[90px] truncate">
              {getProviderDisplayName(account.provider)}
            </span>
            {account.listingCount > 1 && (
              <span className="text-[10px] text-muted-foreground tabular-nums">
                ×{account.listingCount}
              </span>
            )}
            <span
              className={cn(
                "h-1.5 w-1.5 shrink-0 rounded-full",
                accountDotClass(account.status)
              )}
            />
          </button>
        ))}
        {overflow > 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleExpanded(group.inventoryItemId);
            }}
            className="rounded-full border bg-muted/50 px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            +{overflow} more
          </button>
        )}
      </div>
    );
  }

  function groupIssueReason(group: InventoryGroup): string | null {
    if (group.hasOversellRisk) return "Oversell Risk";
    const syncErrors = group.publications
      .map((pub) => (pub.syncError || "").trim())
      .filter(Boolean);
    if (syncErrors.length > 0) {
      for (const raw of syncErrors) {
        const lower = raw.toLowerCase();
        if (lower.includes("policy") || lower.includes("policies")) {
          return "eBay Setup Required";
        }
        if (lower.includes("inventory item mapping")) {
          return "Shopify Mapping Missing";
        }
        if (lower.includes("location")) {
          return "Shopify Location Required";
        }
        if (lower.includes("already in progress")) {
          return "Publish In Progress";
        }
        if (
          lower.includes("credentials") ||
          lower.includes("reconnect") ||
          lower.includes("unauthorized") ||
          lower.includes("token")
        ) {
          return "Reconnect Marketplace";
        }
      }
      return "Sync Needs Attention";
    }
    if (group.hasSyncFailure) return "Sync Failed";
    if (group.openConflictTypes.includes("sync_failure")) {
      return "Sync Failure";
    }
    return null;
  }

  function renderStatusCell(group: InventoryGroup) {
    const issueReason = groupIssueReason(group);
    const isAttention =
      group.status === "needs_attention" ||
      group.status === "sync_failed" ||
      Boolean(issueReason);
    return (
      <Badge
        variant="outline"
        className={cn(
          "max-w-full whitespace-nowrap text-[11px] font-medium",
          statusBadgeClass(group.status)
        )}
        title={issueReason ?? GROUP_STATUS_LABEL[group.status]}
      >
        {isAttention && <AlertTriangle className="mr-1 h-3 w-3 shrink-0" />}
        {issueReason ??
          (isAttention ? "Needs Attention" : GROUP_STATUS_LABEL[group.status])}
      </Badge>
    );
  }

  function renderOptionalCell(group: InventoryGroup, column: ListingColumnId) {
    const inv = group.inventory;
    const primary = group.primaryListing as unknown as ListingRow | null;
    const fee = primary ? feeEstimateById.get(primary.id) : undefined;
    switch (column) {
      case "set":
        return inv.set_name || "—";
      case "rarity":
        return inv.rarity || "—";
      case "finish":
        return inv.finish ? formatFinishLabel(inv.finish) : "—";
      case "condition":
        return inv.condition ? formatConditionLabel(inv.condition) : "—";
      case "sku":
        return <span className="font-mono text-[11px]">{inv.sku || "—"}</span>;
      case "marketValue":
        return inv.estimated_market_value !== null &&
          inv.estimated_market_value !== undefined
          ? formatCurrencyAmount(
              Number(inv.estimated_market_value),
              inv.currency || "USD"
            )
          : "—";
      case "price":
        return primary
          ? formatCurrencyAmount(
              Number(primary.listing_price ?? 0),
              primary.currency || "USD"
            )
          : "—";
      case "fees":
        if (!primary || !fee || fee.totalEstimatedFees === null) return "—";
        return (
          <button
            type="button"
            onClick={() => onOpenBreakdown(primary)}
            className="text-xs font-medium underline decoration-dotted underline-offset-2 hover:text-primary"
          >
            {formatCurrencyAmount(fee.totalEstimatedFees, fee.currency)}
            {fee.status === "partial" ? " *" : ""}
          </button>
        );
      case "estimatedProfit":
        if (
          !fee ||
          fee.profit.estimatedProfit === null ||
          fee.profit.estimatedProfit === undefined
        ) {
          return "—";
        }
        return (
          <span
            className={cn(
              "font-medium tabular-nums",
              fee.profit.estimatedProfit >= 0
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-destructive"
            )}
          >
            {formatCurrencyAmount(fee.profit.estimatedProfit, fee.currency)}
          </span>
        );
      case "listingTemplate":
        return primary &&
          typeof primary.metadata?.listingTemplateName === "string"
          ? primary.metadata.listingTemplateName
          : "—";
      default:
        return null;
    }
  }

  const totalColSpan = Math.max(1, visibleColumns.length) + 1;

  return (
    <>
      {/* Desktop Table */}
      <div
        className={cn(
          "hidden overflow-hidden rounded-2xl border border-border/60 bg-card shadow-xs lg:block",
          prefs.density === "compact" && "[&_tbody_td]:py-1.5"
        )}
      >
        <div className="table-scroll max-h-[720px] overflow-y-auto">
        <table className="w-full min-w-[760px] text-xs">
          <thead className="sticky top-0 z-10 border-b bg-muted/95 text-[11px] text-muted-foreground backdrop-blur">
            <tr>
              <th className="w-10 px-3 py-2.5 text-left">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={onToggleSelectAll}
                  aria-label="Select all visible inventory items"
                  className="h-3.5 w-3.5 cursor-pointer accent-primary"
                />
              </th>
              {hasColumn("card") && (
                <th className="min-w-[220px] px-3 py-2.5 text-left font-medium">
                  Card
                </th>
              )}
              {hasColumn("quantity") && (
                <th className="w-[84px] px-3 py-2.5 text-left font-medium">
                  Available
                </th>
              )}
              {hasColumn("marketplace") && (
                <th className="min-w-[170px] px-3 py-2.5 text-left font-medium">
                  Marketplaces
                </th>
              )}
              {hasColumn("set") && (
                <th className="px-3 py-2.5 text-left font-medium">Set</th>
              )}
              {hasColumn("rarity") && (
                <th className="px-3 py-2.5 text-left font-medium">Rarity</th>
              )}
              {hasColumn("finish") && (
                <th className="px-3 py-2.5 text-left font-medium">Finish</th>
              )}
              {hasColumn("condition") && (
                <th className="px-3 py-2.5 text-left font-medium">Condition</th>
              )}
              {hasColumn("sku") && (
                <th className="px-3 py-2.5 text-left font-medium">SKU</th>
              )}
              {hasColumn("marketValue") && (
                <th className="px-3 py-2.5 text-right font-medium">
                  Market Value
                </th>
              )}
              {hasColumn("price") && (
                <th className="px-3 py-2.5 text-right font-medium">Price</th>
              )}
              {hasColumn("fees") && (
                <th className="px-3 py-2.5 text-right font-medium">
                  Est. Fees
                </th>
              )}
              {hasColumn("estimatedProfit") && (
                <th className="px-3 py-2.5 text-right font-medium">
                  Est. Profit
                </th>
              )}
              {hasColumn("listingTemplate") && (
                <th className="px-3 py-2.5 text-left font-medium">Template</th>
              )}
              {hasColumn("status") && (
                <th className="w-[128px] px-3 py-2.5 text-left font-medium">
                  Status
                </th>
              )}
              {hasColumn("actions") && (
                <th className="w-[120px] px-3 py-2.5 text-right font-medium">
                  Actions
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {groups.length === 0 ? (
              <TableEmptyRow
                colSpan={totalColSpan}
                title={
                  allGroupCount === 0
                    ? "No inventory yet"
                    : "No matching listings"
                }
                description={
                  allGroupCount === 0
                    ? "Add cards to inventory, then publish them across your connected marketplaces."
                    : "Try clearing your search or adjusting the platform, account, or status filter."
                }
                action={
                  hasActiveFilters ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={onResetFilters}
                    >
                      <RotateCcw className="mr-1 h-3 w-3" />
                      Clear filters
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              pagedGroups.map((group) => {
                const expanded = expandedIds.has(group.inventoryItemId);
                const selected = selectedIds.has(group.inventoryItemId);
                const syncing = syncingItemIds.has(group.inventoryItemId);
                const listingIds = new Set(
                  group.publications.map((pub) => pub.listingId)
                );
                const groupConflicts = conflicts
                  .filter(
                    (conflict) =>
                      conflict.status === "open" &&
                      (conflict.inventory_item_id === group.inventoryItemId ||
                        (conflict.listing_id
                          ? listingIds.has(conflict.listing_id)
                          : false))
                  )
                  .map((conflict) => conflict as unknown as Record<string, unknown>);

                const metaLine = [
                  group.inventory.set_name,
                  group.inventory.card_number
                    ? `#${group.inventory.card_number}`
                    : null,
                  group.inventory.condition
                    ? formatConditionLabel(group.inventory.condition)
                    : null,
                  group.inventory.finish
                    ? formatFinishLabel(group.inventory.finish)
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ");

                const primaryUrl = group.primaryListing
                  ? resolvePublicationUrl(
                      group.publications[0],
                      connections
                    )
                  : null;

                return (
                  <Fragment key={group.inventoryItemId}>
                    <tr
                      onClick={(e) => handleRowClick(e, group)}
                      className={cn(
                        "cursor-pointer border-b align-middle transition-colors hover:bg-muted/30",
                        expanded && "bg-muted/20",
                        selected && "bg-primary/[0.03]",
                        group.hasOversellRisk && "bg-destructive/[0.03]"
                      )}
                    >
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => onToggleSelect(group.inventoryItemId)}
                          aria-label={`Select ${group.inventory.card_name}`}
                          className="h-3.5 w-3.5 cursor-pointer accent-primary"
                        />
                      </td>
                      {hasColumn("card") && (
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => toggleExpanded(group.inventoryItemId)}
                              className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                              aria-label={
                                expanded
                                  ? `Collapse ${group.inventory.card_name}`
                                  : `Expand ${group.inventory.card_name}`
                              }
                              aria-expanded={expanded}
                            >
                              <ChevronDown
                                className={cn(
                                  "h-3.5 w-3.5 transition-transform",
                                  expanded && "rotate-180"
                                )}
                              />
                            </button>
                            <GroupThumbnail group={group} />
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() =>
                                  toggleExpanded(group.inventoryItemId)
                                }
                                className="block max-w-[280px] truncate text-left text-xs font-medium text-foreground hover:underline"
                              >
                                {group.inventory.card_name}
                              </button>
                              {metaLine && (
                                <p className="mt-0.5 max-w-[300px] truncate text-[11px] text-muted-foreground">
                                  {metaLine}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                      )}
                      {hasColumn("quantity") && (
                        <td className="px-3 py-2.5">
                          <button
                            type="button"
                            onClick={() => toggleExpanded(group.inventoryItemId)}
                            className="text-left"
                            title={`Total ${group.numbers.totalStock} · Reserved ${group.numbers.reservedQuantity} · Sold ${group.numbers.soldQuantity}`}
                          >
                            <span
                              className={cn(
                                "text-base font-semibold tabular-nums",
                                group.numbers.availableQuantity <= 0 &&
                                  "text-destructive"
                              )}
                            >
                              {group.numbers.availableQuantity}
                            </span>
                            <span className="ml-1 text-[11px] text-muted-foreground tabular-nums">
                              / {group.numbers.onHandQuantity}
                            </span>
                            {group.numbers.reservedQuantity > 0 && (
                              <span className="block text-[10px] text-amber-700 dark:text-amber-300">
                                {group.numbers.reservedQuantity} reserved
                              </span>
                            )}
                          </button>
                        </td>
                      )}
                      {hasColumn("marketplace") && (
                        <td className="px-3 py-2.5">
                          {renderAccountBadges(group)}
                        </td>
                      )}
                      {hasColumn("set") && (
                        <td className="max-w-[180px] truncate px-3 py-2.5 text-xs">
                          {renderOptionalCell(group, "set")}
                        </td>
                      )}
                      {hasColumn("rarity") && (
                        <td className="px-3 py-2.5 text-xs">
                          {renderOptionalCell(group, "rarity")}
                        </td>
                      )}
                      {hasColumn("finish") && (
                        <td className="px-3 py-2.5 text-xs">
                          {renderOptionalCell(group, "finish")}
                        </td>
                      )}
                      {hasColumn("condition") && (
                        <td className="px-3 py-2.5 text-xs">
                          {renderOptionalCell(group, "condition")}
                        </td>
                      )}
                      {hasColumn("sku") && (
                        <td className="px-3 py-2.5 text-xs">
                          {renderOptionalCell(group, "sku")}
                        </td>
                      )}
                      {hasColumn("marketValue") && (
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-xs tabular-nums">
                          {renderOptionalCell(group, "marketValue")}
                        </td>
                      )}
                      {hasColumn("price") && (
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-xs font-medium tabular-nums">
                          {renderOptionalCell(group, "price")}
                        </td>
                      )}
                      {hasColumn("fees") && (
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-xs">
                          {renderOptionalCell(group, "fees")}
                        </td>
                      )}
                      {hasColumn("estimatedProfit") && (
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-xs tabular-nums">
                          {renderOptionalCell(group, "estimatedProfit")}
                        </td>
                      )}
                      {hasColumn("listingTemplate") && (
                        <td className="max-w-[160px] truncate px-3 py-2.5 text-xs">
                          {renderOptionalCell(group, "listingTemplate")}
                        </td>
                      )}
                      {hasColumn("status") && (
                        <td className="px-3 py-2.5">
                          {renderStatusCell(group)}
                        </td>
                      )}
                      {hasColumn("actions") && (
                        <td className="px-3 py-2.5 text-right">
                          <div className="flex items-center justify-end gap-1">
                            {primaryAction(group)}
                            <DropdownMenu>
                              <DropdownMenuTrigger
                                render={
                                  <Button
                                    size="icon-xs"
                                    variant="ghost"
                                    aria-label={`More actions for ${group.inventory.card_name}`}
                                  >
                                    <MoreHorizontal className="h-4 w-4 text-muted-foreground" />
                                  </Button>
                                }
                              />
                              <DropdownMenuContent align="end" className="w-48">
                                <DropdownMenuItem
                                  onClick={() =>
                                    toggleExpanded(group.inventoryItemId)
                                  }
                                >
                                  {expanded
                                    ? "Hide marketplace panel"
                                    : "Manage marketplaces"}
                                </DropdownMenuItem>
                                {group.primaryListing && (
                                  <>
                                    <DropdownMenuItem
                                      onClick={() =>
                                        onEdit(
                                          group.primaryListing as unknown as ListingRow
                                        )
                                      }
                                    >
                                      <Pencil className="h-3.5 w-3.5" />
                                      Edit Listing
                                    </DropdownMenuItem>
                                    {primaryUrl && (
                                      <DropdownMenuItem
                                        onClick={() =>
                                          window.open(
                                            primaryUrl,
                                            "_blank",
                                            "noopener,noreferrer"
                                          )
                                        }
                                      >
                                        <ExternalLink className="h-3.5 w-3.5" />
                                        View on Marketplace
                                      </DropdownMenuItem>
                                    )}
                                    {(group.hasSyncFailure ||
                                      group.status === "needs_attention") && (
                                      <DropdownMenuItem
                                        onClick={() =>
                                          onOpenDetails(
                                            group.primaryListing!.id
                                          )
                                        }
                                      >
                                        <AlertTriangle className="h-3.5 w-3.5 text-destructive" />
                                        View Sync Error
                                      </DropdownMenuItem>
                                    )}
                                  </>
                                )}
                                {group.publications.length > 0 && (
                                  <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                      disabled={busy || syncing}
                                      onClick={() =>
                                        void onSyncItem(group.inventoryItemId)
                                      }
                                    >
                                      <RefreshCw className="h-3.5 w-3.5" />
                                      Sync Now
                                    </DropdownMenuItem>
                                  </>
                                )}
                                {group.primaryListing && (
                                  <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                      className="text-destructive focus:text-destructive"
                                      onClick={() =>
                                        setDeleteTarget(
                                          group.primaryListing as unknown as ListingRow
                                        )
                                      }
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                      Remove Listing
                                    </DropdownMenuItem>
                                  </>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </td>
                      )}
                    </tr>
                    {expanded && (
                      <tr className="border-b last:border-b-0">
                        <td colSpan={totalColSpan} className="p-0">
                          <ExpandedMarketplacePanel
                            group={group}
                            feeEstimateById={feeEstimateById}
                            connections={connections}
                            openConflicts={groupConflicts}
                            syncing={syncing}
                            busy={busy}
                            onOpenDetails={onOpenDetails}
                            onRowAction={onRowAction}
                            onEdit={onEdit}
                            onRequestDelete={(l) => setDeleteTarget(l)}
                            onOpenBreakdown={onOpenBreakdown}
                            onInventoryQuantitySave={onInventoryQuantitySave}
                            onSyncItem={onSyncItem}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
        </div>
      </div>
      {groups.length > 0 && (
        <div className="hidden overflow-hidden rounded-2xl border border-border/60 bg-card shadow-xs lg:block">
          <TablePagination
            page={safePage}
            pageCount={pageCount}
            pageSize={prefs.pageSize}
            total={groups.length}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              prefs.setPageSize(size);
              setPage(1);
            }}
          />
        </div>
      )}

      {/* Mobile Card List */}
      <div className="space-y-2.5 lg:hidden">
        {groups.length === 0 ? (
          <div className="rounded-lg border border-dashed bg-card p-6 text-center">
            <p className="text-sm font-medium">
              {allGroupCount === 0 ? "No inventory yet" : "No matching listings"}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {allGroupCount === 0
                ? "Add cards to inventory, then publish them across your connected marketplaces."
                : "Try clearing your search or adjusting filters."}
            </p>
            {hasActiveFilters && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="mt-3"
                onClick={onResetFilters}
              >
                <RotateCcw className="mr-1 h-3 w-3" />
                Clear filters
              </Button>
            )}
          </div>
        ) : (
          groups.map((group) => {
            const expanded = expandedIds.has(group.inventoryItemId);
            const syncing = syncingItemIds.has(group.inventoryItemId);
            const listingIds = new Set(
              group.publications.map((pub) => pub.listingId)
            );
            const groupConflicts = conflicts
              .filter(
                (conflict) =>
                  conflict.status === "open" &&
                  (conflict.inventory_item_id === group.inventoryItemId ||
                    (conflict.listing_id
                      ? listingIds.has(conflict.listing_id)
                      : false))
              )
              .map((conflict) => conflict as unknown as Record<string, unknown>);
            const metaLine = [
              group.inventory.set_name,
              group.inventory.card_number
                ? `#${group.inventory.card_number}`
                : null,
              group.inventory.condition
                ? formatConditionLabel(group.inventory.condition)
                : null,
            ]
              .filter(Boolean)
              .join(" · ");

            return (
              <div
                key={group.inventoryItemId}
                onClick={(e) => handleRowClick(e, group)}
                className={cn(
                  "cursor-pointer rounded-xl border border-border/60 bg-card p-3 shadow-xs transition-shadow duration-200 hover:shadow-sm",
                  group.hasOversellRisk && "border-destructive/40"
                )}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={selectedIds.has(group.inventoryItemId)}
                    onChange={() => onToggleSelect(group.inventoryItemId)}
                    aria-label={`Select ${group.inventory.card_name}`}
                    className="mt-1 h-3.5 w-3.5 cursor-pointer accent-primary"
                  />
                  <GroupThumbnail group={group} size="md" />
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => toggleExpanded(group.inventoryItemId)}
                      className="block max-w-full truncate text-left text-xs font-medium hover:underline"
                    >
                      {group.inventory.card_name}
                    </button>
                    {metaLine && (
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                        {metaLine}
                      </p>
                    )}
                    <div className="mt-1.5">{renderAccountBadges(group)}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleExpanded(group.inventoryItemId)}
                    className="rounded p-1 text-muted-foreground hover:bg-accent"
                    aria-label={expanded ? "Collapse" : "Expand"}
                  >
                    <ChevronDown
                      className={cn(
                        "h-4 w-4 transition-transform",
                        expanded && "rotate-180"
                      )}
                    />
                  </button>
                </div>

                <div className="mt-2.5 flex items-center justify-between gap-2 border-t pt-2 text-xs">
                  <div>
                    <span className="text-muted-foreground">Available: </span>
                    <strong
                      className={cn(
                        "tabular-nums",
                        group.numbers.availableQuantity <= 0 &&
                          "text-destructive"
                      )}
                    >
                      {group.numbers.availableQuantity}
                    </strong>
                    <span className="text-muted-foreground">
                      {" "}
                      / {group.numbers.onHandQuantity}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {renderStatusCell(group)}
                    {primaryAction(group)}
                  </div>
                </div>

                {expanded && (
                  <div className="mt-2.5 -mx-3 -mb-3 overflow-hidden rounded-b-xl border-t">
                    <ExpandedMarketplacePanel
                      group={group}
                      feeEstimateById={feeEstimateById}
                      connections={connections}
                      openConflicts={groupConflicts}
                      syncing={syncing}
                      busy={busy}
                      onOpenDetails={onOpenDetails}
                      onRowAction={onRowAction}
                      onEdit={onEdit}
                      onRequestDelete={(l) => setDeleteTarget(l)}
                      onOpenBreakdown={onOpenBreakdown}
                      onInventoryQuantitySave={onInventoryQuantitySave}
                      onSyncItem={onSyncItem}
                    />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Clicking a Marketplace Badge opens Account Quick-Inspect Dialog */}
      <Dialog
        open={Boolean(inspectedAccount)}
        onOpenChange={(open) => !open && setInspectedAccount(null)}
      >
        <DialogContent className="sm:max-w-lg">
          {inspectedAccount && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <MarketplaceIcon
                    provider={asProvider(inspectedAccount.account.provider)}
                    size="sm"
                    className="h-5 w-5 rounded-sm shadow-none ring-0"
                  />
                  <span>
                    {getProviderDisplayName(inspectedAccount.account.provider)}
                    {inspectedAccount.account.accountName
                      ? `: ${inspectedAccount.account.accountName}`
                      : ""}
                  </span>
                </DialogTitle>
                <DialogDescription>
                  {inspectedAccount.group.inventory.card_name} ·{" "}
                  {inspectedAccount.account.listingCount} listing
                  {inspectedAccount.account.listingCount === 1 ? "" : "s"} in
                  this connected account.{" "}
                  {(() => {
                    const pubs = inspectedAccount.account.publications;
                    const distinct = new Set(
                      pubs.map((pub) => {
                        const row = pub.listing as unknown as ListingRow & {
                          external_product_id?: string | null;
                        };
                        return (
                          row.external_listing_id ||
                          row.external_product_id ||
                          pub.listingId
                        );
                      })
                    ).size;
                    const duplicates = pubs.length - distinct;
                    return duplicates > 0
                      ? `${distinct} distinct external listing${distinct === 1 ? "" : "s"} and ${duplicates} duplicate record${duplicates === 1 ? "" : "s"} for the same listing.`
                      : "Each row is a separate external listing.";
                  })()}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-2.5 text-xs">
                {inspectedAccount.account.publications.map((pub) => {
                  const listing = pub.listing as unknown as ListingRow;
                  const url = resolvePublicationUrl(pub, connections);
                  return (
                    <div
                      key={pub.listingId}
                      className="space-y-2 rounded-lg border bg-muted/20 p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-medium leading-snug">
                          {pub.listing.title}
                        </p>
                        <Badge
                          variant="outline"
                          className={cn(
                            "shrink-0 text-[10px]",
                            statusBadgeClass(
                              pub.publicationStatus === "sync_failed"
                                ? "sync_failed"
                                : pub.publicationStatus === "needs_attention"
                                  ? "needs_attention"
                                  : pub.publicationStatus === "syncing"
                                    ? "syncing"
                                    : pub.publicationStatus === "active"
                                      ? "active"
                                      : pub.publicationStatus === "draft"
                                        ? "draft"
                                        : "ended"
                            )
                          )}
                        >
                          {PUBLICATION_STATUS_LABEL[pub.publicationStatus]}
                        </Badge>
                      </div>

                      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px]">
                        <div>
                          <dt className="text-muted-foreground">Listing ID</dt>
                          <dd className="break-all font-mono">
                            {publicationDisplayId(pub.listing)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">Price &amp; Qty</dt>
                          <dd className="font-medium tabular-nums">
                            {formatCurrencyAmount(
                              Number(pub.listing.listing_price ?? 0),
                              pub.listing.currency || "USD"
                            )}{" "}
                            · Qty {pub.quantity}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">
                            Last Successful Sync
                          </dt>
                          <dd>{formatSyncTime(pub.listing.last_synced_at)}</dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">Marketplace Link</dt>
                          <dd>
                            {url ? (
                              <a
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                              >
                                View on{" "}
                                {getProviderDisplayName(
                                  inspectedAccount.account.provider
                                )}
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            ) : (
                              <span className="text-muted-foreground">
                                Not published yet
                              </span>
                            )}
                          </dd>
                        </div>
                      </dl>

                      {pub.syncError && (
                        <div className="rounded border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-[11px] text-destructive">
                          <span className="font-semibold">Sync error: </span>
                          {pub.syncError}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => {
                            setInspectedAccount(null);
                            onEdit(listing);
                          }}
                        >
                          <Pencil className="mr-1 h-3 w-3" />
                          Edit Listing
                        </Button>
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={
                            busy ||
                            syncingItemIds.has(
                              inspectedAccount.group.inventoryItemId
                            )
                          }
                          onClick={() =>
                            void onSyncItem(
                              inspectedAccount.group.inventoryItemId
                            )
                          }
                        >
                          <RefreshCw className="mr-1 h-3 w-3" />
                          Sync Now
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          className="text-destructive hover:text-destructive"
                          onClick={() => {
                            setInspectedAccount(null);
                            setDeleteTarget(listing);
                          }}
                        >
                          <Trash2 className="mr-1 h-3 w-3" />
                          Remove
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setInspectedAccount(null)}
                >
                  Close
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Confirm Remove Listing Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && !deleting && setDeleteTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Remove Listing Record?</DialogTitle>
            <DialogDescription>
              This removes the listing record{" "}
              <span className="font-medium text-foreground">
                {deleteTarget?.title}
              </span>{" "}
              from DeckLedger. Your underlying inventory record will not be
              deleted.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteTarget(null)}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={async () => {
                if (!deleteTarget) return;
                setDeleting(true);
                try {
                  await onDeleteListing(deleteTarget.id);
                  setDeleteTarget(null);
                } finally {
                  setDeleting(false);
                }
              }}
            >
              {deleting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Remove Listing
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
