"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  Download,
  Gauge,
  ImageOff,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings2,
  StopCircle,
  Trash2,
  X,
  ZoomIn,
} from "lucide-react";
import { ListingLimitsFields } from "@/components/marketplaces/listing-limits-fields";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import {
  FeeBreakdownDialog,
  type FeeBreakdownListingTarget,
} from "@/components/listings/fee-breakdown-dialog";
import {
  calculateMarketplaceEstimatedFees,
  extractConnectionFeeOverride,
  formatCurrencyAmount,
} from "@/lib/marketplaces/fee-schedules";
import {
  EMPTY_LISTING_LIMITS,
  formatListingLimitsSummary,
  getListingLimitBlockMessage,
  type ListingLimitStatus,
  type ListingLimits,
} from "@/lib/marketplaces/listing-limits";
import { Badge } from "@/components/ui/badge";
import { exportListingsForProvider } from "@/lib/marketplaces/adapters";
import { StatusBadge } from "@/components/shared/status-badge";
import { PageHeader } from "@/components/shared/page-header";
import { TableEmptyRow } from "@/components/shared/table-empty-row";
import {
  CardImageLightbox,
  type CardLightboxImage,
} from "@/components/shared/card-image-lightbox";
import { EbayPublishDialog } from "@/components/marketplaces/ebay-publish-dialog";
import { generateEbayListingDescription } from "@/lib/marketplaces/ebay";
import type { MarketplaceProvider } from "@/lib/marketplaces/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { cn } from "@/lib/utils";

interface ConnectionOption {
  id: string;
  provider: string;
  region: string;
  status: string;
  account_identifier?: string | null;
  shop_domain?: string | null;
  settings?: Record<string, unknown> | null;
  policies?: Record<string, unknown> | null;
}

interface CatalogImageRef {
  image_url: string | null;
}

interface InventoryOption {
  id: string;
  sku: string;
  card_name: string;
  game_slug: string;
  set_name: string | null;
  card_number: string | null;
  condition: string;
  quantity: number;
  reserved_quantity: number;
  listing_price: number | null;
  estimated_market_value: number | null;
  image_url?: string | null;
  card_catalog?: CatalogImageRef | CatalogImageRef[] | null;
}

interface ListingInventoryItem {
  id: string;
  card_name: string;
  game_slug: string;
  set_name: string | null;
  card_number: string | null;
  condition: string;
  acquisition_cost?: number | null;
  image_url?: string | null;
  card_catalog?: CatalogImageRef | CatalogImageRef[] | null;
}

interface ListingRow {
  id: string;
  connection_id?: string | null;
  sku: string;
  title: string;
  listing_price: number;
  currency: string;
  quantity: number;
  status: string;
  external_offer_id?: string | null;
  external_listing_id: string | null;
  applied_policies?: Record<string, unknown> | null;
  last_synced_at: string | null;
  last_error: string | null;
  created_at?: string | null;
  metadata?: Record<string, unknown> | null;
  connection: ConnectionOption | ConnectionOption[] | null;
  inventory_item: ListingInventoryItem | ListingInventoryItem[] | null;
}

interface ListingsWorkspaceProps {
  initialListings: ListingRow[];
  connections: ConnectionOption[];
  inventoryItems: InventoryOption[];
  businessName: string;
}

type SortField =
  | "newest"
  | "marketplace"
  | "title"
  | "sku"
  | "price"
  | "fees"
  | "quantity"
  | "status";

type SortDirection = "asc" | "desc";

const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  ebay: "eBay",
  shopify: "Shopify",
  tcgplayer: "TCGplayer",
  whatnot: "Whatnot",
  mana_pool: "Mana Pool",
  misprint: "Misprint",
  square: "Square",
  wix: "Wix",
  woocommerce: "WooCommerce",
};

const VALID_PROVIDERS = new Set<string>(Object.keys(PROVIDER_DISPLAY_NAMES));

function asProvider(value: string | undefined | null): MarketplaceProvider {
  if (value && VALID_PROVIDERS.has(value)) {
    return value as MarketplaceProvider;
  }
  return "square";
}

function getProviderDisplayName(provider: string | undefined | null): string {
  if (!provider) return "Unknown";
  return PROVIDER_DISPLAY_NAMES[provider] ?? provider.replace(/_/g, " ");
}

function unwrapSingle<T>(val: T | T[] | null | undefined): T | null {
  if (!val) return null;
  return Array.isArray(val) ? val[0] ?? null : val;
}

function resolveCatalogImage(
  catalog: CatalogImageRef | CatalogImageRef[] | null | undefined
): string | null {
  const single = unwrapSingle(catalog);
  return single?.image_url ?? null;
}

function resolveListingImages(listing: ListingRow): {
  primaryUrl: string | null;
  lightboxImages: CardLightboxImage[];
} {
  const inv = unwrapSingle(listing.inventory_item);
  const scannedImg = inv?.image_url ?? null;
  const catalogImg = resolveCatalogImage(inv?.card_catalog);
  const meta = listing.metadata;
  let metaImg: string | null = null;
  if (meta && typeof meta === "object") {
    if (typeof meta.imageUrl === "string" && meta.imageUrl) {
      metaImg = meta.imageUrl;
    } else if (typeof meta.image_url === "string" && meta.image_url) {
      metaImg = meta.image_url;
    }
  }

  const primaryUrl = scannedImg || catalogImg || metaImg || null;
  const lightboxImages: CardLightboxImage[] = [];
  if (scannedImg) {
    lightboxImages.push({
      src: scannedImg,
      label: catalogImg && catalogImg !== scannedImg ? "Scanned Front" : "Card Image",
      alt: listing.title,
    });
  }
  if (catalogImg && catalogImg !== scannedImg) {
    lightboxImages.push({
      src: catalogImg,
      label: scannedImg ? "Catalog Reference" : "Card Image",
      alt: listing.title,
    });
  }
  if (!scannedImg && !catalogImg && metaImg) {
    lightboxImages.push({
      src: metaImg,
      label: "Card Image",
      alt: listing.title,
    });
  }

  return { primaryUrl, lightboxImages };
}

function ListingCardThumbnail({
  listing,
  subtitle,
}: {
  listing: ListingRow;
  subtitle?: string;
}) {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const { primaryUrl, lightboxImages } = resolveListingImages(listing);

  if (!primaryUrl) {
    return (
      <div
        className="flex h-12 w-9 shrink-0 items-center justify-center rounded-md border border-dashed bg-muted/40 text-muted-foreground/50"
        title="No card image available"
      >
        <ImageOff className="h-3.5 w-3.5" />
      </div>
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
        className="group/thumb relative h-12 w-9 shrink-0 cursor-zoom-in overflow-hidden rounded-md border bg-muted shadow-2xs transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Enlarge card image for ${listing.title}`}
        title="Click to enlarge card image"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={primaryUrl}
          alt={listing.title}
          loading="lazy"
          className="h-full w-full object-cover"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/0 text-white opacity-0 transition-all group-hover/thumb:bg-black/45 group-hover/thumb:opacity-100 group-focus-visible/thumb:bg-black/45 group-focus-visible/thumb:opacity-100"
        >
          <ZoomIn className="h-3.5 w-3.5 drop-shadow" />
        </span>
      </button>

      {lightboxOpen && lightboxImages.length > 0 && (
        <CardImageLightbox
          open={lightboxOpen}
          onOpenChange={setLightboxOpen}
          images={lightboxImages}
          title={listing.title}
          subtitle={subtitle}
        />
      )}
    </>
  );
}

function resolveInventoryImageUrl(inv: InventoryOption): string | null {
  return inv.image_url || resolveCatalogImage(inv.card_catalog) || null;
}

function formatConditionLabel(condition: string | undefined | null): string {
  if (!condition) return "";
  return condition
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function ListingsWorkspace({
  initialListings,
  connections,
  inventoryItems,
  businessName,
}: ListingsWorkspaceProps) {
  const [listings, setListings] = useState<ListingRow[]>(initialListings);
  const [statusFilter, setStatusFilter] = useState("all");
  const [marketplaceFilter, setMarketplaceFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortField, setSortField] = useState<SortField>("newest");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [exportProvider, setExportProvider] = useState<
    MarketplaceProvider | "ebay_drafts"
  >("ebay_drafts");
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeSearch, setComposeSearch] = useState("");
  const [ebayPublishOpen, setEbayPublishOpen] = useState(false);
  const [selectedConnectionId, setSelectedConnectionId] = useState(
    connections[0]?.id ?? ""
  );
  const [selectedInvIds, setSelectedInvIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [limitError, setLimitError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [limitStatuses, setLimitStatuses] = useState<ListingLimitStatus[]>([]);
  const [limitsOpen, setLimitsOpen] = useState(false);
  const [limitsBusy, setLimitsBusy] = useState(false);
  const [limitDrafts, setLimitDrafts] = useState<Record<string, ListingLimits>>(
    {}
  );

  // Edit single listing inline dialog
  const [editListing, setEditListing] = useState<ListingRow | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [feeBreakdownTarget, setFeeBreakdownTarget] =
    useState<FeeBreakdownListingTarget | null>(null);
  const [editQty, setEditQty] = useState("");

  async function refreshListings() {
    const res = await fetch("/api/listings");
    if (res.ok) {
      const json = await res.json();
      setListings(json.listings ?? []);
    }
  }

  async function refreshLimitStatuses(): Promise<ListingLimitStatus[]> {
    const res = await fetch("/api/listings/limits");
    if (!res.ok) return limitStatuses;
    const json = await res.json();
    const statuses = (json.statuses ?? []) as ListingLimitStatus[];
    setLimitStatuses(statuses);
    return statuses;
  }

  useEffect(() => {
    let cancelled = false;
    fetch("/api/listings/limits")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!cancelled && json) setLimitStatuses(json.statuses ?? []);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  async function openLimitSettings() {
    setError(null);
    setInfo(null);
    const statuses = await refreshLimitStatuses();
    const drafts: Record<string, ListingLimits> = {};
    for (const conn of connections) {
      const found = statuses.find((s) => s.connectionId === conn.id);
      drafts[conn.id] = found
        ? { ...found.limits }
        : { ...EMPTY_LISTING_LIMITS };
    }
    setLimitDrafts(drafts);
    setLimitsOpen(true);
  }

  async function handleSaveLimits(e: React.FormEvent) {
    e.preventDefault();
    setLimitsBusy(true);
    setError(null);
    setInfo(null);
    try {
      for (const conn of connections) {
        const draft = limitDrafts[conn.id] ?? EMPTY_LISTING_LIMITS;
        const res = await fetch(`/api/marketplaces/${conn.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "update",
            settings: { listingLimits: draft },
          }),
        });
        if (!res.ok) {
          const json = await res.json().catch(() => ({}));
          setError(
            json.error || `Could not save listing limits for ${conn.provider}.`
          );
          return;
        }
      }
      setLimitsOpen(false);
      setLimitError(null);
      setInfo("Listing limits updated.");
      await refreshLimitStatuses();
    } catch {
      setError("Network error while saving listing limits.");
    } finally {
      setLimitsBusy(false);
    }
  }

  async function handleComposeDrafts(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedConnectionId || selectedInvIds.size === 0) return;

    if (
      selectedLimitStatus &&
      selectedLimitStatus.effectiveRemaining !== null &&
      selectedInvIds.size > selectedLimitStatus.effectiveRemaining
    ) {
      const label = getProviderDisplayName(selectedConnection?.provider);
      const msg =
        selectedLimitStatus.effectiveRemaining <= 0
          ? `${getListingLimitBlockMessage(selectedLimitStatus, label)} Modify your listing limits to continue.`
          : `You selected ${selectedInvIds.size} listings for ${label}, but only ${selectedLimitStatus.effectiveRemaining} remain in your current limit period. Reduce your selection or modify your listing limits.`;
      setLimitError(msg);
      return;
    }

    setBusy(true);
    setError(null);
    setLimitError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/listings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: selectedConnectionId,
          inventoryItemIds: Array.from(selectedInvIds),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (res.status === 429 || json.limitExceeded) {
          setLimitError(
            json.error ||
              "Listing limit reached. Modify your listing limits to continue."
          );
        } else {
          setError(json.error || "Could not create draft listings.");
        }
        return;
      }
      setComposeOpen(false);
      setSelectedInvIds(new Set());
      setInfo(
        `Created ${json.createdCount} draft listing(s)${json.skipped?.length ? ` (${json.skipped.length} skipped)` : ""}.`
      );
      await Promise.all([refreshListings(), refreshLimitStatuses()]);
    } finally {
      setBusy(false);
    }
  }

  async function handleListingAction(
    listing: ListingRow,
    action: "publish" | "end"
  ) {
    setError(null);
    setLimitError(null);
    setInfo(null);

    if (action === "publish") {
      const conn = unwrapSingle(listing.connection);
      const status = conn
        ? limitStatuses.find((s) => s.connectionId === conn.id)
        : undefined;
      if (
        status &&
        status.effectiveRemaining !== null &&
        status.effectiveRemaining <= 0
      ) {
        setLimitError(
          `${getListingLimitBlockMessage(status, getProviderDisplayName(conn?.provider))} Modify your listing limits to publish more listings.`
        );
        return;
      }
    }

    setBusy(true);
    try {
      const res = await fetch(`/api/listings/${listing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (res.status === 429 || json.limitExceeded) {
          setLimitError(
            json.error ||
              "Listing limit reached. Modify your listing limits to continue."
          );
        } else {
          setError(json.error || `Failed to ${action} listing.`);
        }
        return;
      }
      setInfo(
        action === "publish" ? "Listing published." : "Listing ended."
      );
      await Promise.all([refreshListings(), refreshLimitStatuses()]);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editListing) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/listings/${editListing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: editTitle,
          listing_price: Number(editPrice) || 0,
          quantity: Math.max(0, Number(editQty) || 0),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Failed to update listing.");
        return;
      }
      setEditListing(null);
      await refreshListings();
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(listingId: string) {
    const res = await fetch(`/api/listings/${listingId}`, { method: "DELETE" });
    if (res.ok) await refreshListings();
  }

  async function handleExportCsv() {
    setError(null);
    setLimitError(null);
    setInfo(null);
    const isEbayDrafts = exportProvider === "ebay_drafts";
    const resolvedProvider: MarketplaceProvider = isEbayDrafts
      ? "ebay"
      : exportProvider;
    const providerLabel = isEbayDrafts
      ? "eBay Seller Hub Drafts"
      : getProviderDisplayName(resolvedProvider);
    const status =
      limitStatuses.find((s) => s.provider === resolvedProvider) ?? null;
    const ebayConnRegion =
      connections.find((c) => c.provider === "ebay")?.region ?? null;
    const rows = visibleListings;

    if (status && status.effectiveRemaining !== null) {
      if (status.effectiveRemaining <= 0) {
        setLimitError(
          `${getListingLimitBlockMessage(status, providerLabel)} Modify your listing limits to export more listings.`
        );
        return;
      }
      if (rows.length > status.effectiveRemaining) {
        setLimitError(
          `Cannot export ${rows.length} listings to ${providerLabel}: only ${status.effectiveRemaining} listing${status.effectiveRemaining === 1 ? "" : "s"} remaining in your current limit period. Filter fewer listings or modify your listing limits.`
        );
        return;
      }
    }

    if (status) {
      const recordRes = await fetch("/api/listings/limits/record", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: status.connectionId,
          quantity: rows.length,
        }),
      });
      if (!recordRes.ok) {
        const json = await recordRes.json().catch(() => ({}));
        if (recordRes.status === 429) {
          setLimitError(
            `${json.error || `Listing limit reached for ${providerLabel}.`} Modify your listing limits to continue.`
          );
        } else {
          setError(json.error || `Could not record ${providerLabel} export.`);
        }
        return;
      }
    }

    const { csv, filename } = exportListingsForProvider(
      resolvedProvider,
      rows.map((l) => {
        const inv = unwrapSingle(l.inventory_item);
        const { primaryUrl } = resolveListingImages(l);
        return {
          sku: l.sku,
          title: l.title,
          card_name: inv?.card_name ?? l.title,
          game_slug: inv?.game_slug ?? "pokemon",
          set_name: inv?.set_name ?? null,
          card_number: inv?.card_number ?? null,
          rarity: null,
          finish: null,
          condition: inv?.condition ?? "near_mint",
          language: "en",
          quantity: l.quantity,
          listing_price: Number(l.listing_price),
          estimated_market_value: null,
          currency: l.currency,
          image_url: primaryUrl,
          description: inv
            ? generateEbayListingDescription({
                sku: l.sku,
                cardName: inv.card_name,
                gameSlug: inv.game_slug,
                setName: inv.set_name,
                cardNumber: inv.card_number,
                condition: inv.condition,
                quantity: l.quantity,
                listingPrice: Number(l.listing_price),
                currency: l.currency,
              })
            : l.title,
        };
      }),
      {
        ebayAction: isEbayDrafts ? "Draft" : "Add",
        ebayRegion: ebayConnRegion,
      }
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    if (status) {
      await refreshLimitStatuses();
      setInfo(
        isEbayDrafts
          ? `Exported ${rows.length} listing${rows.length === 1 ? "" : "s"} to eBay Seller Hub Drafts CSV. Upload it in Seller Hub → Reports → Uploads.`
          : `Exported ${rows.length} listing${rows.length === 1 ? "" : "s"} to ${providerLabel} CSV.`
      );
    }
  }

  // Memoized per-listing marketplace fee estimates (recalculates automatically on any listing change)
  const feeEstimateById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof calculateMarketplaceEstimatedFees>>();
    for (const l of listings) {
      const conn = unwrapSingle(l.connection);
      const inv = unwrapSingle(l.inventory_item);
      const acqCost =
        inv?.acquisition_cost !== null && inv?.acquisition_cost !== undefined
          ? Number(inv.acquisition_cost)
          : null;
      map.set(
        l.id,
        calculateMarketplaceEstimatedFees({
          provider: conn?.provider,
          region: conn?.region || "US",
          currency: l.currency || "USD",
          listingPrice: Number(l.listing_price),
          acquisitionCost: acqCost,
          connectionOverride: extractConnectionFeeOverride(conn?.settings),
        })
      );
    }
    return map;
  }, [listings]);

  // Build marketplace filter pills from both active connections and existing listings
  const marketplaceCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of connections) {
      if (!counts.has(c.provider)) counts.set(c.provider, 0);
    }
    for (const l of listings) {
      const conn = unwrapSingle(l.connection);
      const provider = conn?.provider;
      if (provider) {
        counts.set(provider, (counts.get(provider) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0]);
    });
  }, [connections, listings]);

  const providerConnectionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of connections) {
      counts.set(c.provider, (counts.get(c.provider) ?? 0) + 1);
    }
    return counts;
  }, [connections]);

  const visibleListings = (() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = listings.filter((l) => {
      const conn = unwrapSingle(l.connection);
      if (statusFilter !== "all" && l.status !== statusFilter) return false;
      if (marketplaceFilter !== "all" && conn?.provider !== marketplaceFilter) {
        return false;
      }
      if (!q) return true;
      const inv = unwrapSingle(l.inventory_item);
      return (
        l.title.toLowerCase().includes(q) ||
        l.sku.toLowerCase().includes(q) ||
        (inv?.card_name?.toLowerCase().includes(q) ?? false) ||
        (inv?.set_name?.toLowerCase().includes(q) ?? false) ||
        (inv?.card_number?.toLowerCase().includes(q) ?? false) ||
        (conn?.provider?.toLowerCase().includes(q) ?? false) ||
        getProviderDisplayName(conn?.provider).toLowerCase().includes(q)
      );
    });

    const dir = sortDirection === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sortField === "newest") {
        const tA = a.created_at ? new Date(a.created_at).getTime() : 0;
        const tB = b.created_at ? new Date(b.created_at).getTime() : 0;
        return (tA - tB) * dir;
      }
      if (sortField === "marketplace") {
        const pA = getProviderDisplayName(unwrapSingle(a.connection)?.provider);
        const pB = getProviderDisplayName(unwrapSingle(b.connection)?.provider);
        const cmp = pA.localeCompare(pB);
        return cmp !== 0 ? cmp * dir : a.title.localeCompare(b.title);
      }
      if (sortField === "title") {
        return a.title.localeCompare(b.title) * dir;
      }
      if (sortField === "sku") {
        return a.sku.localeCompare(b.sku) * dir;
      }
      if (sortField === "price") {
        return (Number(a.listing_price) - Number(b.listing_price)) * dir;
      }
      if (sortField === "fees") {
        const fA = feeEstimateById.get(a.id)?.totalEstimatedFees ?? -1;
        const fB = feeEstimateById.get(b.id)?.totalEstimatedFees ?? -1;
        return (fA - fB) * dir;
      }
      if (sortField === "quantity") {
        return (a.quantity - b.quantity) * dir;
      }
      if (sortField === "status") {
        return a.status.localeCompare(b.status) * dir;
      }
      return 0;
    });
  })();

  const hasActiveFilters = Boolean(
    searchQuery.trim() || statusFilter !== "all" || marketplaceFilter !== "all"
  );

  function resetFilters() {
    setSearchQuery("");
    setStatusFilter("all");
    setMarketplaceFilter("all");
  }

  const visibleSummary = useMemo(() => {
    let totalUnits = 0;
    let totalValue = 0;
    const currencies = new Set<string>();
    for (const l of visibleListings) {
      totalUnits += l.quantity;
      totalValue += Number(l.listing_price) * l.quantity;
      if (l.currency) currencies.add(l.currency);
    }
    const singleCurrency = currencies.size === 1 ? Array.from(currencies)[0] : null;
    return { totalUnits, totalValue, singleCurrency };
  }, [visibleListings]);

  function toggleColumnSort(field: SortField) {
    if (sortField === field) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDirection(
        field === "price" ||
          field === "fees" ||
          field === "quantity" ||
          field === "newest"
          ? "desc"
          : "asc"
      );
    }
  }

  function renderSortIcon(field: SortField) {
    if (sortField !== field) {
      return <ArrowUpDown className="ml-1 inline h-3 w-3 opacity-40" />;
    }
    return sortDirection === "asc" ? (
      <ArrowUp className="ml-1 inline h-3 w-3 text-primary" />
    ) : (
      <ArrowDown className="ml-1 inline h-3 w-3 text-primary" />
    );
  }

  const exportProviderItems: Record<string, string> = {
    ebay_drafts: "eBay Drafts CSV",
    ebay: "eBay Live CSV",
    tcgplayer: "TCGplayer CSV",
    shopify: "Shopify CSV",
    whatnot: "Whatnot CSV",
    mana_pool: "Mana Pool CSV",
    misprint: "Misprint CSV",
    square: "Square CSV",
    wix: "Wix CSV",
    woocommerce: "WooCommerce CSV",
  };
  const listingStatusItems: Record<string, string> = {
    all: "All Statuses",
    draft: "Draft",
    active: "Active",
    ended: "Ended",
    error: "Error",
  };
  const sortSelectValue = `${sortField}:${sortDirection}`;
  const sortItems: Record<string, string> = {
    "newest:desc": "Newest first",
    "newest:asc": "Oldest first",
    "marketplace:asc": "Marketplace (A–Z)",
    "marketplace:desc": "Marketplace (Z–A)",
    "title:asc": "Title (A–Z)",
    "title:desc": "Title (Z–A)",
    "sku:asc": "SKU (A–Z)",
    "sku:desc": "SKU (Z–A)",
    "price:desc": "Price: High to Low",
    "price:asc": "Price: Low to High",
    "fees:desc": "Estimated Fees: High to Low",
    "fees:asc": "Estimated Fees: Low to High",
    "quantity:desc": "Qty: High to Low",
    "quantity:asc": "Qty: Low to High",
    "status:asc": "Status (A–Z)",
    "status:desc": "Status (Z–A)",
  };

  const connectionItems = Object.fromEntries(
    connections.map((c) => [
      c.id,
      `${getProviderDisplayName(c.provider)} (${c.region})${c.account_identifier ? ` · ${c.account_identifier}` : ""}`,
    ])
  );
  const selectedConnection =
    connections.find((c) => c.id === selectedConnectionId) ?? null;
  const selectedLimitStatus = selectedConnection
    ? limitStatuses.find((s) => s.connectionId === selectedConnection.id) ?? null
    : null;
  const composeOverLimit =
    selectedLimitStatus !== null &&
    selectedLimitStatus.effectiveRemaining !== null &&
    selectedInvIds.size > selectedLimitStatus.effectiveRemaining;
  const exhaustedStatuses = limitStatuses.filter(
    (s) => s.effectiveRemaining === 0
  );

  const filteredComposeInventory = useMemo(() => {
    const q = composeSearch.trim().toLowerCase();
    if (!q) return inventoryItems;
    return inventoryItems.filter(
      (i) =>
        i.card_name.toLowerCase().includes(q) ||
        i.sku.toLowerCase().includes(q) ||
        (i.set_name?.toLowerCase().includes(q) ?? false)
    );
  }, [inventoryItems, composeSearch]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Listings"
        description={`${businessName} · Compose, filter, publish, and export multichannel listings from centralized inventory.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Listings" },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              className="h-9"
              nativeButton={false}
              render={<Link href="/listings/studio" />}
            >
              <Send className="mr-1.5 h-3.5 w-3.5" />
              Open Listing Studio
            </Button>
            <Select
              items={exportProviderItems}
              value={exportProvider}
              onValueChange={(v) => {
                if (v) {
                  setExportProvider(v as MarketplaceProvider | "ebay_drafts");
                }
              }}
            >
              <SelectTrigger
                className="h-9 w-40 text-xs"
                aria-label="Export provider"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(exportProviderItems).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              size="sm"
              variant="outline"
              className="h-9"
              disabled={visibleListings.length === 0}
              onClick={handleExportCsv}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              Export CSV
            </Button>
            {connections.some((c) => c.provider === "ebay") && (
              <Button
                size="sm"
                variant="secondary"
                className="h-9"
                onClick={() => setEbayPublishOpen(true)}
              >
                <Send className="mr-1.5 h-3.5 w-3.5" />
                Publish to eBay
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className={cn(
                "h-9",
                exhaustedStatuses.length > 0 &&
                  "border-destructive/50 text-destructive hover:bg-destructive/5"
              )}
              disabled={connections.length === 0}
              onClick={openLimitSettings}
            >
              <Gauge className="mr-1.5 h-3.5 w-3.5" />
              Listing Limits
              {exhaustedStatuses.length > 0 && (
                <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground tabular-nums">
                  {exhaustedStatuses.length}
                </span>
              )}
            </Button>
            <Button
              size="sm"
              className="h-9"
              disabled={connections.length === 0}
              onClick={() => setComposeOpen(true)}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Compose Listings
            </Button>
          </div>
        }
      />

      {connections.length === 0 && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="text-xs">
            Configure at least one marketplace connection (such as eBay or a CSV
            channel) in{" "}
            <Link href="/marketplaces" className="font-medium underline">
              Marketplaces
            </Link>{" "}
            before composing listings.
          </AlertDescription>
        </Alert>
      )}

      {/* Prominent Limit Exceeded Error Banner with Modify Limits CTA */}
      {limitError && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
            <div>
              <AlertTitle className="text-xs font-semibold">
                Listing Limit Reached
              </AlertTitle>
              <AlertDescription className="text-xs">
                {limitError}
              </AlertDescription>
            </div>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={openLimitSettings}
              className="shrink-0 border-destructive/40 bg-background text-destructive hover:bg-destructive/10"
            >
              <Settings2 className="mr-1 h-3 w-3" />
              Modify Limits
            </Button>
          </div>
        </Alert>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
      {info && (
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription className="text-xs">{info}</AlertDescription>
        </Alert>
      )}

      {/* Marketplace Listings Card with Marketplace Filters, Search, and Sorting */}
      <Card className="overflow-hidden shadow-xs">
        <CardHeader className="space-y-3 border-b bg-card pb-3.5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-base">Marketplace Listings</CardTitle>
              <Badge variant="secondary" className="text-[11px] tabular-nums">
                {visibleListings.length}
                {visibleListings.length !== listings.length
                  ? ` of ${listings.length}`
                  : ""}
              </Badge>
              {visibleListings.length > 0 && (
                <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline">
                  · {visibleSummary.totalUnits}{" "}
                  {visibleSummary.totalUnits === 1 ? "unit" : "units"}
                  {visibleSummary.singleCurrency
                    ? ` · ${visibleSummary.singleCurrency} $${visibleSummary.totalValue.toFixed(2)}`
                    : ""}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-60">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search title, card, SKU, set..."
                  className="h-8 pl-8 pr-7 text-xs"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label="Clear search"
                    className="absolute right-2 top-2 text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <Select
                items={listingStatusItems}
                value={statusFilter}
                onValueChange={(v) => {
                  if (v) setStatusFilter(v);
                }}
              >
                <SelectTrigger
                  className="h-8 w-36 text-xs"
                  aria-label="Filter listings by status"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(listingStatusItems).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                items={sortItems}
                value={sortSelectValue}
                onValueChange={(v) => {
                  if (!v) return;
                  const [f, d] = v.split(":");
                  setSortField(f as SortField);
                  setSortDirection(d as SortDirection);
                }}
              >
                <SelectTrigger
                  className="h-8 w-44 text-xs"
                  aria-label="Sort listings"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(sortItems).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {hasActiveFilters && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={resetFilters}
                  className="h-8 text-xs text-muted-foreground hover:text-foreground"
                >
                  <RotateCcw className="mr-1 h-3 w-3" />
                  Reset
                </Button>
              )}
            </div>
          </div>

          {/* Marketplace Filter Pills with Favicons */}
          {marketplaceCounts.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMarketplaceFilter("all")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  marketplaceFilter === "all"
                    ? "border-primary bg-primary text-primary-foreground shadow-2xs"
                    : "bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
                )}
              >
                All Marketplaces
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.2 text-[10px] tabular-nums",
                    marketplaceFilter === "all"
                      ? "bg-primary-foreground/20 text-primary-foreground"
                      : "bg-muted text-muted-foreground"
                  )}
                >
                  {listings.length}
                </span>
              </button>

              {marketplaceCounts.map(([provider, count]) => {
                const active = marketplaceFilter === provider;
                return (
                  <button
                    key={provider}
                    type="button"
                    onClick={() => setMarketplaceFilter(provider)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                      active
                        ? "border-primary bg-primary/10 text-primary shadow-2xs"
                        : "bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
                    )}
                  >
                    <MarketplaceIcon
                      provider={asProvider(provider)}
                      size="sm"
                      className="h-4 w-4 rounded-sm shadow-none ring-0"
                    />
                    {getProviderDisplayName(provider)}
                    <span
                      className={cn(
                        "rounded-full px-1.5 py-0.2 text-[10px] tabular-nums",
                        active
                          ? "bg-primary/15 text-primary"
                          : "bg-muted text-muted-foreground"
                      )}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </CardHeader>

        <CardContent className="p-0">
          <div className="max-h-[700px] overflow-x-auto overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 border-b bg-muted/95 text-xs text-muted-foreground backdrop-blur">
                <tr>
                  <th className="w-[68px] pl-4 pr-2 py-2.5 text-left font-medium">
                    Card
                  </th>
                  <th
                    className="w-[96px] px-3 py-2.5 text-center font-medium"
                    aria-sort={
                      sortField === "marketplace"
                        ? sortDirection === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      onClick={() => toggleColumnSort("marketplace")}
                      className="inline-flex items-center hover:text-foreground"
                    >
                      Market
                      {renderSortIcon("marketplace")}
                    </button>
                  </th>
                  <th
                    className="px-3 py-2.5 text-left font-medium"
                    aria-sort={
                      sortField === "title"
                        ? sortDirection === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      onClick={() => toggleColumnSort("title")}
                      className="inline-flex items-center hover:text-foreground"
                    >
                      Title
                      {renderSortIcon("title")}
                    </button>
                  </th>
                  <th
                    className="px-3 py-2.5 text-left font-medium"
                    aria-sort={
                      sortField === "sku"
                        ? sortDirection === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      onClick={() => toggleColumnSort("sku")}
                      className="inline-flex items-center hover:text-foreground"
                    >
                      SKU
                      {renderSortIcon("sku")}
                    </button>
                  </th>
                  <th
                    className="px-3 py-2.5 text-right font-medium"
                    aria-sort={
                      sortField === "price"
                        ? sortDirection === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      onClick={() => toggleColumnSort("price")}
                      className="inline-flex items-center hover:text-foreground"
                    >
                      Listing Price
                      {renderSortIcon("price")}
                    </button>
                  </th>
                  <th
                    className="px-3 py-2.5 text-right font-medium"
                    aria-sort={
                      sortField === "fees"
                        ? sortDirection === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      onClick={() => toggleColumnSort("fees")}
                      className="inline-flex items-center hover:text-foreground"
                    >
                      Estimated Fees
                      {renderSortIcon("fees")}
                    </button>
                  </th>
                  <th
                    className="px-3 py-2.5 text-right font-medium"
                    aria-sort={
                      sortField === "quantity"
                        ? sortDirection === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      onClick={() => toggleColumnSort("quantity")}
                      className="inline-flex items-center hover:text-foreground"
                    >
                      Qty
                      {renderSortIcon("quantity")}
                    </button>
                  </th>
                  <th
                    className="px-3 py-2.5 text-left font-medium"
                    aria-sort={
                      sortField === "status"
                        ? sortDirection === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      onClick={() => toggleColumnSort("status")}
                      className="inline-flex items-center hover:text-foreground"
                    >
                      Status
                      {renderSortIcon("status")}
                    </button>
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {visibleListings.length === 0 ? (
                  <TableEmptyRow
                    colSpan={9}
                    title={
                      listings.length === 0
                        ? "No listings yet"
                        : "No matching listings"
                    }
                    description={
                      listings.length === 0
                        ? "Click Compose Listings to generate drafts from your available inventory."
                        : "Try clearing your search or switching marketplace/status filters."
                    }
                    action={
                      hasActiveFilters ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={resetFilters}
                        >
                          <RotateCcw className="mr-1 h-3 w-3" />
                          Clear filters
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  visibleListings.map((l) => {
                    const conn = unwrapSingle(l.connection);
                    const inv = unwrapSingle(l.inventory_item);
                    const providerName = getProviderDisplayName(conn?.provider);
                    const accountSub =
                      conn?.account_identifier ||
                      conn?.shop_domain ||
                      conn?.region ||
                      "";
                    const hasMultipleForProvider =
                      Boolean(conn?.provider) &&
                      (providerConnectionCounts.get(conn!.provider) ?? 0) > 1;
                    const marketTooltip = [
                      providerName,
                      conn?.region ? `(${conn.region})` : null,
                      accountSub && accountSub !== conn?.region
                        ? `· ${accountSub}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" ");
                    const cardSubtitle = inv
                      ? [
                          inv.game_slug?.toUpperCase(),
                          inv.set_name || null,
                          inv.card_number ? `#${inv.card_number}` : null,
                          formatConditionLabel(inv.condition) || null,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : undefined;

                    return (
                      <tr
                        key={l.id}
                        className="transition-colors hover:bg-muted/30"
                      >
                        <td className="pl-4 pr-2 py-2 align-middle">
                          <ListingCardThumbnail
                            listing={l}
                            subtitle={cardSubtitle}
                          />
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <div
                            className="flex items-center justify-center gap-1"
                            title={marketTooltip}
                          >
                            <MarketplaceIcon
                              provider={asProvider(conn?.provider)}
                              size="sm"
                              className="h-7 w-7 rounded-md"
                            />
                            {hasMultipleForProvider && conn?.region && (
                              <span className="rounded bg-muted px-1 py-0.5 text-[9px] font-semibold uppercase tracking-tight text-muted-foreground">
                                {conn.region}
                              </span>
                            )}
                            <span className="sr-only">{marketTooltip}</span>
                          </div>
                        </td>
                        <td className="max-w-[360px] px-3 py-2.5 align-middle">
                          <button
                            type="button"
                            onClick={() => {
                              setEditListing(l);
                              setEditTitle(l.title);
                              setEditPrice(String(l.listing_price));
                              setEditQty(String(l.quantity));
                            }}
                            title="Click to edit listing"
                            className="block max-w-full text-left text-xs font-medium text-foreground hover:underline focus:outline-none focus-visible:underline"
                          >
                            {l.title}
                          </button>
                          {cardSubtitle && (
                            <p
                              className="mt-0.5 truncate text-[11px] text-muted-foreground"
                              title={cardSubtitle}
                            >
                              {cardSubtitle}
                            </p>
                          )}
                          {l.last_error && (
                            <p className="mt-1 text-[11px] text-destructive">
                              {l.last_error}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-middle font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                          {l.sku}
                        </td>
                        <td className="px-3 py-2.5 align-middle text-right text-xs font-medium tabular-nums whitespace-nowrap">
                          {l.currency} ${Number(l.listing_price).toFixed(2)}
                        </td>
                        <td className="px-3 py-2.5 align-middle text-right text-xs tabular-nums whitespace-nowrap">
                          {(() => {
                            const feeEst = feeEstimateById.get(l.id);
                            const openBreakdown = () =>
                              setFeeBreakdownTarget({
                                id: l.id,
                                title: l.title,
                                sku: l.sku,
                                provider: conn?.provider ?? null,
                                providerLabel: providerName,
                                region: conn?.region || "US",
                                currency: l.currency || "USD",
                                listingPrice: Number(l.listing_price),
                                acquisitionCost:
                                  inv?.acquisition_cost !== null &&
                                  inv?.acquisition_cost !== undefined
                                    ? Number(inv.acquisition_cost)
                                    : null,
                                connectionOverride:
                                  extractConnectionFeeOverride(conn?.settings),
                              });

                            if (!feeEst || feeEst.status === "unavailable" || feeEst.totalEstimatedFees === null) {
                              return (
                                <button
                                  type="button"
                                  onClick={openBreakdown}
                                  className="text-[11px] text-muted-foreground underline decoration-dotted hover:text-foreground"
                                  title={
                                    feeEst?.unavailableReason ??
                                    "Click for fee estimate details"
                                  }
                                >
                                  Estimate unavailable
                                </button>
                              );
                            }

                            return (
                              <button
                                type="button"
                                onClick={openBreakdown}
                                className="group inline-flex flex-col items-end text-right focus:outline-none"
                                title="Click to inspect full fee breakdown & estimated profit"
                              >
                                <span className="font-medium text-foreground underline decoration-dotted decoration-muted-foreground/60 underline-offset-2 group-hover:text-primary group-hover:decoration-primary">
                                  {formatCurrencyAmount(
                                    feeEst.totalEstimatedFees,
                                    feeEst.currency
                                  )}
                                  {feeEst.status === "partial" ? " *" : ""}
                                </span>
                                <span className="text-[10px] text-muted-foreground">
                                  {feeEst.profit.estimatedProfit !== null
                                    ? `Est. Profit ${formatCurrencyAmount(
                                        feeEst.profit.estimatedProfit,
                                        feeEst.currency
                                      )}`
                                    : feeEst.effectiveFeeRatePct !== null
                                      ? `${feeEst.effectiveFeeRatePct}% est.`
                                      : ""}
                                </span>
                              </button>
                            );
                          })()}
                        </td>
                        <td className="px-3 py-2.5 align-middle text-right text-xs tabular-nums">
                          {l.quantity}
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <div className="flex flex-col items-start gap-0.5">
                            <StatusBadge status={l.status} />
                            {l.status === "draft" &&
                              conn?.provider === "ebay" &&
                              l.applied_policies?.draftKind ===
                                "seller_hub_draft" && (
                                <span className="text-[10px] text-muted-foreground">
                                  Seller Hub Draft
                                </span>
                              )}
                            {l.status === "draft" &&
                              conn?.provider === "ebay" &&
                              l.external_offer_id &&
                              l.applied_policies?.draftKind !==
                                "seller_hub_draft" && (
                                <span className="text-[10px] text-muted-foreground">
                                  Staged on eBay
                                </span>
                              )}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 align-middle text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              onClick={() => {
                                setEditListing(l);
                                setEditTitle(l.title);
                                setEditPrice(String(l.listing_price));
                                setEditQty(String(l.quantity));
                              }}
                              aria-label="Edit listing"
                              title="Edit listing"
                            >
                              <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                            </Button>
                            {l.status !== "active" ? (
                              <Button
                                size="xs"
                                variant="outline"
                                disabled={busy}
                                onClick={() =>
                                  handleListingAction(l, "publish")
                                }
                              >
                                <Send className="mr-1 h-3 w-3" />
                                Publish
                              </Button>
                            ) : (
                              <Button
                                size="xs"
                                variant="outline"
                                disabled={busy}
                                onClick={() => handleListingAction(l, "end")}
                              >
                                <StopCircle className="mr-1 h-3 w-3" />
                                End
                              </Button>
                            )}
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              onClick={() => handleDelete(l.id)}
                              aria-label="Delete listing"
                              title="Delete listing"
                            >
                              <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Compose Draft Listings Dialog */}
      <Dialog open={composeOpen} onOpenChange={setComposeOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Compose Marketplace Listings</DialogTitle>
            <DialogDescription>
              Select a marketplace channel and available inventory items. Titles
              are auto-generated within eBay&apos;s 80-character limit.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleComposeDrafts} className="space-y-4">
            <div className="flex flex-col gap-2 sm:flex-row">
              <Select
                items={connectionItems}
                value={selectedConnectionId}
                onValueChange={(v) => {
                  if (v) setSelectedConnectionId(v);
                }}
              >
                <SelectTrigger className="h-9 flex-1 text-xs">
                  <SelectValue placeholder="Choose marketplace channel" />
                </SelectTrigger>
                <SelectContent>
                  {connections.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {getProviderDisplayName(c.provider)} ({c.region})
                      {c.account_identifier ? ` · ${c.account_identifier}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="relative sm:w-52">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={composeSearch}
                  onChange={(e) => setComposeSearch(e.target.value)}
                  placeholder="Filter inventory..."
                  className="h-9 pl-8 text-xs"
                />
              </div>
            </div>

            {selectedLimitStatus &&
              selectedLimitStatus.effectiveRemaining !== null && (
                <div
                  className={cn(
                    "flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs",
                    selectedLimitStatus.effectiveRemaining === 0 ||
                      composeOverLimit
                      ? "border-destructive/30 bg-destructive/10 text-destructive"
                      : "bg-muted/30 text-muted-foreground"
                  )}
                >
                  <span>
                    {selectedLimitStatus.effectiveRemaining === 0
                      ? `${getListingLimitBlockMessage(selectedLimitStatus, getProviderDisplayName(selectedConnection?.provider))} Modify your listing limits to continue.`
                      : composeOverLimit
                        ? `You selected ${selectedInvIds.size} items, which exceeds the ${selectedLimitStatus.effectiveRemaining} remaining for ${getProviderDisplayName(selectedConnection?.provider)}. Reduce your selection or modify limits.`
                        : `${selectedLimitStatus.effectiveRemaining} listing${selectedLimitStatus.effectiveRemaining === 1 ? "" : "s"} remaining for ${getProviderDisplayName(selectedConnection?.provider)} in the current limit period.`}
                  </span>
                  {(selectedLimitStatus.effectiveRemaining === 0 ||
                    composeOverLimit) && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        setComposeOpen(false);
                        void openLimitSettings();
                      }}
                      className="shrink-0 border-destructive/40 bg-background text-destructive hover:bg-destructive/10"
                    >
                      <Settings2 className="mr-1 h-3 w-3" />
                      Modify Limits
                    </Button>
                  )}
                </div>
              )}

            <div className="max-h-72 divide-y overflow-y-auto rounded-lg border">
              {filteredComposeInventory.length === 0 ? (
                <p className="p-6 text-center text-xs text-muted-foreground">
                  No available in-stock inventory items found.
                </p>
              ) : (
                filteredComposeInventory.map((inv) => {
                  const avail = Math.max(
                    0,
                    inv.quantity - inv.reserved_quantity
                  );
                  const thumb = resolveInventoryImageUrl(inv);
                  return (
                    <label
                      key={inv.id}
                      className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-muted/40"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5 rounded accent-primary"
                          checked={selectedInvIds.has(inv.id)}
                          onChange={() => {
                            setSelectedInvIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(inv.id)) next.delete(inv.id);
                              else next.add(inv.id);
                              return next;
                            });
                          }}
                        />
                        {thumb ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={thumb}
                            alt={inv.card_name}
                            className="h-9 w-6.5 shrink-0 rounded border object-cover"
                          />
                        ) : (
                          <span className="h-9 w-6.5 shrink-0 rounded border bg-muted/60" />
                        )}
                        <span className="min-w-0 truncate">
                          <span className="font-medium">{inv.card_name}</span>
                          {inv.set_name && (
                            <span className="ml-1.5 text-muted-foreground">
                              {inv.set_name}
                              {inv.card_number ? ` #${inv.card_number}` : ""}
                            </span>
                          )}
                          <span className="block font-mono text-[10px] text-muted-foreground">
                            {inv.sku}
                          </span>
                        </span>
                      </span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        Avail: {avail}
                      </span>
                    </label>
                  );
                })
              )}
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setComposeOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  busy ||
                  !selectedConnectionId ||
                  selectedInvIds.size === 0 ||
                  composeOverLimit
                }
              >
                {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                Create {selectedInvIds.size} Draft Listing(s)
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Listing Dialog */}
      <Dialog
        open={editListing !== null}
        onOpenChange={(open) => {
          if (!open) setEditListing(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Listing ({editListing?.sku})</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveEdit} className="space-y-3">
            <div className="space-y-1">
              <span className="text-xs font-medium">
                Title ({editTitle.length}/80)
              </span>
              <Input
                maxLength={80}
                required
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <span className="text-xs font-medium">Price</span>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  required
                  value={editPrice}
                  onChange={(e) => setEditPrice(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <span className="text-xs font-medium">Quantity</span>
                <Input
                  type="number"
                  min={0}
                  required
                  value={editQty}
                  onChange={(e) => setEditQty(e.target.value)}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditListing(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                Save Listing
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Listing Limits Dialog */}
      <Dialog open={limitsOpen} onOpenChange={setLimitsOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Gauge className="h-4 w-4 text-primary" />
              Listing Limits
            </DialogTitle>
            <DialogDescription>
              Set the maximum number of listings you can send to each platform
              per day, week, or month. Leave a field blank for no limit. Limits
              use UTC time and apply to composing, direct publishing, and CSV
              exports.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveLimits} className="space-y-4">
            {connections.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-xs text-muted-foreground">
                Enable a marketplace connection first to set listing limits.
              </p>
            ) : (
              connections.map((conn) => {
                const status = limitStatuses.find(
                  (s) => s.connectionId === conn.id
                );
                const draft =
                  limitDrafts[conn.id] ??
                  status?.limits ??
                  EMPTY_LISTING_LIMITS;
                return (
                  <div
                    key={conn.id}
                    className="space-y-2.5 rounded-lg border p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <MarketplaceIcon
                          provider={asProvider(conn.provider)}
                          size="sm"
                        />
                        <div>
                          <p className="text-xs font-semibold">
                            {getProviderDisplayName(conn.provider)}{" "}
                            <span className="font-normal text-muted-foreground">
                              ({conn.region})
                            </span>
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {conn.account_identifier ||
                              conn.shop_domain ||
                              status?.accountLabel ||
                              `Status: ${conn.status}`}
                          </p>
                        </div>
                      </div>
                      <Badge variant="outline" className="text-[10px]">
                        {formatListingLimitsSummary(draft)}
                      </Badge>
                    </div>
                    <ListingLimitsFields
                      limits={draft}
                      onChange={(next) =>
                        setLimitDrafts((prev) => ({
                          ...prev,
                          [conn.id]: next,
                        }))
                      }
                      status={status}
                      disabled={limitsBusy}
                      idPrefix={`listings-limits-${conn.id}`}
                    />
                  </div>
                );
              })
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setLimitsOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={limitsBusy || connections.length === 0}
              >
                {limitsBusy && (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                )}
                {!limitsBusy && <Save className="mr-1.5 h-4 w-4" />}
                Save Limits
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <EbayPublishDialog
        open={ebayPublishOpen}
        onOpenChange={setEbayPublishOpen}
        ebayConnections={connections.filter((c) => c.provider === "ebay")}
        inventoryItems={inventoryItems}
        onPublished={() => {
          void Promise.all([refreshListings(), refreshLimitStatuses()]);
        }}
      />

      <FeeBreakdownDialog
        listing={feeBreakdownTarget}
        onClose={() => setFeeBreakdownTarget(null)}
      />
    </div>
  );
}
