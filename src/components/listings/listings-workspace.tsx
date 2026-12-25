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
  MoreHorizontal,
  Pencil,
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
  type InventoryGroup,
  type InventoryGroupTab,
  type InventoryItemSnapshot,
  type InventoryListingSnapshot,
  type InventorySyncJobSnapshot,
} from "@/lib/listings/inventory-groups";
import { ConsolidatedListingsTable } from "@/components/listings/consolidated-listings-table";
import {
  MarketplaceListingsView,
  type MarketplaceListingRow,
} from "@/components/listings/marketplace-listings-view";
import {
  asProvider,
  getProviderDisplayName,
  unwrapSingle,
  type ConnectionOption,
  type InventoryOption,
  type ListingRow,
} from "@/components/listings/listing-types";
import { ListingDetailsSheet } from "@/components/listings/listing-details-sheet";
import { ListingIssueSheet } from "@/components/listings/listing-issue-sheet";
import { BulkEditDialog } from "@/components/inventory/bulk-edit-dialog";

interface ListingsWorkspaceProps {
  initialListings: ListingRow[];
  connections: ConnectionOption[];
  inventoryItems: InventoryOption[];
  initialSyncJobs?: InventorySyncJobSnapshot[];
  initialConflicts?: InventoryConflictSnapshot[];
  businessName: string;
  initialTab?: InventoryGroupTab;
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
const SAVED_VIEWS_STORAGE_KEY = "deckledger-listings-saved-views.v1";

type ListingsViewMode = "inventory" | "marketplace_listings";

interface SavedListingView {
  id: string;
  name: string;
  viewMode: ListingsViewMode;
  searchQuery: string;
  activeTab: InventoryGroupTab;
  marketplaceFilter: string;
  accountFilter: string;
  sortField: SortField;
  sortDirection: SortDirection;
}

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
  { value: "cardmarket", label: "Cardmarket CSV" },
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
  initialTab = "all",
}: ListingsWorkspaceProps) {
  const router = useRouter();
  const [listings, setListings] = useState<ListingRow[]>(initialListings);
  const [inventorySource, setInventorySource] = useState<InventoryItemSnapshot[]>(
    () => inventoryItems as unknown as InventoryItemSnapshot[]
  );
  const [syncJobs, setSyncJobs] = useState<InventorySyncJobSnapshot[]>(initialSyncJobs);
  const [conflicts, setConflicts] = useState<InventoryConflictSnapshot[]>(initialConflicts);
  const [activeTab, setActiveTab] = useState<InventoryGroupTab>(initialTab);
  const [viewMode, setViewMode] = useState<ListingsViewMode>("inventory");
  const [savedViews, setSavedViews] = useState<SavedListingView[]>([]);
  const [savedViewName, setSavedViewName] = useState("");
  const [marketplaceFilter, setMarketplaceFilter] = useState<string>("all");
  const [accountFilter, setAccountFilter] = useState<string>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [syncingItemIds, setSyncingItemIds] = useState<Set<string>>(new Set());
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [issueQueueIds, setIssueQueueIds] = useState<string[]>([]);
  const [issueIndex, setIssueIndex] = useState(0);
  const [publishDialogOpen, setPublishDialogOpen] = useState(false);
  const [publishConnectionIds, setPublishConnectionIds] = useState<string[]>([]);
  const [inventoryLocations, setInventoryLocations] = useState<
    Array<{ id: string; code: string; path: string; name: string }>
  >([]);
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
  const [optionalColumns, setOptionalColumns] = useState<ListingColumnId[]>([]);

  // Read browser storage after mount so server and client render the same HTML.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const rawViews = window.localStorage.getItem(SAVED_VIEWS_STORAGE_KEY);
        if (rawViews) {
          const parsedViews = JSON.parse(rawViews) as SavedListingView[];
          if (Array.isArray(parsedViews)) setSavedViews(parsedViews.slice(0, 12));
        }
        const rawColumns = window.localStorage.getItem(COLUMNS_STORAGE_KEY);
        if (rawColumns) {
          const parsedColumns = JSON.parse(rawColumns);
          if (Array.isArray(parsedColumns)) {
            setOptionalColumns(parsedColumns as ListingColumnId[]);
          }
        }
      } catch {
        // Ignore malformed or unavailable storage.
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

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

  function persistSavedViews(next: SavedListingView[]) {
    setSavedViews(next);
    try {
      window.localStorage.setItem(SAVED_VIEWS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage may be unavailable; views still work for this session.
    }
  }

  function saveCurrentView() {
    const name = savedViewName.trim();
    if (!name) return;
    const entry: SavedListingView = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      viewMode,
      searchQuery,
      activeTab,
      marketplaceFilter,
      accountFilter,
      sortField,
      sortDirection,
    };
    persistSavedViews([entry, ...savedViews].slice(0, 12));
    setSavedViewName("");
  }

  function applySavedView(view: SavedListingView) {
    setViewMode(view.viewMode === "marketplace_listings" ? "marketplace_listings" : "inventory");
    setSearchQuery(view.searchQuery || "");
    setActiveTab(view.activeTab || "all");
    setMarketplaceFilter(view.marketplaceFilter || "all");
    setAccountFilter(view.accountFilter || "all");
    setSortField((view.sortField || "newest") as SortField);
    setSortDirection(view.sortDirection === "asc" ? "asc" : "desc");
    setSelectedIds(new Set());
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
      const unresolved =
        json.operations?.listingErrors?.unresolvedInventoryItemCount ?? 0;
      setInfo(
        `Inventory sync complete: ${queued} failed job${queued === 1 ? "" : "s"} requeued, ${repairs} repair${repairs === 1 ? "" : "s"} queued, ${completed} price/quantity update${completed === 1 ? "" : "s"} confirmed${failed > 0 ? `, ${failed} failed` : ""}. Inventory sync does not publish listings or fix policy errors${unresolved > 0 ? `; ${unresolved} inventory item${unresolved === 1 ? " still needs" : "s still need"} listing attention` : ""}.`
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
      const unresolved =
        json.operations?.listingErrors?.unresolvedInventoryItemCount ?? 0;
      setInfo(
        `Inventory sync for ${uniqueNewIds.length} item${uniqueNewIds.length === 1 ? "" : "s"}: ${completed} price/quantity update${completed === 1 ? "" : "s"} confirmed${failed > 0 ? `, ${failed} failed` : ""}.${unresolved > 0 ? ` ${unresolved} inventory item${unresolved === 1 ? " still has" : "s still have"} unresolved listing/policy errors; use Fix Issue to resolve them.` : ""}`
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

  async function handleInlineListingUpdate(
    listingId: string,
    patch: { listing_price?: number; quantity?: number }
  ): Promise<boolean> {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/listings/${listingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Could not update marketplace listing.");
        return false;
      }
      setInfo("Marketplace listing updated.");
      await Promise.all([refreshListings(), refreshLimitStatuses()]);
      return true;
    } catch {
      setError("Network error while updating marketplace listing.");
      return false;
    } finally {
      setBusy(false);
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

    const { csv, filename, summary } = exportListingsForProvider(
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
        summary
          ? summary.message
          : isEbayDrafts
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

  const selectableConnections = useMemo(
    () =>
      connections.filter(
        (c) => c.status === "connected" || c.status === "csv_only"
      ),
    [connections]
  );

  const selectedGroups = useMemo(
    () => groups.filter((g) => selectedIds.has(g.inventoryItemId)),
    [groups, selectedIds]
  );

  const selectedItemIds = useMemo(
    () => selectedGroups.map((group) => group.inventoryItemId),
    [selectedGroups]
  );

  const selectedIssueGroups = useMemo(
    () =>
      selectedGroups.filter(
        (g) =>
          g.status === "needs_attention" ||
          g.status === "sync_failed" ||
          g.hasSyncFailure
      ),
    [selectedGroups]
  );

  const issueGroups = useMemo(
    () =>
      issueQueueIds
        .map((id) => groups.find((group) => group.inventoryItemId === id))
        .filter((group): group is InventoryGroup => Boolean(group)),
    [groups, issueQueueIds]
  );
  const safeIssueIndex = Math.min(
    issueIndex,
    Math.max(issueGroups.length - 1, 0)
  );
  const issueGroup = issueGroups[safeIssueIndex] ?? null;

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

  // Consolidate account-level eBay policy/location errors into one notice
  // instead of presenting the same setup problem as separate per-row errors.
  const ebayAccountIssues = useMemo(() => {
    const pattern = /policy|policies|merchant inventory location|merchant location/i;
    const byConnection = new Map<
      string,
      { connectionId: string; label: string; itemIds: Set<string> }
    >();
    for (const group of marketplaceScopedGroups) {
      for (const account of group.accountGroups) {
        if (
          !account.connectionId ||
          (account.provider ?? "").toLowerCase() !== "ebay" ||
          !pattern.test(account.latestError ?? "")
        ) {
          continue;
        }
        const existing = byConnection.get(account.connectionId) ?? {
          connectionId: account.connectionId,
          label: account.accountName || account.displayLabel,
          itemIds: new Set<string>(),
        };
        existing.itemIds.add(group.inventoryItemId);
        byConnection.set(account.connectionId, existing);
      }
    }
    return Array.from(byConnection.values()).map((issue) => ({
      ...issue,
      affectedCount: issue.itemIds.size,
    }));
  }, [marketplaceScopedGroups]);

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

  const scopedListingRows: MarketplaceListingRow[] = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const listingById = new Map(listings.map((listing) => [listing.id, listing]));
    const rows: MarketplaceListingRow[] = [];
    for (const group of groups) {
      if (
        marketplaceFilter !== "all" &&
        !group.accountGroups.some((acc) => acc.provider === marketplaceFilter)
      ) {
        continue;
      }
      if (
        accountFilter !== "all" &&
        !group.accountGroups.some((acc) => acc.connectionId === accountFilter)
      ) {
        continue;
      }
      if (q && !group.searchText.includes(q)) continue;
      for (const publication of group.publications) {
        const listing = listingById.get(publication.listingId);
        if (!listing) continue;
        rows.push({ group, publication, listing });
      }
    }
    return rows;
  }, [groups, listings, marketplaceFilter, accountFilter, searchQuery]);

  const marketplaceListingRows = useMemo(
    () =>
      scopedListingRows.filter(({ publication }) => {
        if (activeTab === "all") return true;
        if (activeTab === "active") return publication.publicationStatus === "active";
        if (activeTab === "draft") return publication.publicationStatus === "draft";
        if (activeTab === "sold_out") return publication.publicationStatus === "ended";
        if (activeTab === "syncing") return publication.publicationStatus === "syncing";
        if (activeTab === "needs_attention") {
          return (
            publication.publicationStatus === "sync_failed" ||
            publication.publicationStatus === "needs_attention"
          );
        }
        return true;
      }),
    [scopedListingRows, activeTab]
  );

  const listingTabCounts = useMemo(() => {
    const counts = {
      all: scopedListingRows.length,
      active: 0,
      draft: 0,
      sold_out: 0,
      syncing: 0,
      needs_attention: 0,
    };
    for (const { publication } of scopedListingRows) {
      if (publication.publicationStatus === "active") counts.active += 1;
      else if (publication.publicationStatus === "draft") counts.draft += 1;
      else if (publication.publicationStatus === "ended") counts.sold_out += 1;
      else if (publication.publicationStatus === "syncing") counts.syncing += 1;
      else if (
        publication.publicationStatus === "sync_failed" ||
        publication.publicationStatus === "needs_attention"
      ) {
        counts.needs_attention += 1;
      }
    }
    return counts;
  }, [scopedListingRows]);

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
    setSelectedIds(new Set());
  }

  function changeStatusTab(nextTab: InventoryGroupTab) {
    setActiveTab(nextTab);
    setSelectedIds(new Set());
  }

  function openIssueQueue(items: InventoryGroup[]) {
    if (items.length === 0) return;
    setIssueQueueIds(items.map((item) => item.inventoryItemId));
    setIssueIndex(0);
  }

  function closeIssuePanel() {
    setIssueQueueIds([]);
    setIssueIndex(0);
  }

  function openPublishDialog() {
    setPublishConnectionIds(selectableConnections.map((c) => c.id));
    setPublishDialogOpen(true);
  }

  function continueToPublish() {
    if (selectedItemIds.length === 0 || publishConnectionIds.length === 0) return;
    const sp = new URLSearchParams();
    sp.set("inventoryItemId", selectedItemIds.join(","));
    sp.set("connectionId", publishConnectionIds.join(","));
    setPublishDialogOpen(false);
    router.push(`/listings/create?${sp.toString()}`);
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

  async function openBulkEdit() {
    if (selectedItemIds.length === 0) return;
    if (inventoryLocations.length === 0) {
      try {
        const res = await fetch("/api/locations");
        const json = await res.json().catch(() => ({}));
        if (Array.isArray(json.locations)) setInventoryLocations(json.locations);
      } catch {
        // Keep bulk edit usable without location options.
      }
    }
    setBulkEditOpen(true);
  }

  const summaryCards: Array<{
    key: InventoryGroupTab;
    label: string;
    value: number;
    tone?: string;
  }> = [
    { key: "all", label: "All Items", value: tabCounts.all },
    {
      key: "active",
      label: "Active",
      value: tabCounts.active,
      tone: "text-emerald-600 dark:text-emerald-400",
    },
    { key: "draft", label: "Drafts", value: tabCounts.draft },
    {
      key: "needs_attention",
      label: "Needs Attention",
      value: tabCounts.needs_attention,
      tone:
        tabCounts.needs_attention > 0
          ? "text-destructive"
          : "text-foreground",
    },
  ];

  const statusTabs: Array<{ key: InventoryGroupTab; label: string; count: number }> = [
    { key: "all", label: "All Statuses", count: tabCounts.all },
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

  const listingSummaryCards: Array<{
    key: InventoryGroupTab;
    label: string;
    value: number;
    tone?: string;
  }> = [
    { key: "all", label: "All Listings", value: listingTabCounts.all },
    {
      key: "active",
      label: "Active",
      value: listingTabCounts.active,
      tone: "text-emerald-600 dark:text-emerald-400",
    },
    { key: "draft", label: "Drafts", value: listingTabCounts.draft },
    {
      key: "needs_attention",
      label: "Needs Attention",
      value: listingTabCounts.needs_attention,
      tone:
        listingTabCounts.needs_attention > 0
          ? "text-destructive"
          : "text-foreground",
    },
  ];

  const listingStatusTabs: Array<{ key: InventoryGroupTab; label: string; count: number }> = [
    { key: "all", label: "All Statuses", count: listingTabCounts.all },
    { key: "active", label: "Active", count: listingTabCounts.active },
    { key: "draft", label: "Drafts", count: listingTabCounts.draft },
    { key: "sold_out", label: "Ended", count: listingTabCounts.sold_out },
    { key: "syncing", label: "Syncing", count: listingTabCounts.syncing },
    {
      key: "needs_attention",
      label: "Needs Attention",
      count: listingTabCounts.needs_attention,
    },
  ];

  const activeSummaryCards =
    viewMode === "marketplace_listings" ? listingSummaryCards : summaryCards;
  const activeStatusTabs =
    viewMode === "marketplace_listings" ? listingStatusTabs : statusTabs;
  const showFeesColumn = optionalColumns.includes("fees");
  const showProfitColumn = optionalColumns.includes("estimatedProfit");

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
    <div className="space-y-3.5 pb-20">
      <PageHeader
        title="Listings"
        description="Publish and manage card listings across your connected marketplaces."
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

      <div
        role="tablist"
        aria-label="Listings view mode"
        className="flex w-fit gap-1 rounded-lg border bg-muted/35 p-1"
      >
        {(
          [
            { id: "inventory", label: "Inventory View" },
            { id: "marketplace_listings", label: "Marketplace Listings View" },
          ] as const
        ).map((mode) => (
          <button
            key={mode.id}
            type="button"
            role="tab"
            aria-selected={viewMode === mode.id}
            onClick={() => setViewMode(mode.id)}
            className={cn(
              "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              viewMode === mode.id
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {mode.label}
          </button>
        ))}
      </div>

      {/* Compact Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Listing status summary"
          className="flex w-full items-stretch divide-x overflow-x-auto rounded-lg border bg-card shadow-xs sm:w-auto"
        >
          {activeSummaryCards.map((card) => {
            const active = activeTab === card.key;
            return (
              <button
                key={card.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => changeStatusTab(card.key)}
                className={cn(
                  "flex shrink-0 items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-muted/50",
                  active ? "bg-primary/5" : ""
                )}
              >
                <span
                  className={cn(
                    "font-medium",
                    active ? "text-foreground" : "text-muted-foreground"
                  )}
                >
                  {card.label}
                </span>
                <span
                  className={cn(
                    "text-sm font-semibold tabular-nums",
                    card.tone ?? "text-foreground"
                  )}
                >
                  {card.value}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-3 text-[11px] text-muted-foreground tabular-nums">
          <span>
            {viewMode === "marketplace_listings" ? (
              <>
                {marketplaceListingRows.length} listing
                {marketplaceListingRows.length === 1 ? "" : "s"}
              </>
            ) : (
              <>
                {visibleGroups.length} item{visibleGroups.length === 1 ? "" : "s"} ·{" "}
                {exportRows.length} listing{exportRows.length === 1 ? "" : "s"}
              </>
            )}
          </span>
          <span className="hidden sm:inline">
            {viewMode === "marketplace_listings"
              ? `${listingTabCounts.active} active`
              : `${summaryMetrics.activeListings} live`}
          </span>
        </div>
      </div>

      {/* Unified Toolbar */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg bg-card p-2 shadow-xs">
        <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSelectedIds(new Set());
            }}
            placeholder="Search card, SKU, set..."
            className="h-8 pl-8 pr-7 text-xs"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear search"
              className="absolute right-2.5 top-2 text-muted-foreground transition-colors hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <select
          value={activeTab}
          onChange={(e) =>
            changeStatusTab(e.target.value as InventoryGroupTab)
          }
          aria-label="Filter by status"
          className="h-8 rounded-md border bg-background px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {activeStatusTabs.map((tab) => (
            <option key={tab.key} value={tab.key}>
              {tab.label} ({tab.count})
            </option>
          ))}
        </select>

        <select
          value={marketplaceFilter}
          onChange={(e) => {
            setMarketplaceFilter(e.target.value);
            setAccountFilter("all");
            setSelectedIds(new Set());
          }}
          aria-label="Filter by marketplace"
          className="h-8 rounded-md border bg-background px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="all">All Marketplaces</option>
          {marketplaceCounts.map(([provider, count]) => (
            <option key={provider} value={provider}>
              {getProviderDisplayName(provider)} ({count})
            </option>
          ))}
        </select>

        <select
          value={accountFilter}
          onChange={(e) => {
            setAccountFilter(e.target.value);
            setSelectedIds(new Set());
          }}
          aria-label="Filter by connected marketplace account"
          disabled={accountOptions.length === 0}
          className="h-8 max-w-[200px] rounded-md border bg-background px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <option value="all">
            All Connected Accounts{accountOptions.length > 0 ? ` (${accountOptions.length})` : ""}
          </option>
          {accountOptions.map((acc) => (
            <option key={acc.id} value={acc.id}>
              {acc.label} ({acc.count})
            </option>
          ))}
        </select>

        <select
          value={sortSelectValue}
          onChange={(e) => {
            const [f, d] = e.target.value.split(":");
            setSortField(f as SortField);
            setSortDirection(d as SortDirection);
          }}
          aria-label="Sort listings"
          className="h-8 rounded-md border bg-background px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {SORT_ITEMS.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>

        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button size="sm" variant="outline" className="h-8 text-xs">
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

        {hasActiveFilters && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={resetFilters}
            className="h-8 text-xs text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="mr-1 h-3 w-3" />
            Clear Filters
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-card px-2 py-1.5 shadow-xs">
        <span className="text-[11px] font-medium text-muted-foreground">Saved views</span>
        {savedViews.map((view) => (
          <span
            key={view.id}
            className="inline-flex items-center gap-0.5 rounded-full border bg-muted/30 py-0.5 pl-2 pr-0.5 text-[11px]"
          >
            <button
              type="button"
              onClick={() => applySavedView(view)}
              className="font-medium hover:text-primary"
              title="Apply saved view"
            >
              {view.name}
            </button>
            <button
              type="button"
              onClick={() => persistSavedViews(savedViews.filter((v) => v.id !== view.id))}
              aria-label={`Delete saved view ${view.name}`}
              className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-destructive"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <div className="ml-auto flex min-w-[170px] flex-1 items-center gap-1 sm:max-w-[280px]">
          <Input
            value={savedViewName}
            onChange={(e) => setSavedViewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") saveCurrentView();
            }}
            placeholder="Name this view…"
            aria-label="Saved listings view name"
            className="h-7 flex-1 text-[11px]"
          />
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={!savedViewName.trim()}
            onClick={saveCurrentView}
          >
            <Save className="mr-1 h-3 w-3" />
            Save View
          </Button>
        </div>
      </div>

      {ebayAccountIssues.map((issue) => (
        <Alert key={issue.connectionId} variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
            <div>
              <AlertTitle className="text-xs font-semibold">
                eBay Account Configuration Required
              </AlertTitle>
              <AlertDescription className="text-xs">
                {issue.affectedCount} listing
                {issue.affectedCount === 1 ? "" : "s"} affected on{" "}
                {issue.label}. Configure account-level business policies and
                merchant location once; affected listings are revalidated after
                saving.
              </AlertDescription>
            </div>
            <Button
              type="button"
              size="xs"
              variant="outline"
              render={<Link href="/marketplaces" />}
              nativeButton={false}
              className="shrink-0 border-destructive/40 bg-background text-destructive hover:bg-destructive/10"
            >
              <Store className="mr-1 h-3 w-3" />
              Configure eBay
            </Button>
          </div>
        </Alert>
      ))}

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

      {viewMode === "inventory" ? (
        <ConsolidatedListingsTable
          groups={visibleGroups}
          allGroupCount={groups.length}
          connections={connections.map((c) => ({
            id: c.id,
            provider: c.provider,
            region: c.region ?? null,
            account_identifier: c.account_identifier ?? null,
            shop_domain: c.shop_domain ?? null,
            policies: c.policies ?? null,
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
          onOpenIssue={(group) => openIssueQueue([group])}
        />
      ) : (
        <MarketplaceListingsView
          rows={marketplaceListingRows}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelect}
          feeEstimateById={feeEstimateById}
          syncingItemIds={syncingItemIds}
          busy={busy}
          showFees={showFeesColumn}
          showProfit={showProfitColumn}
          onOpenDetails={setDetailsListingId}
          onEdit={openEdit}
          onRowAction={handleRowAction}
          onInlineUpdate={handleInlineListingUpdate}
          onSyncItem={(id) => void handleSyncItems([id])}
          onResetFilters={resetFilters}
          hasActiveFilters={hasActiveFilters}
        />
      )}

      {/* Sticky Bulk Action Bar */}
      {selectedGroups.length > 0 && (
        <div className="sticky bottom-3 z-30 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background/95 px-3.5 py-2 text-xs shadow-lg backdrop-blur">
          <span className="font-medium tabular-nums">
            {selectedGroups.length} item{selectedGroups.length === 1 ? "" : "s"} selected
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="xs"
              render={
                <Link
                  href={`/listings/create?inventoryItemId=${selectedItemIds.join(",")}`}
                />
              }
              nativeButton={false}
            >
              <Plus className="mr-1 h-3 w-3" />
              Create Listings
            </Button>
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={selectableConnections.length === 0}
              onClick={openPublishDialog}
              title={
                selectableConnections.length === 0
                  ? "Connect a marketplace account first"
                  : "Choose marketplaces and continue to publish"
              }
            >
              <Send className="mr-1 h-3 w-3" />
              Publish to Marketplace
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => void openBulkEdit()}
            >
              <Pencil className="mr-1 h-3 w-3" />
              Edit
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={selectedIssueGroups.length === 0}
              onClick={() => openIssueQueue(selectedIssueGroups)}
              title={
                selectedIssueGroups.length === 0
                  ? "No selected items have listing issues"
                  : "Review and fix listing issues for selected items"
              }
            >
              <AlertTriangle className="mr-1 h-3 w-3" />
              Fix Issues
              {selectedIssueGroups.length > 0
                ? ` (${selectedIssueGroups.length})`
                : ""}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    aria-label="More bulk actions"
                  >
                    <MoreHorizontal className="mr-1 h-3 w-3" />
                    More Actions
                  </Button>
                }
              />
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem
                  disabled={busy || syncingItemIds.size > 0}
                  onClick={() => void handleSyncItems(selectedItemIds)}
                >
                  {syncingItemIds.size > 0 ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3.5 w-3.5" />
                  )}
                  Sync Selected
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setSelectedIds(new Set())}>
                  Clear Selection
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      )}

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

      <ListingIssueSheet
        key={
          issueGroup
            ? `${issueGroup.inventoryItemId}:${safeIssueIndex}`
            : "closed"
        }
        open={Boolean(issueGroup)}
        group={issueGroup}
        connections={connections}
        syncing={
          issueGroup ? syncingItemIds.has(issueGroup.inventoryItemId) : false
        }
        onClose={closeIssuePanel}
        onOpenDetails={(listingId) => {
          closeIssuePanel();
          setDetailsListingId(listingId);
        }}
        onEdit={(listing) => {
          closeIssuePanel();
          openEdit(listing);
        }}
        onSyncItem={(id) => handleSyncItems([id])}
        onRefresh={refreshListings}
        issuePosition={
          issueGroups.length > 1
            ? { current: safeIssueIndex + 1, total: issueGroups.length }
            : undefined
        }
        onNextIssue={
          issueGroups.length > 1 && safeIssueIndex < issueGroups.length - 1
            ? () => setIssueIndex((index) => index + 1)
            : undefined
        }
      />

      <Dialog open={publishDialogOpen} onOpenChange={setPublishDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Publish to Marketplace</DialogTitle>
            <DialogDescription className="text-xs">
              Choose the connected marketplace accounts for the{" "}
              {selectedGroups.length} selected item
              {selectedGroups.length === 1 ? "" : "s"}. You will review prices and
              publish in the next step.
            </DialogDescription>
          </DialogHeader>
          {selectableConnections.length === 0 ? (
            <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
              <p>No connected marketplace accounts are available.</p>
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="mt-2"
                render={<Link href="/marketplaces" />}
                nativeButton={false}
              >
                <Store className="mr-1 h-3 w-3" />
                Manage Marketplaces
              </Button>
            </div>
          ) : (
            <div className="space-y-1.5">
              {selectableConnections.map((conn) => {
                const checked = publishConnectionIds.includes(conn.id);
                return (
                  <button
                    key={conn.id}
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    onClick={() =>
                      setPublishConnectionIds((prev) =>
                        prev.includes(conn.id)
                          ? prev.filter((id) => id !== conn.id)
                          : [...prev, conn.id]
                      )
                    }
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-xs transition-colors",
                      checked
                        ? "border-primary bg-primary/[0.06] ring-1 ring-primary/20"
                        : "bg-background hover:border-primary/40 hover:bg-muted/40"
                    )}
                  >
                    <MarketplaceIcon
                      provider={asProvider(conn.provider)}
                      size="sm"
                      className="h-4 w-4 rounded-sm shadow-none ring-0"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">
                        {getProviderDisplayName(conn.provider)}
                      </span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {conn.account_identifier ||
                          conn.shop_domain ||
                          (conn.status === "csv_only"
                            ? "CSV export and drafts"
                            : "Connected account")}
                      </span>
                    </span>
                    <span
                      className={cn(
                        "flex h-4 w-4 shrink-0 items-center justify-center rounded border-2",
                        checked
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-muted-foreground/35"
                      )}
                      aria-hidden="true"
                    >
                      {checked ? "✓" : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setPublishDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={
                selectableConnections.length === 0 ||
                publishConnectionIds.length === 0
              }
              onClick={continueToPublish}
            >
              <Send className="mr-1.5 h-3.5 w-3.5" />
              Continue to Publish
            </Button>
          </DialogFooter>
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

      <BulkEditDialog
        open={bulkEditOpen}
        itemIds={selectedItemIds}
        listedCount={
          selectedGroups.filter((g) =>
            g.publications.some((p) => p.listing.status === "active")
          ).length
        }
        locations={inventoryLocations}
        onClose={() => setBulkEditOpen(false)}
        onApplied={async (updatedCount) => {
          setBulkEditOpen(false);
          setSelectedIds(new Set());
          setInfo(
            `Updated ${updatedCount} inventory item${updatedCount === 1 ? "" : "s"}.`
          );
          await refreshListings();
        }}
      />

      <FeeBreakdownDialog
        listing={feeBreakdownTarget}
        onClose={() => setFeeBreakdownTarget(null)}
      />
    </div>
  );
}
