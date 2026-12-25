"use client";

import { useState } from "react";
import Link from "next/link";
import { ExternalLink, Pencil, Trash2 } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { StatusBadge } from "@/components/shared/status-badge";
import {
  CardImageLightbox,
  type CardLightboxImage,
} from "@/components/shared/card-image-lightbox";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import { ListingCardImage } from "@/components/listings/listing-card-image";
import { formatCurrencyAmount } from "@/lib/marketplaces/fee-schedules";
import { formatCurrencyValue } from "@/lib/pricing/currency";
import {
  buildCrossListingSummary,
  getListingActions,
  resolveExternalListingUrl,
  type ListingActionId,
} from "@/lib/listings/dashboard";
import {
  asProvider,
  formatConditionLabel,
  formatFinishLabel,
  getProviderDisplayName,
  resolveCatalogImage,
  resolveListingPrimaryImage,
  resolveListingTemplateName,
  unwrapSingle,
  type ListingRow,
} from "@/components/listings/listing-types";

interface ListingDetailsSheetProps {
  listing: ListingRow | null;
  allListings: ListingRow[];
  feeEstimate: {
    totalEstimatedFees: number | null;
    status: string;
    currency: string;
    profit: {
      estimatedProfit: number | null;
      estimatedMarginPct: number | null;
      acquisitionCost: number | null;
    };
    unavailableReason?: string | null;
  } | null;
  onOpenChange: (open: boolean) => void;
  onAction: (listing: ListingRow, action: ListingActionId) => void;
  onEdit: (listing: ListingRow) => void;
  onDelete: (listing: ListingRow) => void;
  canPublish: boolean;
}

function DetailRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border/60 py-2 last:border-b-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-right text-xs font-medium text-foreground">
        {children}
      </dd>
    </div>
  );
}

export function ListingDetailsSheet({
  listing,
  allListings,
  feeEstimate,
  onOpenChange,
  onAction,
  onEdit,
  onDelete,
  canPublish,
}: ListingDetailsSheetProps) {
  const [lightboxOpen, setLightboxOpen] = useState(false);

  if (!listing) return null;

  const conn = unwrapSingle(listing.connection);
  const inv = unwrapSingle(listing.inventory_item);
  const providerName = getProviderDisplayName(conn?.provider);
  const rawImage = resolveListingPrimaryImage(listing);
  const catalogImage = resolveCatalogImage(inv?.card_catalog);
  const lightboxImages: CardLightboxImage[] = [];
  if (rawImage) {
    lightboxImages.push({ src: rawImage, label: "Card Image", alt: listing.title });
  }
  if (catalogImage && catalogImage !== rawImage) {
    lightboxImages.push({
      src: catalogImage,
      label: "Catalog Reference",
      alt: listing.title,
    });
  }

  const statusKey = listing.last_error && listing.status !== "ended"
    ? "needs_attention"
    : undefined;
  const actions = getListingActions(listing.status, listing.last_error);
  const externalUrl = resolveExternalListingUrl(
    conn?.provider,
    listing.external_listing_id
  );

  const crossListing = buildCrossListingSummary(allListings).get(
    listing.inventory_item_id ?? inv?.id ?? ""
  );

  const metadataEntries = Object.entries(listing.metadata ?? {}).filter(
    ([, value]) => value !== null && value !== undefined && value !== ""
  );

  const listingTemplateName = resolveListingTemplateName(listing);
  const marketValue =
    inv?.estimated_market_value !== null &&
    inv?.estimated_market_value !== undefined
      ? Number(inv.estimated_market_value)
      : null;

  return (
    <Sheet open={Boolean(listing)} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full overflow-y-auto sm:max-w-md"
      >
        <SheetHeader className="border-b">
          <div className="flex items-start gap-3 pr-8">
            {rawImage || catalogImage ? (
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                className="relative h-24 w-17 shrink-0 cursor-zoom-in overflow-hidden rounded-lg"
                aria-label="Enlarge card image"
              >
                <ListingCardImage
                  urls={[rawImage, catalogImage]}
                  alt={listing.title}
                  className="h-full w-full rounded-lg"
                />
              </button>
            ) : (
              <ListingCardImage
                urls={[]}
                alt={listing.title}
                className="h-24 w-17 shrink-0"
              />
            )}
            <div className="min-w-0 space-y-1">
              <SheetTitle className="break-words text-base leading-snug">
                {listing.title}
              </SheetTitle>
              <SheetDescription className="break-words text-xs">
                {inv
                  ? [
                      inv.card_name,
                      inv.set_name,
                      inv.card_number ? `#${inv.card_number}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : listing.sku}
              </SheetDescription>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <StatusBadge
                  status={listing.status}
                  tone={statusKey ? "danger" : undefined}
                />
                <Badge variant="outline" className="gap-1 text-[10px]">
                  <MarketplaceIcon
                    provider={asProvider(conn?.provider)}
                    size="sm"
                    className="h-4 w-4 rounded-sm shadow-none ring-0"
                  />
                  {providerName}
                </Badge>
              </div>
            </div>
          </div>
        </SheetHeader>

        <div className="space-y-4 px-4 pb-4">
          {listing.last_error && (
            <Alert variant="destructive">
              <AlertDescription className="break-words text-xs">
                {listing.last_error}
              </AlertDescription>
            </Alert>
          )}

          <section>
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Listing Details
            </h3>
            <dl>
              <DetailRow label="Set">{inv?.set_name || "—"}</DetailRow>
              <DetailRow label="Rarity">{inv?.rarity || "—"}</DetailRow>
              <DetailRow label="Finish">
                {inv?.finish ? formatFinishLabel(inv.finish) : "—"}
              </DetailRow>
              <DetailRow label="Condition">
                {inv?.condition ? formatConditionLabel(inv.condition) : "—"}
              </DetailRow>
              <DetailRow label="SKU">
                <span className="font-mono text-[11px]">{listing.sku}</span>
              </DetailRow>
              <DetailRow label="Quantity">{listing.quantity}</DetailRow>
              <DetailRow label="Listing Price">
                {formatCurrencyValue(
                  Number(listing.listing_price),
                  listing.currency || "USD"
                )}
              </DetailRow>
              <DetailRow label="Market Value">
                {marketValue !== null
                  ? formatCurrencyAmount(marketValue, listing.currency || "USD")
                  : "—"}
              </DetailRow>
              <DetailRow label="Estimated Fees">
                {feeEstimate &&
                feeEstimate.status !== "unavailable" &&
                feeEstimate.totalEstimatedFees !== null
                  ? formatCurrencyAmount(
                      feeEstimate.totalEstimatedFees,
                      feeEstimate.currency
                    )
                  : "Estimate unavailable"}
              </DetailRow>
              <DetailRow label="Estimated Profit">
                {feeEstimate?.profit.estimatedProfit !== null &&
                feeEstimate?.profit.estimatedProfit !== undefined
                  ? formatCurrencyAmount(
                      feeEstimate.profit.estimatedProfit,
                      feeEstimate.currency
                    )
                  : "—"}
              </DetailRow>
              <DetailRow label="Listing Template">
                {listingTemplateName ?? "—"}
              </DetailRow>
            </dl>
          </section>

          {crossListing && crossListing.publications.length > 0 && (
            <section>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Cross-Listing Status
              </h3>
              <p className="mb-2 text-[11px] text-muted-foreground">
                {crossListing.isFullyPublished
                  ? "Published on every recorded marketplace."
                  : "Not fully published on all recorded marketplaces."}
              </p>
              <ul className="space-y-1.5">
                {crossListing.publications.map((pub) => (
                  <li
                    key={pub.listingId}
                    className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <MarketplaceIcon
                        provider={asProvider(pub.provider)}
                        size="sm"
                        className="h-5 w-5 rounded-sm shadow-none ring-0"
                      />
                      <span className="truncate">
                        {getProviderDisplayName(pub.provider)}
                      </span>
                    </span>
                    <StatusBadge status={pub.status} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Marketplace Metadata
            </h3>
            <dl>
              <DetailRow label="Marketplace">{providerName}</DetailRow>
              <DetailRow label="Region">{conn?.region || "—"}</DetailRow>
              <DetailRow label="Account">
                {conn?.account_identifier || conn?.shop_domain || "—"}
              </DetailRow>
              <DetailRow label="Connection Status">
                {conn?.status || "unknown"}
              </DetailRow>
              <DetailRow label="External Listing ID">
                <span className="break-all font-mono text-[11px]">
                  {listing.external_listing_id || "—"}
                </span>
              </DetailRow>
              <DetailRow label="External Offer ID">
                <span className="break-all font-mono text-[11px]">
                  {listing.external_offer_id || "—"}
                </span>
              </DetailRow>
              <DetailRow label="Last Synced">
                {listing.last_synced_at
                  ? new Date(listing.last_synced_at).toLocaleString()
                  : "—"}
              </DetailRow>
            </dl>
            {externalUrl && (
              <a
                href={externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                Open marketplace listing
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {metadataEntries.length > 0 && (
              <pre className="mt-2 max-h-48 overflow-auto rounded-md border bg-muted/40 p-2 text-[10px] leading-relaxed text-muted-foreground">
                {JSON.stringify(Object.fromEntries(metadataEntries), null, 2)}
              </pre>
            )}
          </section>

          <p className="text-[11px] text-muted-foreground">
            Need to change the card details?{" "}
            <Link href="/inventory" className="font-medium text-primary underline">
              Edit inventory item
            </Link>
          </p>
        </div>

        <SheetFooter className="border-t">
          <div className="flex flex-wrap gap-2">
            {actions.map((action) => (
              <Button
                key={action.id}
                type="button"
                size="sm"
                variant={action.primary ? "default" : "outline"}
                disabled={
                  !canPublish &&
                  (action.id === "publish" ||
                    action.id === "retry" ||
                    action.id === "relist" ||
                    action.id === "end")
                }
                onClick={() => onAction(listing, action.id)}
              >
                {action.label}
              </Button>
            ))}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onEdit(listing)}
            >
              <Pencil className="mr-1.5 h-3.5 w-3.5" />
              Edit
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              onClick={() => onDelete(listing)}
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />
              Delete
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>

      {lightboxOpen && lightboxImages.length > 0 && (
        <CardImageLightbox
          open={lightboxOpen}
          onOpenChange={setLightboxOpen}
          images={lightboxImages}
          title={listing.title}
          subtitle={
            inv
              ? [inv.set_name, inv.card_number ? `#${inv.card_number}` : null]
                  .filter(Boolean)
                  .join(" · ")
              : undefined
          }
        />
      )}
    </Sheet>
  );
}
