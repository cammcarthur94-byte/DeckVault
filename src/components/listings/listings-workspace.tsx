"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Columns3,
  Download,
  FileText,
  Gauge,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings2,
  Sparkles,
  Store,
  X,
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
import { PageHeader } from "@/components/shared/page-header";
import type { CardLightboxImage } from "@/components/shared/card-image-lightbox";
import { EbayPublishDialog } from "@/components/marketplaces/ebay-publish-dialog";
import { generateEbayListingDescription } from "@/lib/marketplaces/ebay";
import type { MarketplaceProvider } from "@/lib/marketplaces/types";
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
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import {
  OPTIONAL_LISTING_COLUMNS,
  resolveExternalListingUrl,
  resolveVisibleColumns,
  type ListingActionId,
  type ListingColumnId,
} from "@/lib/listings/dashboard";
import {
  buildInventoryGroups,
  countInventoryGroupsByTab,
  matchesInventoryGroupTab,
  summarizeInventoryGroups,
  type InventoryConflictSnapshot,
  type InventoryGroupTab,
  type InventoryItemSnapshot,
  type InventoryListingSnapshot,
  type InventorySyncJobSnapshot,
} from "@/lib/listings/inventory-groups";
import { ConsolidatedListingsTable } from "@/components/listings/consolidated-listings-table";
import {
  asProvider,
  getProviderDisplayName,
  unwrapSingle,
  type ConnectionOption,
  type InventoryOption,
  type ListingRow,
} from "@/components/listings/listing-types";
import { ListingDetailsSheet } from "@/components/listings/listing-details-sheet";

interface ListingsWorkspaceProps {
  initialListings: ListingRow[];
  connections: ConnectionOption[];
  inventoryItems: InventoryOption[];
  initialSyncJobs?: InventorySyncJobSnapshot[];
  initialConflicts?: InventoryConflictSnapshot[];
  businessName: string;
}

type SortField =
  | "newest"
  | "marketplace"
  | "title"
  | "price"
  | "fees"
  | "quantity"
  | "status";

type SortDirection = "asc" | "desc";

const COLUMNS_STORAGE_KEY = "deckledger-listings-optional-columns";

const SORT_ITEMS: Array<{ value: string; label: string }> = [
  { value: "newest:desc", label: "Newest first" },
  { value: "newest:asc", label: "Oldest first" },
  { value: "marketplace:asc", label: "Marketplace (A–Z)" },
  { value: "title:asc", label: "Card (A–Z)" },
  { value: "quantity:desc", label: "Available quantity: high to low" },
  { value: "quantity:asc", label: "Available quantity: low to high" },
  { value: "price:desc", label: "Price: high to low" },
  { value: "price:asc", label: "Price: low to high" },
  { value: "fees:desc", label: "Estimated fees: high to low" },
  { value: "fees:asc", label: "Estimated fees: low to high" },
  { value: "status:asc", label: "Status (A–Z)" },
];

const EXPORT_PROVIDER_ITEMS: Array<{ value: string; label: string }> = [
  { value: "ebay_drafts", label: "eBay Drafts CSV" },
  { value: "ebay", label: "eBay Live CSV" },
  { value: "tcgplayer", label: "TCGplayer CSV" },
  { value: "shopify", label: "Shopify CSV" },
  { value: "whatnot", label: "Whatnot CSV" },
  { value: "mana_pool", label: "Mana Pool CSV" },
  { value: "misprint", label: "Misprint CSV" },
  { value: "square", label: "Square CSV" },
  { value: "wix", label: "Wix CSV" },
  { value: "woocommerce", label: "WooCommerce CSV" },
];

function resolveListingImages(listing: ListingRow): {
  primaryUrl: string | null;
  lightboxImages: CardLightboxImage[];
} {
  const inv = unwrapSingle(listing.inventory_item);
  const scannedImg = inv?.image_url ?? null;
  const catalogImg = unwrapSingle(inv?.card_catalog)?.image_url ?? null;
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
    lightboxImages.push({ src: metaImg, label: "Card Image", alt: listing.title });
  }
  return { primaryUrl, lightboxImages };
}

export function ListingsWorkspace({
  initialListings,
  connections,
  inventoryItems,
  initialSyncJobs = [],
  initialConflicts = [],
}: ListingsWorkspaceProps) {
  const router = useRouter();
  const [listings, setListings] = useState<ListingRow[]>(initialListings);
  const [inventorySource, setInventorySource] = useState<InventoryItemSnapshot[]>(
    () => inventoryItems as unknown as InventoryItemSnapshot[]
  );
  const [syncJobs, setSyncJobs] = useState<InventorySyncJobSnapshot[]>(initialSyncJobs);
  const [conflicts, setConflicts] = useState<InventoryConflictSnapshot[]>(initialConflicts);
  const [activeTab, setActiveTab] = useState<InventoryGroupTab>("all");
  const [marketplaceFilter, setMarketplaceFilter] = useState<string>("all");
  const [accountFilter, setAccountFilter] = useState<string>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [syncingItemIds, setSyncingItemIds] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [sortField, setSortField] = useState<SortField>("newest");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [exportProvider, setExportProvider] = useState<string>("ebay_drafts");
  const [exportOpen, setExportOpen] = useState(false);
  const [detailsListingId, setDetailsListingId] = useState<string | null>(null);
  const [ebayPublishOpen, setEbayPublishOpen] = useState(false);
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
  const [optionalColumns, setOptionalColumns] = useState<ListingColumnId[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem(COLUMNS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as ListingColumnId[]) : [];
    } catch {
      return [];
    }
  });

  const [editListing, setEditListing] = useState<ListingRow | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [editQty, setEditQty] = useState("");
  const [feeBreakdownTarget, setFeeBreakdownTarget] =
    useState<FeeBreakdownListingTarget | null>(null);

  function toggleOptionalColumn(id: ListingColumnId, checked: boolean) {
    setOptionalColumns((prev) => {
      const next = checked
        ? Array.from(new Set([...prev, id]))
        : prev.filter((c) => c !== id);
      try {
        window.localStorage.setItem(COLUMNS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage failures.
      }
      return next;
    });
  }

  async function refreshListings() {
    const res = await fetch("/api/listings");
    if (res.ok) {
      const json = await res.json();
      if (Array.isArray(json.listings)) setListings(json.listings);
      if (Array.isArray(json.inventoryItems)) {
        setInventorySource(json.inventoryItems as InventoryItemSnapshot[]);
      }
      if (Array.isArray(json.syncJobs)) {
        setSyncJobs(json.syncJobs as InventorySyncJobSnapshot[]);
      }
      if (Array.isArray(json.conflicts)) {
        setConflicts(json.conflicts as InventoryConflictSnapshot[]);
      }
    }
  }

  async function handleSyncAction(action: "all" | "retry_failed" | "reconcile") {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/listings/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Inventory synchronization could not run.");
        return;
      }
      const queued = json.requeued ?? 0;
      const completed = json.queue?.completed ?? 0;
      const failed = json.queue?.failed ?? 0;
      const repairs = json.reconciliation?.repairsQueued ?? 0;
      setInfo(
        `Sync complete: ${queued} failed job${queued === 1 ? "" : "s"} requeued, ${repairs} repair${repairs === 1 ? "" : "s"} queued, ${completed} update${completed === 1 ? "" : "s"} confirmed${failed > 0 ? `, ${failed} failed` : ""}.`
      );
      await Promise.all([refreshListings(), refreshLimitStatuses()]);
    } catch {
      setError("Network error while running inventory synchronization.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncItems(itemIds: string[]) {
    const uniqueNewIds = Array.from(new Set(itemIds)).filter(
      (id) => !syncingItemIds.has(id)
    );
    if (uniqueNewIds.length === 0) return;

    setSyncingItemIds((prev) => {
      const next = new Set(prev);
      for (const id of uniqueNewIds) next.add(id);
      return next;
    });
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/listings/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sync_items",
          inventoryItemIds: uniqueNewIds,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Synchronization failed.");
        return;
      }
      const completed = json.queue?.completed ?? 0;
      const failed = json.queue?.failed ?? 0;
      setInfo(
        `Synced ${uniqueNewIds.length} item${uniqueNewIds.length === 1 ? "" : "s"}: ${completed} update${completed === 1 ? "" : "s"} confirmed${failed > 0 ? `, ${failed} failed` : ""}.`
      );
      await Promise.all([refreshListings(), refreshLimitStatuses()]);
    } catch {
      setError("Network error while synchronizing listings.");
    } finally {
      setSyncingItemIds((prev) => {
        const next = new Set(prev);
        for (const id of uniqueNewIds) next.delete(id);
        return next;
      });
    }
  }

  async function handleInventoryQuantitySave(itemId: string, quantity: number) {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/inventory/${itemId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quantity }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Could not update inventory quantity.");
        return;
      }
      setInfo("Inventory quantity updated and marketplace sync queued.");
      await refreshListings();
    } catch {
      setError("Network error while updating inventory quantity.");
    } finally {
      setBusy(false);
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

  function openEdit(listing: ListingRow) {
    setEditListing(listing);
    setEditTitle(listing.title);
    setEditPrice(String(listing.listing_price));
    setEditQty(String(listing.quantity));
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
    if (res.ok) {
      if (detailsListingId === listingId) setDetailsListingId(null);
      await refreshListings();
    }
  }

  function handleRowAction(listing: ListingRow, action: ListingActionId) {
    const conn = unwrapSingle(listing.connection);
    switch (action) {
      case "view": {
        const url = resolveExternalListingUrl(
          conn?.provider,
          listing.external_listing_id
        );
        if (url) {
          window.open(url, "_blank", "noopener,noreferrer");
        } else {
          setDetailsListingId(listing.id);
        }
        break;
      }
      case "edit":
      case "fix":
        openEdit(listing);
        break;
      case "view_error":
        setDetailsListingId(listing.id);
        break;
      case "publish":
      case "retry":
      case "relist":
        void handleListingAction(listing, "publish");
        break;
      case "end":
        void handleListingAction(listing, "end");
        break;
    }
  }

  async function handleExportCsv() {
    setError(null);
    setLimitError(null);
    setInfo(null);
    const isEbayDrafts = exportProvider === "ebay_drafts";
    const resolvedProvider: MarketplaceProvider = isEbayDrafts
      ? "ebay"
      : (exportProvider as MarketplaceProvider);
    const providerLabel = isEbayDrafts
      ? "eBay Seller Hub Drafts"
      : getProviderDisplayName(resolvedProvider);
    const status =
      limitStatuses.find((s) => s.provider === resolvedProvider) ?? null;
    const ebayConnRegion =
      connections.find((c) => c.provider === "ebay")?.region ?? null;
    const rows = exportRows;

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
          rarity: inv?.rarity ?? null,
          finish: inv?.finish ?? null,
          condition: inv?.condition ?? "near_mint",
          language: inv?.language ?? "en",
          quantity: l.quantity,
          listing_price: Number(l.listing_price),
          estimated_market_value:
            inv?.estimated_market_value !== null &&
            inv?.estimated_market_value !== undefined
              ? Number(inv.estimated_market_value)
              : null,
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
    setExportOpen(false);
    if (status) {
      await refreshLimitStatuses();
      setInfo(
        isEbayDrafts
          ? `Exported ${rows.length} listing${rows.length === 1 ? "" : "s"} to eBay Seller Hub Drafts CSV. Upload it in Seller Hub → Reports → Uploads.`
          : `Exported ${rows.length} listing${rows.length === 1 ? "" : "s"} to ${providerLabel} CSV.`
      );
    }
  }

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

  const groups = useMemo(
    () =>
      buildInventoryGroups({
        inventoryItems: inventorySource,
        listings: listings as unknown as InventoryListingSnapshot[],
        syncJobs,
        conflicts,
        connections: connections.map((c) => ({
          id: c.id,
          provider: c.provider,
          account_identifier: c.account_identifier ?? null,
          shop_domain: c.shop_domain ?? null,
        })),
      }),
    [inventorySource, listings, syncJobs, conflicts, connections]
  );

  // Scope groups by marketplace platform & individual account BEFORE computing
  // summary cards and status tabs so every count matches the visible table 1:1.
  const marketplaceScopedGroups = useMemo(
    () =>
      groups.filter((group) => {
        if (
          marketplaceFilter !== "all" &&
          !group.accountGroups.some((acc) => acc.provider === marketplaceFilter)
        ) {
          return false;
        }
        if (
          accountFilter !== "all" &&
          !group.accountGroups.some((acc) => acc.connectionId === accountFilter)
        ) {
          return false;
        }
        return true;
      }),
    [groups, marketplaceFilter, accountFilter]
  );

  const tabCounts = useMemo(
    () => countInventoryGroupsByTab(marketplaceScopedGroups),
    [marketplaceScopedGroups]
  );
  const summaryMetrics = useMemo(
    () => summarizeInventoryGroups(marketplaceScopedGroups),
    [marketplaceScopedGroups]
  );
  const syncFailureOrOversellCount = useMemo(
    () =>
      marketplaceScopedGroups.filter(
        (group) => group.hasOversellRisk || group.hasSyncFailure
      ).length,
    [marketplaceScopedGroups]
  );

  const accountOptions = useMemo(() => {
    const providerTotals = new Map<string, number>();
    for (const c of connections) {
      providerTotals.set(c.provider, (providerTotals.get(c.provider) ?? 0) + 1);
    }
    return connections
      .filter((c) => marketplaceFilter === "all" || c.provider === marketplaceFilter)
      .map((c) => {
        const rawName = (c.shop_domain || c.account_identifier || "").trim();
        const shortName = rawName
          .replace(/^https?:\/\//i, "")
          .replace(/\.myshopify\.com$/i, "");
        const providerName = getProviderDisplayName(c.provider);
        const label = shortName ? `${providerName}: ${shortName}` : providerName;
        const count = groups.filter((g) =>
          g.accountGroups.some((acc) => acc.connectionId === c.id)
        ).length;
        return { id: c.id, provider: c.provider, label, count };
      })
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [connections, groups, marketplaceFilter]);

  const marketplaceCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of connections) {
      if (!counts.has(c.provider)) counts.set(c.provider, 0);
    }
    for (const group of groups) {
      const providers = new Set(
        group.accountGroups
          .map((acc) => acc.provider)
          .filter((provider): provider is string => Boolean(provider))
      );
      for (const provider of providers) {
        counts.set(provider, (counts.get(provider) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0]);
    });
  }, [connections, groups]);

  const visibleGroups = (() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = marketplaceScopedGroups.filter((group) => {
      if (!matchesInventoryGroupTab(group, activeTab)) return false;
      if (!q) return true;
      return group.searchText.includes(q);
    });

    const dir = sortDirection === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sortField === "newest") {
        return (a.newestTimestamp - b.newestTimestamp) * dir;
      }
      if (sortField === "marketplace") {
        const pA = a.publications
          .map((pub) => getProviderDisplayName(pub.provider))
          .sort()
          .join(", ");
        const pB = b.publications
          .map((pub) => getProviderDisplayName(pub.provider))
          .sort()
          .join(", ");
        const cmp = pA.localeCompare(pB);
        return cmp !== 0
          ? cmp * dir
          : a.inventory.card_name.localeCompare(b.inventory.card_name);
      }
      if (sortField === "title") {
        return a.inventory.card_name.localeCompare(b.inventory.card_name) * dir;
      }
      if (sortField === "price") {
        const priceA = Number(a.primaryListing?.listing_price ?? 0);
        const priceB = Number(b.primaryListing?.listing_price ?? 0);
        return (priceA - priceB) * dir;
      }
      if (sortField === "fees") {
        const fA = a.primaryListing
          ? feeEstimateById.get(a.primaryListing.id)?.totalEstimatedFees ?? -1
          : -1;
        const fB = b.primaryListing
          ? feeEstimateById.get(b.primaryListing.id)?.totalEstimatedFees ?? -1
          : -1;
        return (fA - fB) * dir;
      }
      if (sortField === "quantity") {
        return (a.numbers.availableQuantity - b.numbers.availableQuantity) * dir;
      }
      if (sortField === "status") {
        return a.status.localeCompare(b.status) * dir;
      }
      return 0;
    });
  })();

  const exportRows: ListingRow[] = visibleGroups.flatMap((group) =>
    group.publications.map((pub) => pub.listing as unknown as ListingRow)
  );

  const visibleColumns = useMemo(
    () => resolveVisibleColumns(optionalColumns),
    [optionalColumns]
  );

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      activeTab !== "all" ||
      marketplaceFilter !== "all" ||
      accountFilter !== "all"
  );

  function resetFilters() {
    setSearchQuery("");
    setActiveTab("all");
    setMarketplaceFilter("all");
    setAccountFilter("all");
  }

  function toggleSelect(inventoryItemId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(inventoryItemId)) next.delete(inventoryItemId);
      else next.add(inventoryItemId);
      return next;
    });
  }

  function toggleSelectAll() {
    setSelectedIds((prev) => {
      if (
        visibleGroups.length > 0 &&
        visibleGroups.every((g) => prev.has(g.inventoryItemId))
      ) {
        return new Set();
      }
      return new Set(visibleGroups.map((g) => g.inventoryItemId));
    });
  }

  const summaryCards: Array<{
    key: InventoryGroupTab;
    label: string;
    value: string;
    hint: string;
    tone: string;
  }> = [
    {
      key: "active",
      label: "Active Items",
      value: String(summaryMetrics.activeItems),
      hint: `${summaryMetrics.activeListings} live marketplace listing${summaryMetrics.activeListings === 1 ? "" : "s"}`,
      tone: "text-emerald-600 dark:text-emerald-400",
    },
    {
      key: "draft",
      label: "Drafts",
      value: String(summaryMetrics.draftItems),
      hint: "Inventory items with unpublished drafts",
      tone: "text-foreground",
    },
    {
      key: "sold_out",
      label: "Sold Out",
      value: String(summaryMetrics.soldOutItems),
      hint: "Inventory items with 0 available stock",
      tone:
        summaryMetrics.soldOutItems > 0
          ? "text-amber-600 dark:text-amber-400"
          : "text-foreground",
    },
    {
      key: "needs_attention",
      label: "Needs Attention",
      value: String(summaryMetrics.needsAttentionItems),
      hint: "Sync failures, listing errors, or oversell risk",
      tone:
        summaryMetrics.needsAttentionItems > 0
          ? "text-destructive"
          : "text-foreground",
    },
  ];

  const tabs: Array<{ key: InventoryGroupTab; label: string; count: number }> = [
    { key: "all", label: "All Inventory", count: tabCounts.all },
    { key: "active", label: "Active", count: tabCounts.active },
    { key: "draft", label: "Drafts", count: tabCounts.draft },
    { key: "sold_out", label: "Sold Out", count: tabCounts.sold_out },
    { key: "syncing", label: "Syncing", count: tabCounts.syncing },
    {
      key: "needs_attention",
      label: "Needs Attention",
      count: tabCounts.needs_attention,
    },
  ];

  const detailsListing = detailsListingId
    ? listings.find((l) => l.id === detailsListingId) ?? null
    : null;
  const detailsFeeEstimate = detailsListing
    ? feeEstimateById.get(detailsListing.id) ?? null
    : null;

  const sortSelectValue = `${sortField}:${sortDirection}`;
  const limitExhaustedCount = limitStatuses.filter(
    (s) => s.effectiveRemaining === 0
  ).length;

  function openBreakdown(listing: ListingRow) {
    const conn = unwrapSingle(listing.connection);
    const inv = unwrapSingle(listing.inventory_item);
    setFeeBreakdownTarget({
      id: listing.id,
      title: listing.title,
      sku: listing.sku,
      provider: conn?.provider ?? null,
      providerLabel: getProviderDisplayName(conn?.provider),
      region: conn?.region || "US",
      currency: listing.currency || "USD",
      listingPrice: Number(listing.listing_price),
      acquisitionCost:
        inv?.acquisition_cost !== null && inv?.acquisition_cost !== undefined
          ? Number(inv.acquisition_cost)
          : null,
      connectionOverride: extractConnectionFeeOverride(conn?.settings),
    });
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Listings"
        description="Manage and publish your card listings."
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Listings" },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              className="h-9"
              render={<Link href="/listings/create" />}
              nativeButton={false}
            >
              <Plus className="mr-1.5 h-4 w-4" />
              Create Listing
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button size="sm" variant="outline" className="h-9">
                    <Settings2 className="mr-1.5 h-3.5 w-3.5" />
                    Listing Settings
                    <ChevronDown className="ml-1 h-3.5 w-3.5 opacity-60" />
                  </Button>
                }
              />
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Listing Settings</DropdownMenuLabel>
                  <DropdownMenuItem
                    onClick={() => router.push("/listings/settings/templates")}
                  >
                    <FileText className="h-4 w-4" />
                    Listing Templates
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      router.push("/listings/settings/smart-pricing")
                    }
                  >
                    <Sparkles className="h-4 w-4" />
                    Smart Pricing
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => router.push("/marketplaces")}
                  >
                    <Store className="h-4 w-4" />
                    Marketplace Connections
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    disabled={connections.length === 0}
                    onClick={() => void openLimitSettings()}
                  >
                    <Gauge className="h-4 w-4" />
                    Listing Limits
                    {limitExhaustedCount > 0 && (
                      <span className="ml-auto inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground tabular-nums">
                        {limitExhaustedCount}
                      </span>
                    )}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={exportRows.length === 0}
                    onClick={() => setExportOpen(true)}
                  >
                    <Download className="h-4 w-4" />
                    Export CSV
                  </DropdownMenuItem>
                  {connections.some((c) => c.provider === "ebay") && (
                    <DropdownMenuItem onClick={() => setEbayPublishOpen(true)}>
                      <Send className="h-4 w-4" />
                      Publish to eBay
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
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
            before publishing listings.
          </AlertDescription>
        </Alert>
      )}

      {limitError && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
            <div>
              <AlertTitle className="text-xs font-semibold">
                Listing Limit Reached
              </AlertTitle>
              <AlertDescription className="text-xs">{limitError}</AlertDescription>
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

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {summaryCards.map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={() => setActiveTab(card.key)}
            className={cn(
              "rounded-xl border bg-card p-3.5 text-left shadow-xs transition-all hover:border-primary/40",
              activeTab === card.key && card.key !== "all" && "ring-1 ring-primary/40"
            )}
          >
            <p className="text-xs font-medium text-muted-foreground">
              {card.label}
            </p>
            <p className={cn("mt-1 text-2xl font-semibold tabular-nums", card.tone)}>
              {card.value}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">{card.hint}</p>
          </button>
        ))}
      </div>

      {/* Status Tabs + Filters */}
      <div className="space-y-3">
        <div
          role="tablist"
          aria-label="Listing status"
          className="flex w-full flex-wrap items-center gap-1 rounded-lg bg-muted/60 p-1"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.key)}
                className={cn(
                  "inline-flex flex-1 basis-[calc(50%-0.25rem)] items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-all sm:flex-none sm:basis-auto",
                  active
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {tab.label}
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.2 text-[10px] tabular-nums",
                    active
                      ? "bg-primary/10 text-primary"
                      : "bg-background/70 text-muted-foreground"
                  )}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search title, card, SKU, set..."
                className="h-9 pl-8 pr-7 text-xs"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-2.5 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <select
              value={sortSelectValue}
              onChange={(e) => {
                const [f, d] = e.target.value.split(":");
                setSortField(f as SortField);
                setSortDirection(d as SortDirection);
              }}
              aria-label="Sort listings"
              className="h-9 rounded-md border bg-background px-2 text-xs"
            >
              {SORT_ITEMS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
            {hasActiveFilters && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={resetFilters}
                className="h-9 text-xs text-muted-foreground hover:text-foreground"
              >
                <RotateCcw className="mr-1 h-3 w-3" />
                Reset
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground tabular-nums">
              {visibleGroups.length} inventory item
              {visibleGroups.length === 1 ? "" : "s"} · {exportRows.length} listing
              {exportRows.length === 1 ? "" : "s"}
            </span>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button size="sm" variant="outline" className="h-9">
                    <Columns3 className="mr-1.5 h-3.5 w-3.5" />
                    Columns
                  </Button>
                }
              />
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Show Extra Columns</DropdownMenuLabel>
                  {OPTIONAL_LISTING_COLUMNS.map((col) => (
                    <DropdownMenuCheckboxItem
                      key={col.id}
                      checked={optionalColumns.includes(col.id)}
                      onCheckedChange={(checked) =>
                        toggleOptionalColumn(col.id, Boolean(checked))
                      }
                    >
                      {col.label}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {marketplaceCounts.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setMarketplaceFilter("all");
                  setAccountFilter("all");
                }}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  marketplaceFilter === "all" && accountFilter === "all"
                    ? "border-primary bg-primary text-primary-foreground shadow-2xs"
                    : "bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
                )}
              >
                All Marketplaces
                <span className="rounded-full bg-black/10 px-1.5 py-0.2 text-[10px] tabular-nums">
                  {groups.length}
                </span>
              </button>
              {marketplaceCounts.map(([provider, count]) => {
                const active = marketplaceFilter === provider;
                return (
                  <button
                    key={provider}
                    type="button"
                    onClick={() => {
                      setMarketplaceFilter(provider);
                      setAccountFilter("all");
                    }}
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
                    <span className="rounded-full bg-muted px-1.5 py-0.2 text-[10px] tabular-nums">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {accountOptions.length > 0 && (
              <select
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                aria-label="Filter by connected marketplace account"
                className="h-8 rounded-md border bg-background px-2.5 text-xs"
              >
                <option value="all">
                  All Connected Accounts ({accountOptions.length})
                </option>
                {accountOptions.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.label} ({acc.count})
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </div>

      {/* Bulk Action Bar */}
      {selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3.5 py-2 text-xs">
          <span className="font-medium">
            {selectedIds.size} inventory item
            {selectedIds.size === 1 ? "" : "s"} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy || syncingItemIds.size > 0}
              onClick={() => void handleSyncItems(Array.from(selectedIds))}
            >
              {syncingItemIds.size > 0 ? (
                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
              ) : (
                <RotateCcw className="mr-1 h-3 w-3" />
              )}
              Sync Selected
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => setSelectedIds(new Set())}
            >
              Clear
            </Button>
          </div>
        </div>
      )}

      {syncFailureOrOversellCount > 0 && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
            <div>
              <AlertTitle className="text-xs font-semibold">
                Synchronization or oversell attention required
              </AlertTitle>
              <AlertDescription className="text-xs">
                {syncFailureOrOversellCount} inventory item
                {syncFailureOrOversellCount === 1 ? " has" : "s have"} failed
                synchronization or live quantities exceeding available stock.
              </AlertDescription>
            </div>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void handleSyncAction("retry_failed")}
              className="shrink-0 border-destructive/40 bg-background text-destructive hover:bg-destructive/10"
            >
              <RotateCcw className="mr-1 h-3 w-3" />
              Retry Failed Syncs
            </Button>
          </div>
        </Alert>
      )}

      <ConsolidatedListingsTable
        groups={visibleGroups}
        allGroupCount={groups.length}
        connections={connections.map((c) => ({
          id: c.id,
          provider: c.provider,
          account_identifier: c.account_identifier ?? null,
          shop_domain: c.shop_domain ?? null,
        }))}
        conflicts={conflicts}
        visibleColumns={visibleColumns}
        feeEstimateById={feeEstimateById}
        selectedIds={selectedIds}
        onToggleSelect={toggleSelect}
        onToggleSelectAll={toggleSelectAll}
        syncingItemIds={syncingItemIds}
        busy={busy}
        hasActiveFilters={hasActiveFilters}
        onResetFilters={resetFilters}
        onOpenDetails={setDetailsListingId}
        onRowAction={handleRowAction}
        onEdit={openEdit}
        onDeleteListing={handleDelete}
        onOpenBreakdown={openBreakdown}
        onInventoryQuantitySave={handleInventoryQuantitySave}
        onSyncItem={(id) => handleSyncItems([id])}
      />

      {/* Listing Details Drawer */}
      <ListingDetailsSheet
        listing={detailsListing}
        allListings={listings}
        feeEstimate={detailsFeeEstimate}
        onOpenChange={(open) => {
          if (!open) setDetailsListingId(null);
        }}
        onAction={(listing, action) => handleRowAction(listing, action)}
        onEdit={(listing) => {
          setDetailsListingId(null);
          openEdit(listing);
        }}
        onDelete={(listing) => void handleDelete(listing.id)}
        canPublish={!busy}
      />

      {/* Export CSV Dialog */}
      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Export Listings CSV</DialogTitle>
            <DialogDescription className="text-xs">
              Export the {exportRows.length} listing
              {exportRows.length === 1 ? "" : "s"} that match your current
              filters and tabs.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Export format</label>
            <select
              value={exportProvider}
              onChange={(e) => setExportProvider(e.target.value)}
              className="h-9 w-full rounded-md border bg-background px-2 text-xs"
            >
              {EXPORT_PROVIDER_ITEMS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setExportOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={exportRows.length === 0}
              onClick={() => void handleExportCsv()}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              Export CSV
            </Button>
          </DialogFooter>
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
          {editListing?.last_error && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription className="break-words text-xs">
                {editListing.last_error}
              </AlertDescription>
            </Alert>
          )}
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
              use UTC time and apply to publishing, composing, and CSV exports.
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
        inventoryItems={inventorySource as unknown as InventoryOption[]}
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
