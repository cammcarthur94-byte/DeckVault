"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ChevronDown,
  ExternalLink,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Save,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TableEmptyRow } from "@/components/shared/table-empty-row";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import { ListingCardImage } from "@/components/listings/listing-card-image";
import { CardImageLightbox, type CardLightboxImage } from "@/components/shared/card-image-lightbox";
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
  InventoryListingSnapshot,
  InventoryPublication,
  InventoryPublicationStatus,
  InventoryGroupStatus,
} from "@/lib/listings/inventory-groups";
import { cn } from "@/lib/utils";

type FeeEstimate = ReturnType<typeof calculateMarketplaceEstimatedFees>;

interface ConsolidatedListingsTableProps {
  groups: InventoryGroup[];
  allGroupCount: number;
  connections: Array<{ id: string; provider: string; shop_domain?: string | null }>;
  conflicts: InventoryConflictSnapshot[];
  visibleColumns: ListingColumnId[];
  feeEstimateById: Map<string, FeeEstimate>;
  busy: boolean;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  onOpenDetails: (listingId: string) => void;
  onRowAction: (listing: ListingRow, action: ListingActionId) => void;
  onEdit: (listing: ListingRow) => void;
  onOpenBreakdown: (listing: ListingRow) => void;
  onInventoryQuantitySave: (inventoryItemId: string, quantity: number) => Promise<void>;
  onSyncAction: (action: "all" | "retry_failed" | "reconcile") => void;
}

const GROUP_STATUS_LABEL: Record<InventoryGroupStatus, string> = {
  active: "Active",
  draft: "Draft",
  sold_out: "Sold Out",
  syncing: "Syncing",
  sync_failed: "Sync Failed",
  needs_attention: "Needs Attention",
  ended: "Ended",
  unlisted: "Not Listed",
};

const PUBLICATION_STATUS_LABEL: Record<InventoryPublicationStatus, string> = {
  active: "Active",
  draft: "Draft",
  syncing: "Syncing",
  sync_failed: "Sync Failed",
  needs_attention: "Needs Attention",
  ended: "Ended",
};

const AVAILABILITY_LABEL = {
  available: "Available",
  sold_out: "Sold Out",
  out_of_stock: "Out of Stock",
} as const;

function statusBadgeClass(status: InventoryGroupStatus): string {
  switch (status) {
    case "active":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
    case "draft":
      return "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300";
    case "sold_out":
      return "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300";
    case "syncing":
      return "border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300";
    case "sync_failed":
    case "needs_attention":
      return "border-destructive/40 bg-destructive/10 text-destructive";
    default:
      return "border-muted-foreground/30 bg-muted text-muted-foreground";
  }
}

function publicationStatusClass(status: InventoryPublicationStatus): string {
  switch (status) {
    case "active":
      return "bg-emerald-500";
    case "draft":
      return "bg-sky-500";
    case "syncing":
      return "bg-indigo-500";
    case "sync_failed":
    case "needs_attention":
      return "bg-destructive";
    default:
      return "bg-muted-foreground";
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
  connections: Array<{ id: string; provider: string; shop_domain?: string | null }>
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
          : null;
    const conn = unwrapSingle(listing.connection);
    const domain = conn?.shop_domain || connections.find((c) => c.id === listing.connection_id)?.shop_domain;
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
  size = "md",
}: {
  group: InventoryGroup;
  size?: "md" | "lg";
}) {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const inv = group.inventory;
  const scannedImg = inv.image_url ?? null;
  const catalogImg = unwrapSingle(inv.card_catalog)?.image_url ?? null;
  const meta = (group.primaryListing?.metadata ?? {}) as Record<string, unknown>;
  const metaImg =
    typeof meta.imageUrl === "string"
      ? meta.imageUrl
      : typeof meta.image_url === "string"
        ? meta.image_url
        : null;
  const primaryUrl = scannedImg || catalogImg || metaImg || null;
  const dims = size === "lg" ? "h-20 w-14" : "h-16 w-12";
  const urls = Array.from(
    new Set([primaryUrl, scannedImg, catalogImg].filter((url): url is string => Boolean(url)))
  );
  const lightboxImages: CardLightboxImage[] = [];
  if (scannedImg) {
    lightboxImages.push({
      src: scannedImg,
      label: catalogImg && catalogImg !== scannedImg ? "Scanned Front" : "Card Image",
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
    lightboxImages.push({ src: metaImg, label: "Card Image", alt: inv.card_name });
  }

  if (urls.length === 0) {
    return (
      <ListingCardImage
        urls={[]}
        alt={inv.card_name}
        className={cn("shrink-0", dims)}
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
          "group/thumb relative shrink-0 cursor-zoom-in overflow-hidden rounded-lg shadow-2xs transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          dims
        )}
        aria-label={`Enlarge card image for ${inv.card_name}`}
        title="Click to enlarge card image"
      >
        <ListingCardImage urls={urls} alt={inv.card_name} className="h-full w-full rounded-lg" />
      </button>
      {lightboxOpen && lightboxImages.length > 0 && (
        <CardImageLightbox
          open={lightboxOpen}
          onOpenChange={setLightboxOpen}
          images={lightboxImages}
          title={inv.card_name}
          subtitle={[inv.set_name, inv.card_number ? `#${inv.card_number}` : null]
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
      className="flex flex-wrap items-end gap-2"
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
      <label className="space-y-1">
        <span className="block text-[11px] font-medium text-muted-foreground">
          On-hand quantity
        </span>
        <Input
          type="number"
          min={Math.min(0, group.numbers.reservedQuantity)}
          step={1}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="h-8 w-24 text-xs"
          aria-label={`On-hand quantity for ${group.inventory.card_name}`}
        />
      </label>
      <Button type="submit" size="xs" variant="outline" disabled={disabled} className="h-8">
        {saving ? (
          <Loader2 className="mr-1 h-3 w-3 animate-spin" />
        ) : (
          <Save className="mr-1 h-3 w-3" />
        )}
        Save quantity
      </Button>
      <p className="w-full text-[11px] text-muted-foreground">
        Saving updates the single inventory record and queues eligible marketplace listings.
        Reserved stock ({group.numbers.reservedQuantity}) cannot be removed.
      </p>
    </form>
  );
}

function ExpandedDetails({
  group,
  feeEstimateById,
  connections,
  openConflicts,
  busy,
  onOpenDetails,
  onRowAction,
  onEdit,
  onOpenBreakdown,
  onInventoryQuantitySave,
}: {
  group: InventoryGroup;
  feeEstimateById: Map<string, FeeEstimate>;
  connections: Array<{ id: string; provider: string; shop_domain?: string | null }>;
  openConflicts: Array<Record<string, unknown>>;
  busy: boolean;
  onOpenDetails: (listingId: string) => void;
  onRowAction: (listing: ListingRow, action: ListingActionId) => void;
  onEdit: (listing: ListingRow) => void;
  onOpenBreakdown: (listing: ListingRow) => void;
  onInventoryQuantitySave: (inventoryItemId: string, quantity: number) => Promise<void>;
}) {
  const inv = group.inventory;
  return (
    <div className="space-y-4 bg-muted/20 px-4 py-4">
      {group.hasOversellRisk && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-semibold">Oversell risk detected</p>
            <p className="mt-0.5 text-destructive/90">
              One or more marketplace listings are live with no available stock, a quantity
              higher than available stock, or a failed synchronization. Retry synchronization
              before selling this card elsewhere.
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { label: "Available", value: group.numbers.availableQuantity },
            { label: "Total stock", value: group.numbers.totalStock },
            { label: "Reserved", value: group.numbers.reservedQuantity },
            { label: "Sold", value: group.numbers.soldQuantity },
          ].map((stat) => (
            <div key={stat.label} className="rounded-lg border bg-background px-3 py-2">
              <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                {stat.label}
              </p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums">{stat.value}</p>
            </div>
          ))}
        </div>
        <div className="text-[11px] text-muted-foreground">
          <p>
            Inventory item:{" "}
            <span className="font-mono text-foreground">{group.inventoryItemId}</span>
          </p>
          <p className="mt-0.5">SKU: {inv.sku || "—"}</p>
          <p>
            Availability:{" "}
            <span className="font-medium text-foreground">
              {AVAILABILITY_LABEL[group.availabilityStatus]}
            </span>
          </p>
        </div>
      </div>

      <QuantityEditor
        key={`${group.inventoryItemId}:${group.numbers.onHandQuantity}`}
        group={group}
        busy={busy}
        onSave={(quantity) => onInventoryQuantitySave(group.inventoryItemId, quantity)}
      />

      {openConflicts.length > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
          <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
            Open inventory conflicts
          </p>
          <ul className="mt-1.5 space-y-1 text-[11px] text-muted-foreground">
            {openConflicts.map((conflict) => (
              <li key={String(conflict.id)} className="break-words">
                <span className="font-medium text-foreground">
                  {String(conflict.conflict_type).replace(/_/g, " ")}
                </span>
                {": "}
                {String(
                  (conflict.details as Record<string, unknown> | null)?.message ||
                    (conflict.details as Record<string, unknown> | null)?.error ||
                    "Review this conflict."
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold">Marketplace listings</p>
          <span className="text-[11px] text-muted-foreground">
            {group.publications.length} listing
            {group.publications.length === 1 ? "" : "s"}
          </span>
        </div>

        {group.publications.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed bg-background p-3 text-xs text-muted-foreground">
            <span>This inventory item is not listed on any marketplace.</span>
            <Button
              size="xs"
              variant="outline"
              render={<Link href={`/listings/create?inventoryItemId=${group.inventoryItemId}`} />}
              nativeButton={false}
            >
              <Plus className="mr-1 h-3 w-3" />
              Create Listing
            </Button>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-background">
            <table className="w-full min-w-[820px] text-xs">
              <thead className="border-b bg-muted/40 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Marketplace</th>
                  <th className="px-3 py-2 text-left font-medium">Listing ID</th>
                  <th className="px-3 py-2 text-left font-medium">Listing URL</th>
                  <th className="px-3 py-2 text-right font-medium">Price</th>
                  <th className="px-3 py-2 text-right font-medium">Est. fees</th>
                  <th className="px-3 py-2 text-right font-medium">Est. profit</th>
                  <th className="px-3 py-2 text-right font-medium">Published qty</th>
                  <th className="px-3 py-2 text-left font-medium">Publication status</th>
                  <th className="px-3 py-2 text-left font-medium">Last sync</th>
                  <th className="px-3 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {group.publications.map((pub) => {
                  const listing = pub.listing as unknown as ListingRow;
                  const url = resolvePublicationUrl(pub, connections);
                  const fee = feeEstimateById.get(pub.listingId);
                  const profit = fee?.profit.estimatedProfit;
                  const providerName = getProviderDisplayName(pub.provider);
                  return (
                    <tr key={pub.listingId} className="border-b align-top last:border-b-0">
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <MarketplaceIcon
                            provider={asProvider(pub.provider)}
                            size="sm"
                            className="h-5 w-5 rounded-sm shadow-none ring-0"
                          />
                          <div>
                            <p className="font-medium">{providerName}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {pub.connectionId ? `Connection ${pub.connectionId.slice(0, 8)}` : "No connection"}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="break-all px-3 py-2.5 font-mono text-[11px]">
                        {publicationDisplayId(pub.listing)}
                      </td>
                      <td className="px-3 py-2.5">
                        {url ? (
                          <a
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-primary underline-offset-2 hover:underline"
                          >
                            Open listing
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                        {formatCurrencyAmount(
                          Number(pub.listing.listing_price ?? 0),
                          pub.listing.currency || "USD"
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                        {fee && fee.totalEstimatedFees !== null ? (
                          <button
                            type="button"
                            onClick={() => onOpenBreakdown(listing)}
                            className="underline decoration-dotted underline-offset-2 hover:text-primary"
                            title="View fee breakdown"
                          >
                            {formatCurrencyAmount(fee.totalEstimatedFees, fee.currency)}
                            {fee.status === "partial" ? " *" : ""}
                          </button>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td
                        className={cn(
                          "whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums",
                          profit !== null && profit !== undefined && profit < 0
                            ? "text-destructive"
                            : "text-emerald-600 dark:text-emerald-400"
                        )}
                      >
                        {profit !== null && profit !== undefined && fee
                          ? formatCurrencyAmount(profit, fee.currency)
                          : "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{pub.quantity}</td>
                      <td className="px-3 py-2.5">
                        <Badge
                          variant="outline"
                          className={cn(
                            "gap-1 text-[10px] font-medium",
                            statusBadgeClass(
                              pub.publicationStatus === "sync_failed"
                                ? "sync_failed"
                                : pub.publicationStatus === "needs_attention"
                                  ? "needs_attention"
                                  : pub.publicationStatus === "active"
                                    ? "active"
                                    : pub.publicationStatus === "draft"
                                      ? "draft"
                                      : pub.publicationStatus === "syncing"
                                        ? "syncing"
                                        : "ended"
                            )
                          )}
                        >
                          <span
                            className={cn(
                              "h-1.5 w-1.5 rounded-full",
                              publicationStatusClass(pub.publicationStatus)
                            )}
                          />
                          {PUBLICATION_STATUS_LABEL[pub.publicationStatus]}
                        </Badge>
                        {pub.syncError && (
                          <p className="mt-1 max-w-[220px] break-words text-[11px] text-destructive">
                            {pub.syncError}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-[11px] text-muted-foreground">
                        {formatSyncTime(pub.listing.last_synced_at)}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap justify-end gap-1">
                          {pub.statusKey === "draft" && (
                            <Button
                              size="xs"
                              disabled={busy}
                              onClick={() => onRowAction(listing, "publish")}
                            >
                              Publish
                            </Button>
                          )}
                          {pub.statusKey === "active" && (
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={busy}
                              onClick={() => onRowAction(listing, "end")}
                            >
                              End
                            </Button>
                          )}
                          {pub.statusKey === "needs_attention" && (
                            <Button
                              size="xs"
                              variant="destructive"
                              disabled={busy}
                              onClick={() => onRowAction(listing, "retry")}
                            >
                              Retry
                            </Button>
                          )}
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={busy}
                            onClick={() => onEdit(listing)}
                            title="Edit marketplace-specific listing details"
                          >
                            <Pencil className="mr-1 h-3 w-3" />
                            Edit
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => onOpenDetails(pub.listingId)}
                          >
                            Details
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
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
  busy,
  hasActiveFilters,
  onResetFilters,
  onOpenDetails,
  onRowAction,
  onEdit,
  onOpenBreakdown,
  onInventoryQuantitySave,
  onSyncAction,
}: ConsolidatedListingsTableProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const hasColumn = (id: ListingColumnId) => visibleColumns.includes(id);
  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  function primaryAction(group: InventoryGroup) {
    if (group.hasOversellRisk || group.hasSyncFailure || group.status === "sync_failed" || group.status === "needs_attention") {
      return (
        <Button
          size="xs"
          variant="destructive"
          disabled={busy}
          onClick={() => onSyncAction("all")}
        >
          {busy ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RotateCcw className="mr-1 h-3 w-3" />}
          Retry Sync
        </Button>
      );
    }
    if (group.status === "draft" || group.draftListingCount > 0) {
      const draftListing = group.publications.find(
        (pub) => pub.statusKey === "draft" || pub.statusKey === "needs_attention"
      );
      if (draftListing) {
        return (
          <Button
            size="xs"
            disabled={busy}
            onClick={() => onRowAction(draftListing.listing as unknown as ListingRow, "publish")}
          >
            Publish
          </Button>
        );
      }
    }
    if (group.activeListingCount > 0) {
      return (
        <Button size="xs" variant="outline" onClick={() => toggleExpanded(group.inventoryItemId)}>
          {expandedIds.has(group.inventoryItemId) ? "Hide" : "View"} Listings
        </Button>
      );
    }
    if (group.status === "sold_out") {
      return (
        <Button size="xs" variant="outline" onClick={() => toggleExpanded(group.inventoryItemId)}>
          Manage Stock
        </Button>
      );
    }
    return (
      <Button
        size="xs"
        render={<Link href={`/listings/create?inventoryItemId=${group.inventoryItemId}`} />}
        nativeButton={false}
      >
        <Plus className="mr-1 h-3 w-3" />
        Create Listing
      </Button>
    );
  }

  function renderBadges(group: InventoryGroup) {
    if (group.publications.length === 0) {
      return <span className="text-xs text-muted-foreground">Not listed</span>;
    }
    return (
      <div className="flex flex-wrap gap-1.5">
        {group.publications.map((pub) => (
          <button
            key={pub.listingId}
            type="button"
            onClick={() => toggleExpanded(group.inventoryItemId)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border bg-background px-2 py-1 text-[11px] font-medium transition-colors hover:border-primary/50 hover:bg-accent",
              (pub.failedSync || pub.publicationStatus === "sync_failed") &&
                "border-destructive/40 bg-destructive/5"
            )}
            title={`${getProviderDisplayName(pub.provider)} — ${PUBLICATION_STATUS_LABEL[pub.publicationStatus]}`}
          >
            <MarketplaceIcon
              provider={asProvider(pub.provider)}
              size="sm"
              className="h-4 w-4 rounded-sm shadow-none ring-0"
            />
            <span>{getProviderDisplayName(pub.provider)}</span>
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                publicationStatusClass(pub.publicationStatus)
              )}
            />
            <span className="text-muted-foreground">
              {PUBLICATION_STATUS_LABEL[pub.publicationStatus]}
            </span>
          </button>
        ))}
      </div>
    );
  }

  function renderStatusCell(group: InventoryGroup) {
    return (
      <div className="flex flex-col items-start gap-1">
        <Badge
          variant="outline"
          className={cn("text-[11px] font-medium", statusBadgeClass(group.status))}
        >
          {group.hasOversellRisk && <AlertTriangle className="mr-1 h-3 w-3" />}
          {GROUP_STATUS_LABEL[group.status]}
        </Badge>
        <span className="text-[11px] text-muted-foreground">
          Inventory: {AVAILABILITY_LABEL[group.availabilityStatus]}
        </span>
        {group.hasOversellRisk && (
          <span className="text-[11px] font-medium text-destructive">
            Oversell risk
          </span>
        )}
      </div>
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
        return inv.estimated_market_value !== null && inv.estimated_market_value !== undefined
          ? formatCurrencyAmount(
              Number(inv.estimated_market_value),
              inv.currency || "USD"
            )
          : "—";
      case "price":
        return primary
          ? formatCurrencyAmount(Number(primary.listing_price ?? 0), primary.currency || "USD")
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
        if (!fee || fee.profit.estimatedProfit === null || fee.profit.estimatedProfit === undefined) {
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
        return primary && typeof primary.metadata?.listingTemplateName === "string"
          ? primary.metadata.listingTemplateName
          : "—";
      default:
        return null;
    }
  }

  return (
    <>
      {/* Desktop Table */}
      <div className="hidden overflow-x-auto rounded-xl border bg-card shadow-xs lg:block">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
            <tr>
              {hasColumn("card") && (
                <th className="min-w-[250px] px-4 py-3 text-left font-medium">Card</th>
              )}
              {hasColumn("quantity") && (
                <th className="min-w-[130px] px-4 py-3 text-left font-medium">
                  Available Quantity
                </th>
              )}
              {hasColumn("marketplace") && (
                <th className="min-w-[220px] px-4 py-3 text-left font-medium">Marketplaces</th>
              )}
              {hasColumn("set") && <th className="px-4 py-3 text-left font-medium">Set</th>}
              {hasColumn("rarity") && <th className="px-4 py-3 text-left font-medium">Rarity</th>}
              {hasColumn("finish") && <th className="px-4 py-3 text-left font-medium">Finish</th>}
              {hasColumn("condition") && (
                <th className="px-4 py-3 text-left font-medium">Condition</th>
              )}
              {hasColumn("sku") && <th className="px-4 py-3 text-left font-medium">SKU</th>}
              {hasColumn("marketValue") && (
                <th className="px-4 py-3 text-right font-medium">Market Value</th>
              )}
              {hasColumn("price") && (
                <th className="px-4 py-3 text-right font-medium">Listing Price</th>
              )}
              {hasColumn("fees") && (
                <th className="px-4 py-3 text-right font-medium">Estimated Fees</th>
              )}
              {hasColumn("estimatedProfit") && (
                <th className="px-4 py-3 text-right font-medium">Estimated Profit</th>
              )}
              {hasColumn("listingTemplate") && (
                <th className="px-4 py-3 text-left font-medium">Template</th>
              )}
              {hasColumn("status") && (
                <th className="px-4 py-3 text-left font-medium">Status</th>
              )}
              {hasColumn("actions") && (
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              )}
            </tr>
          </thead>
          <tbody>
            {groups.length === 0 ? (
              <TableEmptyRow
                colSpan={Math.max(1, visibleColumns.length)}
                title={
                  allGroupCount === 0
                    ? "No inventory yet"
                    : "No matching inventory items"
                }
                description={
                  allGroupCount === 0
                    ? "Add cards to inventory, then create listings to publish them across marketplaces."
                    : "Try clearing your search or switching filters."
                }
                action={
                  hasActiveFilters ? (
                    <Button type="button" size="xs" variant="outline" onClick={onResetFilters}>
                      <RotateCcw className="mr-1 h-3 w-3" />
                      Clear filters
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              groups.map((group) => {
                const expanded = expandedIds.has(group.inventoryItemId);
                const listingIds = new Set(group.publications.map((pub) => pub.listingId));
                const groupConflicts = conflicts
                  .filter(
                    (conflict) =>
                      conflict.status === "open" &&
                      (conflict.inventory_item_id === group.inventoryItemId ||
                        (conflict.listing_id ? listingIds.has(conflict.listing_id) : false))
                  )
                  .map((conflict) => conflict as unknown as Record<string, unknown>);
                const subtitle = [
                  group.inventory.set_name,
                  group.inventory.card_number ? `#${group.inventory.card_number}` : null,
                  group.inventory.game_slug?.toUpperCase(),
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <Fragment key={group.inventoryItemId}>
                    <tr
                      className={cn(
                        "border-b align-top transition-colors hover:bg-muted/25",
                        expanded && "bg-muted/20",
                        group.hasOversellRisk && "bg-destructive/[0.03]"
                      )}
                    >
                      {hasColumn("card") && (
                        <td className="px-4 py-4">
                          <div className="flex items-start gap-2.5">
                            <button
                              type="button"
                              onClick={() => toggleExpanded(group.inventoryItemId)}
                              className="mt-1 rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                              aria-label={
                                expanded
                                  ? `Collapse marketplace details for ${group.inventory.card_name}`
                                  : `Expand marketplace details for ${group.inventory.card_name}`
                              }
                              aria-expanded={expanded}
                            >
                              <ChevronDown
                                className={cn(
                                  "h-4 w-4 transition-transform",
                                  expanded && "rotate-180"
                                )}
                              />
                            </button>
                            <GroupThumbnail group={group} />
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => toggleExpanded(group.inventoryItemId)}
                                className="block max-w-full break-words text-left text-sm font-medium leading-snug text-foreground hover:underline focus:outline-none focus-visible:underline"
                              >
                                {group.inventory.card_name}
                              </button>
                              {subtitle && (
                                <p className="mt-1 break-words text-xs leading-snug text-muted-foreground">
                                  {subtitle}
                                </p>
                              )}
                              {group.inventory.condition && (
                                <p className="mt-0.5 text-[11px] text-muted-foreground">
                                  {formatConditionLabel(group.inventory.condition)}
                                  {group.inventory.finish
                                    ? ` · ${formatFinishLabel(group.inventory.finish)}`
                                    : ""}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                      )}
                      {hasColumn("quantity") && (
                        <td className="px-4 py-4">
                          <button
                            type="button"
                            onClick={() => toggleExpanded(group.inventoryItemId)}
                            className="text-left"
                            title="Available = Total stock - Reserved - Sold. Click to manage stock."
                          >
                            <span
                              className={cn(
                                "text-xl font-semibold tabular-nums",
                                group.numbers.availableQuantity <= 0 && "text-destructive"
                              )}
                            >
                              {group.numbers.availableQuantity}
                            </span>
                            <span className="mt-0.5 block text-[11px] text-muted-foreground">
                              Total {group.numbers.totalStock} · Reserved{" "}
                              {group.numbers.reservedQuantity} · Sold{" "}
                              {group.numbers.soldQuantity}
                            </span>
                          </button>
                        </td>
                      )}
                      {hasColumn("marketplace") && (
                        <td className="px-4 py-4">{renderBadges(group)}</td>
                      )}
                      {hasColumn("set") && (
                        <td className="max-w-[200px] break-words px-4 py-4 text-xs">
                          {renderOptionalCell(group, "set")}
                        </td>
                      )}
                      {hasColumn("rarity") && (
                        <td className="break-words px-4 py-4 text-xs">
                          {renderOptionalCell(group, "rarity")}
                        </td>
                      )}
                      {hasColumn("finish") && (
                        <td className="break-words px-4 py-4 text-xs">
                          {renderOptionalCell(group, "finish")}
                        </td>
                      )}
                      {hasColumn("condition") && (
                        <td className="break-words px-4 py-4 text-xs">
                          {renderOptionalCell(group, "condition")}
                        </td>
                      )}
                      {hasColumn("sku") && (
                        <td className="break-words px-4 py-4 text-xs">
                          {renderOptionalCell(group, "sku")}
                        </td>
                      )}
                      {hasColumn("marketValue") && (
                        <td className="whitespace-nowrap px-4 py-4 text-right text-xs tabular-nums">
                          {renderOptionalCell(group, "marketValue")}
                        </td>
                      )}
                      {hasColumn("price") && (
                        <td className="whitespace-nowrap px-4 py-4 text-right text-xs font-medium tabular-nums">
                          {renderOptionalCell(group, "price")}
                        </td>
                      )}
                      {hasColumn("fees") && (
                        <td className="whitespace-nowrap px-4 py-4 text-right text-xs">
                          {renderOptionalCell(group, "fees")}
                        </td>
                      )}
                      {hasColumn("estimatedProfit") && (
                        <td className="whitespace-nowrap px-4 py-4 text-right text-xs tabular-nums">
                          {renderOptionalCell(group, "estimatedProfit")}
                        </td>
                      )}
                      {hasColumn("listingTemplate") && (
                        <td className="max-w-[180px] break-words px-4 py-4 text-xs">
                          {renderOptionalCell(group, "listingTemplate")}
                        </td>
                      )}
                      {hasColumn("status") && (
                        <td className="px-4 py-4">{renderStatusCell(group)}</td>
                      )}
                      {hasColumn("actions") && (
                        <td className="px-4 py-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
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
                              <DropdownMenuContent align="end" className="w-52">
                                <DropdownMenuItem onClick={() => toggleExpanded(group.inventoryItemId)}>
                                  {expanded ? "Hide marketplace details" : "Show marketplace details"}
                                </DropdownMenuItem>
                                {group.primaryListing && (
                                  <>
                                    <DropdownMenuItem
                                      onClick={() => onOpenDetails(group.primaryListing!.id)}
                                    >
                                      View listing details
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      onClick={() => onEdit(group.primaryListing as unknown as ListingRow)}
                                    >
                                      <Pencil className="h-3.5 w-3.5" />
                                      Edit listing
                                    </DropdownMenuItem>
                                  </>
                                )}
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onClick={() => onSyncAction("all")}>
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  Sync all inventory
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </td>
                      )}
                    </tr>
                    {expanded && (
                      <tr className="border-b last:border-b-0">
                        <td colSpan={Math.max(1, visibleColumns.length)} className="p-0">
                          <ExpandedDetails
                            group={group}
                            feeEstimateById={feeEstimateById}
                            connections={connections}
                            openConflicts={groupConflicts}
                            busy={busy}
                            onOpenDetails={onOpenDetails}
                            onRowAction={onRowAction}
                            onEdit={onEdit}
                            onOpenBreakdown={onOpenBreakdown}
                            onInventoryQuantitySave={onInventoryQuantitySave}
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

      {/* Mobile Card List */}
      <div className="space-y-3 lg:hidden">
        {groups.length === 0 ? (
          <div className="rounded-xl border bg-card p-6 text-center">
            <p className="text-sm font-medium">
              {allGroupCount === 0 ? "No inventory yet" : "No matching inventory items"}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {allGroupCount === 0
                ? "Add cards to inventory, then create listings to publish them across marketplaces."
                : "Try clearing your search or switching filters."}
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
            const listingIds = new Set(group.publications.map((pub) => pub.listingId));
            const groupConflicts = conflicts
              .filter(
                (conflict) =>
                  conflict.status === "open" &&
                  (conflict.inventory_item_id === group.inventoryItemId ||
                    (conflict.listing_id ? listingIds.has(conflict.listing_id) : false))
              )
              .map((conflict) => conflict as unknown as Record<string, unknown>);
            const subtitle = [
              group.inventory.set_name,
              group.inventory.card_number ? `#${group.inventory.card_number}` : null,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <div
                key={group.inventoryItemId}
                className={cn(
                  "rounded-xl border bg-card p-3 shadow-xs",
                  group.hasOversellRisk && "border-destructive/40"
                )}
              >
                <div className="flex items-start gap-3">
                  <GroupThumbnail group={group} size="lg" />
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => toggleExpanded(group.inventoryItemId)}
                      className="block max-w-full break-words text-left text-sm font-medium leading-snug hover:underline"
                    >
                      {group.inventory.card_name}
                    </button>
                    {subtitle && (
                      <p className="mt-0.5 break-words text-xs text-muted-foreground">
                        {subtitle}
                      </p>
                    )}
                    <div className="mt-2">{renderBadges(group)}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleExpanded(group.inventoryItemId)}
                    className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                    aria-label={expanded ? "Collapse marketplace details" : "Expand marketplace details"}
                    aria-expanded={expanded}
                  >
                    <ChevronDown className={cn("h-4 w-4 transition-transform", expanded && "rotate-180")} />
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg bg-muted/30 px-3 py-2 text-xs">
                  <div>
                    <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                      Available quantity
                    </p>
                    <p
                      className={cn(
                        "text-lg font-semibold tabular-nums",
                        group.numbers.availableQuantity <= 0 && "text-destructive"
                      )}
                    >
                      {group.numbers.availableQuantity}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      Total {group.numbers.totalStock} · Reserved {group.numbers.reservedQuantity} · Sold{" "}
                      {group.numbers.soldQuantity}
                    </p>
                  </div>
                  <div className="text-right">{renderStatusCell(group)}</div>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                  {primaryAction(group)}
                </div>
                {expanded && (
                  <div className="mt-3 -mx-3 -mb-3 overflow-x-auto rounded-b-xl">
                    <ExpandedDetails
                      group={group}
                      feeEstimateById={feeEstimateById}
                      connections={connections}
                      openConflicts={groupConflicts}
                      busy={busy}
                      onOpenDetails={onOpenDetails}
                      onRowAction={onRowAction}
                      onEdit={onEdit}
                      onOpenBreakdown={onOpenBreakdown}
                      onInventoryQuantitySave={onInventoryQuantitySave}
                    />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </>
  );
}
