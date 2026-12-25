"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  SquarePen,
  Trash2,
} from "lucide-react";
import type {
  MarketplaceConnectionRecord,
  MarketplaceDefinition,
  MarketplaceSyncLogRecord,
} from "@/lib/marketplaces/types";
import {
  MANAGEMENT_PUBLICATION_LABEL,
  MANAGEMENT_SYNC_STATUS_LABEL,
  buildMarketplaceProductGroups,
  getManagementActions,
  resolveManagementListingUrl,
  summarizeMarketplaceManagement,
  type ManagementConflict,
  type ManagementInventoryItem,
  type ManagementListing,
  type ManagementSyncJob,
  type ManagementSyncRun,
  type MarketplaceProductGroup,
  type MarketplaceProductSyncStatus,
} from "@/lib/marketplaces/management";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import {
  ConnectionStatusBadge,
  formatFullDateTime,
  formatRelativeSync,
} from "@/components/marketplaces/connection-status-badge";
import { ListingCardImage } from "@/components/listings/listing-card-image";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

interface ManagementData {
  connection: MarketplaceConnectionRecord;
  listings: ManagementListing[];
  inventoryItems: ManagementInventoryItem[];
  syncJobs: ManagementSyncJob[];
  conflicts: ManagementConflict[];
  syncLogs: MarketplaceSyncLogRecord[];
  syncRuns: ManagementSyncRun[];
}

interface MarketplaceManagementViewProps {
  connection: MarketplaceConnectionRecord;
  definition?: MarketplaceDefinition;
  settingsContent?: ReactNode;
  onBack: () => void;
  onConnectionChanged: () => void | Promise<void>;
}

type TabId = "products" | "activity" | "settings";

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "products", label: "Products" },
  { id: "activity", label: "Sync Activity" },
  { id: "settings", label: "Connection" },
];

const SYNC_STATUS_STYLES: Record<MarketplaceProductSyncStatus, string> = {
  synced:
    "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  syncing: "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  out_of_sync:
    "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  failed:
    "border-destructive/30 bg-destructive/10 text-destructive",
  sold_out:
    "border-slate-400/30 bg-slate-500/10 text-slate-700 dark:text-slate-300",
  draft: "border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  not_listed: "border-border bg-muted/60 text-muted-foreground",
};

const PUBLICATION_STYLES: Record<
  MarketplaceProductGroup["publicationSummary"],
  string
> = {
  active:
    "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  draft: "border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  error: "border-destructive/30 bg-destructive/10 text-destructive",
  ended: "border-border bg-muted/60 text-muted-foreground",
  not_listed: "border-border bg-muted/60 text-muted-foreground",
  mixed: "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
};

function getCardImageUrls(inventory: ManagementInventoryItem): string[] {
  const catalog = Array.isArray(inventory.card_catalog)
    ? inventory.card_catalog[0] ?? null
    : inventory.card_catalog ?? null;
  return [inventory.image_url, catalog?.image_url].filter(
    (url): url is string => typeof url === "string" && url.trim().length > 0
  );
}

function formatMoney(value: number | string | null | undefined, currency?: string | null) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "—";
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: (currency || "USD").toUpperCase(),
    }).format(amount);
  } catch {
    return amount.toFixed(2);
  }
}

function normalizeTime(iso: string | null | undefined): number {
  if (!iso) return 0;
  const value = new Date(iso).getTime();
  return Number.isFinite(value) ? value : 0;
}

function SyncStatusBadge({ status }: { status: MarketplaceProductSyncStatus }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium leading-none",
        SYNC_STATUS_STYLES[status]
      )}
    >
      {status === "syncing" && <Loader2 className="h-3 w-3 animate-spin" />}
      {MANAGEMENT_SYNC_STATUS_LABEL[status]}
    </span>
  );
}

function PublicationBadge({ group }: { group: MarketplaceProductGroup }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none",
        PUBLICATION_STYLES[group.publicationSummary]
      )}
    >
      {MANAGEMENT_PUBLICATION_LABEL[group.publicationSummary]}
    </span>
  );
}

function buildSyncRequest(
  connection: MarketplaceConnectionRecord
): { url: string; body: Record<string, unknown> } | null {
  if (connection.status === "csv_only") return null;
  switch (connection.provider) {
    case "ebay":
      return {
        url: "/api/marketplaces/ebay/sync",
        body: { connectionId: connection.id, syncType: "orders", sinceDays: 14 },
      };
    case "shopify":
      return {
        url: "/api/marketplaces/shopify/sync",
        body: { connectionId: connection.id, action: "full" },
      };
    case "square":
      return {
        url: "/api/marketplaces/square/sync",
        body: { connectionId: connection.id, syncType: "orders" },
      };
    case "whatnot":
      return {
        url: "/api/marketplaces/whatnot/sync",
        body: { connectionId: connection.id, syncType: "orders" },
      };
    case "wix":
      return {
        url: "/api/marketplaces/wix/sync",
        body: { connectionId: connection.id, syncType: "orders" },
      };
    case "woocommerce":
      return {
        url: "/api/marketplaces/woocommerce/sync",
        body: { connectionId: connection.id, syncType: "orders" },
      };
    default:
      return null;
  }
}

function isLiveProvider(provider: string): boolean {
  return ["ebay", "shopify", "square", "whatnot", "wix", "woocommerce"].includes(
    provider
  );
}

export function MarketplaceManagementView({
  connection,
  definition,
  settingsContent,
  onBack,
  onConnectionChanged,
}: MarketplaceManagementViewProps) {
  const [data, setData] = useState<ManagementData | null>(null);
  const [liveConnection, setLiveConnection] = useState(connection);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const [tab, setTab] = useState<TabId>("products");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [publicationFilter, setPublicationFilter] = useState("all");
  const [sortBy, setSortBy] = useState("card_asc");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const [editListing, setEditListing] = useState<ManagementListing | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [editQuantity, setEditQuantity] = useState("");
  const [endListing, setEndListing] = useState<ManagementListing | null>(null);
  const [errorGroupId, setErrorGroupId] = useState<string | null>(null);

  const loadData = useCallback(
    async () => {
      try {
        const res = await fetch(
          `/api/marketplaces/${connection.id}/management`,
          { cache: "no-store" }
        );
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(json.error || "Could not load marketplace data.");
        }
        setData({
          connection: json.connection,
          listings: Array.isArray(json.listings) ? json.listings : [],
          inventoryItems: Array.isArray(json.inventoryItems)
            ? json.inventoryItems
            : [],
          syncJobs: Array.isArray(json.syncJobs) ? json.syncJobs : [],
          conflicts: Array.isArray(json.conflicts) ? json.conflicts : [],
          syncLogs: Array.isArray(json.syncLogs) ? json.syncLogs : [],
          syncRuns: Array.isArray(json.syncRuns) ? json.syncRuns : [],
        });
        if (json.connection) setLiveConnection(json.connection);
        setLoadError(null);
      } catch (error) {
        setLoadError(
          error instanceof Error
            ? error.message
            : "Could not load marketplace data."
        );
      } finally {
        setLoading(false);
      }
    },
    [connection.id]
  );

  useEffect(() => {
    // Async fetch updates state after the request resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadData();
  }, [loadData]);

  const listingCurrency =
    liveConnection.currency ||
    data?.inventoryItems.find((item) => item.currency)?.currency ||
    "USD";
  const providerName =
    definition?.name || liveConnection.provider.replace(/_/g, " ");
  const capabilities = definition?.capabilities ?? liveConnection.capabilities;
  const isCsvOnly =
    liveConnection.status === "csv_only" ||
    capabilities.authentication === "csv_only";
  const isConnected = liveConnection.status === "connected";
  const canPublish = Boolean(capabilities.productListing) && !isCsvOnly;

  const groups = useMemo(
    () =>
      buildMarketplaceProductGroups({
        inventoryItems: data?.inventoryItems ?? [],
        listings: data?.listings ?? [],
        syncJobs: data?.syncJobs ?? [],
        conflicts: data?.conflicts ?? [],
      }),
    [data]
  );
  const summary = useMemo(
    () => summarizeMarketplaceManagement(groups, data?.listings ?? []),
    [groups, data]
  );
  const orphanListings = useMemo(
    () => (data?.listings ?? []).filter((listing) => !listing.inventory_item_id),
    [data]
  );

  const lastSuccessfulLog = useMemo(
    () =>
      (data?.syncLogs ?? []).find((log) => log.status === "completed") ?? null,
    [data]
  );
  const lastSuccessfulSync =
    liveConnection.last_successful_sync_at ||
    lastSuccessfulLog?.completed_at ||
    lastSuccessfulLog?.started_at ||
    liveConnection.last_synced_at;

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const statusRank: Record<string, number> = {
      failed: 0,
      out_of_sync: 1,
      syncing: 2,
      sold_out: 3,
      draft: 4,
      synced: 5,
      not_listed: 6,
    };
    const list = groups.filter((group) => {
      if (q && !group.searchText.includes(q)) return false;
      if (statusFilter !== "all") {
        if (statusFilter === "attention") {
          if (!["failed", "out_of_sync"].includes(group.syncStatus)) return false;
        } else if (group.syncStatus !== statusFilter) {
          return false;
        }
      }
      if (
        publicationFilter !== "all" &&
        group.publicationSummary !== publicationFilter
      ) {
        return false;
      }
      return true;
    });

    list.sort((a, b) => {
      switch (sortBy) {
        case "available_desc":
          return b.available - a.available || a.searchText.localeCompare(b.searchText);
        case "available_asc":
          return a.available - b.available || a.searchText.localeCompare(b.searchText);
        case "qty_desc":
          return (
            b.publishedQuantity - a.publishedQuantity ||
            a.searchText.localeCompare(b.searchText)
          );
        case "status":
          return (
            (statusRank[a.syncStatus] ?? 9) - (statusRank[b.syncStatus] ?? 9) ||
            a.searchText.localeCompare(b.searchText)
          );
        case "newest":
          return (
            normalizeTime(b.createdAt) - normalizeTime(a.createdAt) ||
            a.searchText.localeCompare(b.searchText)
          );
        default:
          return (
            String(a.inventory.card_name || "").localeCompare(
              String(b.inventory.card_name || "")
            ) || a.searchText.localeCompare(b.searchText)
          );
      }
    });
    return list;
  }, [groups, search, statusFilter, publicationFilter, sortBy]);

  const duplicateGroups = useMemo(
    () => groups.filter((group) => group.hasDuplicateListings),
    [groups]
  );
  const oversellGroups = useMemo(
    () =>
      groups.filter(
        (group) =>
          group.hasOversellRisk ||
          (group.available <= 0 && group.activeListings.length > 0)
      ),
    [groups]
  );

  async function refreshAll() {
    await loadData();
    await onConnectionChanged();
  }

  async function runSyncNow() {
    const request = buildSyncRequest(liveConnection);
    if (!request) return;
    setBusy("sync");
    setFeedback(null);
    try {
      const res = await fetch(request.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request.body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false || json.success === false) {
        setFeedback({
          kind: "error",
          text: json.error || json.message || "Marketplace sync failed.",
        });
      } else {
        setFeedback({
          kind: "success",
          text: `${providerName} sync completed. Inventory and orders were checked.`,
        });
      }
      await refreshAll();
    } catch (error) {
      setFeedback({
        kind: "error",
        text: error instanceof Error ? error.message : "Marketplace sync failed.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function runInventoryResync(label = "inventory sync") {
    setBusy(`sync:${label}`);
    setFeedback(null);
    try {
      const res = await fetch("/api/listings/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "all" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false) {
        setFeedback({
          kind: "error",
          text: json.error || "Could not queue inventory sync.",
        });
      } else {
        setFeedback({
          kind: "success",
          text: "Inventory sync requested. Pending changes are queued for confirmation.",
        });
      }
      await refreshAll();
    } catch (error) {
      setFeedback({
        kind: "error",
        text: error instanceof Error ? error.message : "Could not queue sync.",
      });
    } finally {
      setBusy(null);
    }
  }

  function openEditDialog(listing: ManagementListing) {
    setEditListing(listing);
    setEditTitle(listing.title || "");
    setEditPrice(
      listing.listing_price !== null && listing.listing_price !== undefined
        ? String(listing.listing_price)
        : ""
    );
    setEditQuantity(
      listing.quantity !== null && listing.quantity !== undefined
        ? String(listing.quantity)
        : ""
    );
  }

  async function saveListingEdit() {
    if (!editListing) return;
    const price = Number(editPrice);
    const quantity = Number(editQuantity);
    if (!editTitle.trim()) {
      setFeedback({ kind: "error", text: "Listing title is required." });
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      setFeedback({ kind: "error", text: "Enter a listing price greater than 0." });
      return;
    }
    if (!Number.isFinite(quantity) || quantity < 0 || !Number.isInteger(quantity)) {
      setFeedback({ kind: "error", text: "Quantity must be a whole number." });
      return;
    }
    setBusy(`edit:${editListing.id}`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/listings/${editListing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          title: editTitle.trim(),
          listing_price: price,
          quantity,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({
          kind: "error",
          text: json.error || "Could not update listing.",
        });
        return;
      }
      setEditListing(null);
      setFeedback({
        kind: "success",
        text: "Listing updated. Inventory sync will confirm marketplace quantities.",
      });
      await refreshAll();
    } catch (error) {
      setFeedback({
        kind: "error",
        text: error instanceof Error ? error.message : "Could not update listing.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function confirmEndListing() {
    if (!endListing) return;
    setBusy(`end:${endListing.id}`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/listings/${endListing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "end" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({
          kind: "error",
          text: json.error || "Could not end listing.",
        });
        return;
      }
      setEndListing(null);
      setFeedback({
        kind: "success",
        text: "End listing request sent. Confirm on the marketplace before marking it complete.",
      });
      await refreshAll();
    } catch (error) {
      setFeedback({
        kind: "error",
        text: error instanceof Error ? error.message : "Could not end listing.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function retryFailedAction(group?: MarketplaceProductGroup) {
    const targetListing =
      group?.listings.find((listing) =>
        ["error", "failed"].includes((listing.status || "").toLowerCase())
      ) ?? null;

    if (
      targetListing &&
      isLiveProvider(liveConnection.provider) &&
      isConnected &&
      !(group && (group.failedJobs.length > 0 || group.pendingJobs.length > 0))
    ) {
      setBusy(`retry:${group?.inventoryItemId ?? targetListing.id}`);
      setFeedback(null);
      try {
        const res = await fetch(`/api/listings/${targetListing.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "publish" }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFeedback({
            kind: "error",
            text: json.error || "Retry failed.",
          });
          return;
        }
        setFeedback({
          kind: "success",
          text: "Retry sent to the marketplace. Waiting for confirmation.",
        });
        await refreshAll();
      } catch (error) {
        setFeedback({
          kind: "error",
          text: error instanceof Error ? error.message : "Retry failed.",
        });
      } finally {
        setBusy(null);
      }
      return;
    }

    await runInventoryResync("retry");
  }

  function toggleExpanded(inventoryItemId: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(inventoryItemId)) next.delete(inventoryItemId);
      else next.add(inventoryItemId);
      return next;
    });
  }

  function listingUrl(listing: ManagementListing): string | null {
    return resolveManagementListingUrl({
      provider: liveConnection.provider,
      listing,
      shopDomain: liveConnection.shop_domain ?? null,
      region: liveConnection.region ?? null,
    });
  }

  async function syncSingleListing(listing: ManagementListing) {
    if (listing.inventory_item_id) {
      await runInventoryResync(listing.id);
    }
  }

  if (!definition && !connection.capabilities) {
    return null;
  }

  const csvHref = `/api/listings/export?provider=${liveConnection.provider}`;
  const errorGroup = errorGroupId
    ? groups.find((group) => group.inventoryItemId === errorGroupId) ?? null
    : null;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="rounded-xl bg-card p-4 shadow-xs sm:p-5">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onBack}
              aria-label="Back to marketplaces"
              className="mt-0.5 shrink-0"
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <MarketplaceIcon provider={liveConnection.provider} size="lg" />
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
                  {providerName}
                </h1>
                <ConnectionStatusBadge status={liveConnection.status} />
              </div>
              <p className="text-sm text-muted-foreground">
                {liveConnection.account_identifier ||
                  liveConnection.shop_domain ||
                  "Managed marketplace account"}
                {liveConnection.region ? ` · ${liveConnection.region}` : ""}
              </p>
              <p className="text-xs text-muted-foreground">
                Last successful sync:{" "}
                <span className="font-medium text-foreground">
                  {formatFullDateTime(lastSuccessfulSync)}
                </span>
                {lastSuccessfulSync ? ` (${formatRelativeSync(lastSuccessfulSync)})` : ""}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 lg:justify-end">
            {canPublish && (
              <Button
                variant="default"
                render={
                  <Link
                    href={`/listings/create?connectionId=${encodeURIComponent(liveConnection.id)}`}
                  />
                }
              >
                <Plus className="h-4 w-4" />
                Publish Inventory
              </Button>
            )}
            {!canPublish && capabilities.csvExportFallback && (
              <Button
                variant="outline"
                render={<a href={csvHref} download />}
              >
                <Download className="h-4 w-4" />
                Export CSV
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => void runSyncNow()}
              disabled={isCsvOnly || busy === "sync" || !isConnected}
              title={
                isCsvOnly
                  ? "CSV-only channel: use Export CSV to sync listings."
                  : !isConnected
                    ? "Reconnect this account from Connection before syncing."
                    : undefined
              }
            >
              {busy === "sync" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              Sync Now
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setTab("settings")}
            >
              <Settings2 className="h-4 w-4" />
              Connection
            </Button>
          </div>
        </div>

        {!isCsvOnly && capabilities.csvExportFallback && (
          <div className="mt-3 flex justify-end">
            <a
              href={csvHref}
              download
              className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV fallback
            </a>
          </div>
        )}

        {(liveConnection.last_error || liveConnection.auth_error) && (
          <Alert variant="destructive" className="mt-4">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Connection needs attention</AlertTitle>
            <AlertDescription className="text-xs">
              {liveConnection.last_error || liveConnection.auth_error}
            </AlertDescription>
          </Alert>
        )}
      </div>

      {feedback && (
        <Alert
          variant={feedback.kind === "error" ? "destructive" : "default"}
          className={cn(
            feedback.kind === "success" &&
              "border-emerald-500/30 bg-emerald-500/5 text-emerald-800 dark:text-emerald-200"
          )}
        >
          {feedback.kind === "error" ? (
            <AlertTriangle className="h-4 w-4" />
          ) : (
            <CheckCircle2 className="h-4 w-4" />
          )}
          <AlertDescription className="text-xs">{feedback.text}</AlertDescription>
        </Alert>
      )}

      {loadError && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Could not load marketplace management data</AlertTitle>
          <AlertDescription className="flex items-center justify-between gap-3 text-xs">
            <span>{loadError}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void loadData()}
            >
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* Summary */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryCard
          label="Active Listings"
          value={summary.activeListings}
          helper="Published on this account"
          tone="default"
        />
        <SummaryCard
          label="Out of Sync"
          value={summary.outOfSync}
          helper="Quantity mismatch or failed sync"
          tone={summary.outOfSync > 0 ? "warning" : "default"}
        />
        <SummaryCard
          label="Sold Out"
          value={summary.soldOut}
          helper="DeckLedger available is zero"
          tone={summary.soldOut > 0 ? "warning" : "default"}
        />
        <SummaryCard
          label="Available to Publish"
          value={summary.availableToPublish}
          helper="In stock and not listed here"
          tone="default"
        />
      </div>

      {oversellGroups.length > 0 && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>
            {oversellGroups.length} sold-out item
            {oversellGroups.length === 1 ? "" : "s"} may still be active
          </AlertTitle>
          <AlertDescription className="text-xs">
            DeckLedger available quantity is zero, but an active marketplace
            listing may still show stock. Sync inventory or end the listing to
            prevent an oversell.
          </AlertDescription>
        </Alert>
      )}

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Marketplace management sections"
        className="flex flex-wrap items-center gap-1 rounded-xl bg-card p-1.5 shadow-xs"
      >
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={cn(
              "inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors",
              tab === item.id
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            {item.label}
            {item.id === "products" && data && (
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none",
                  tab === item.id
                    ? "bg-primary-foreground/20 text-primary-foreground"
                    : "bg-muted text-muted-foreground"
                )}
              >
                {groups.length}
              </span>
            )}
            {item.id === "activity" &&
              data &&
              data.syncJobs.filter((job) => job.status === "failed").length > 0 && (
                <span className="rounded-full bg-destructive px-1.5 py-0.5 text-[10px] font-semibold leading-none text-destructive-foreground">
                  {data.syncJobs.filter((job) => job.status === "failed").length}
                </span>
              )}
          </button>
        ))}
      </div>

      {tab === "products" && (
        <section className="space-y-4" role="tabpanel">
          <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 lg:flex-row lg:items-center">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search card name, set, collector number, or SKU"
                className="pl-9"
                aria-label="Search marketplace products"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Select
                value={statusFilter}
                onValueChange={(value) => setStatusFilter(value ?? "all")}
              >
                <SelectTrigger className="w-[170px]" aria-label="Filter by sync status">
                  <SelectValue placeholder="Sync status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All sync statuses</SelectItem>
                  <SelectItem value="attention">Needs attention</SelectItem>
                  <SelectItem value="synced">Synced</SelectItem>
                  <SelectItem value="syncing">Syncing</SelectItem>
                  <SelectItem value="out_of_sync">Out of Sync</SelectItem>
                  <SelectItem value="failed">Failed</SelectItem>
                  <SelectItem value="sold_out">Sold Out</SelectItem>
                  <SelectItem value="draft">Draft</SelectItem>
                  <SelectItem value="not_listed">Not listed</SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={publicationFilter}
                onValueChange={(value) => setPublicationFilter(value ?? "all")}
              >
                <SelectTrigger className="w-[170px]" aria-label="Filter by publication status">
                  <SelectValue placeholder="Publication" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All publication statuses</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="draft">Draft</SelectItem>
                  <SelectItem value="error">Needs Attention</SelectItem>
                  <SelectItem value="ended">Ended</SelectItem>
                  <SelectItem value="mixed">Partially active</SelectItem>
                  <SelectItem value="not_listed">Not listed</SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={sortBy}
                onValueChange={(value) => setSortBy(value ?? "card_asc")}
              >
                <SelectTrigger className="w-[170px]" aria-label="Sort products">
                  <SelectValue placeholder="Sort" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="card_asc">Card name A–Z</SelectItem>
                  <SelectItem value="status">Needs attention first</SelectItem>
                  <SelectItem value="available_desc">Available high to low</SelectItem>
                  <SelectItem value="available_asc">Available low to high</SelectItem>
                  <SelectItem value="qty_desc">Marketplace qty high to low</SelectItem>
                  <SelectItem value="newest">Newest inventory first</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {duplicateGroups.length > 0 && (
            <Alert>
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>
                {duplicateGroups.length} inventory item
                {duplicateGroups.length === 1 ? " has" : "s have"} more than one
                listing record
              </AlertTitle>
              <AlertDescription className="text-xs">
                Each inventory item is shown once. Expand the row to review every
                listing and variant. Nothing is merged or deleted automatically.
              </AlertDescription>
            </Alert>
          )}
          {orphanListings.length > 0 && (
            <Alert>
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>
                {orphanListings.length} listing record
                {orphanListings.length === 1 ? " is" : "s are"} not linked to
                DeckLedger inventory
              </AlertTitle>
              <AlertDescription className="text-xs">
                These records are kept intact and listed in Sync Activity for
                manual review. They were not merged by name or SKU.
              </AlertDescription>
            </Alert>
          )}

          {loading && !data ? (
            <div className="flex items-center justify-center gap-2 rounded-xl border bg-card py-16 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading marketplace products...
            </div>
          ) : filteredGroups.length === 0 ? (
            <div className="rounded-xl border bg-card px-6 py-12 text-center">
              <p className="text-sm font-medium">
                {groups.length === 0
                  ? "No DeckLedger inventory yet"
                  : "No products match these filters"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {groups.length === 0
                  ? "Add inventory in DeckLedger, then publish it to this marketplace."
                  : "Clear the search or adjust the status filters."}
              </p>
            </div>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden overflow-x-auto rounded-2xl border border-border/60 bg-card shadow-xs lg:block">
                <table className="w-full min-w-[880px] table-fixed">
                  <thead className="sticky top-0 z-10 bg-muted/95 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground backdrop-blur-xs">
                    <tr>
                      <th className="w-[38%] px-5 py-3.5">Product</th>
                      <th className="w-[15%] px-4 py-3.5">DeckLedger Available</th>
                      <th className="w-[17%] px-4 py-3.5">Marketplace Quantity</th>
                      <th className="w-[15%] px-4 py-3.5">Sync Status</th>
                      <th className="w-[15%] px-4 py-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredGroups.map((group) => {
                      const isOpen = expanded.has(group.inventoryItemId);
                      const actions = getManagementActions({
                        capabilities,
                        group,
                        connectionStatus: liveConnection.status,
                        hasViewableUrl: Boolean(
                          group.primaryListing && listingUrl(group.primaryListing)
                        ),
                      });
                      const primary = group.primaryListing;
                      return (
                        <ProductRow
                          key={group.inventoryItemId}
                          group={group}
                          isOpen={isOpen}
                          onToggle={() => toggleExpanded(group.inventoryItemId)}
                          actions={actions}
                          listingUrl={listingUrl}
                          providerName={providerName}
                          connectionId={liveConnection.id}
                          busy={busy}
                          currency={listingCurrency}
                          onEdit={openEditDialog}
                          onEnd={setEndListing}
                          onSync={(listing) => void syncSingleListing(listing)}
                          onViewError={() => setErrorGroupId(group.inventoryItemId)}
                          onRetry={() => void retryFailedAction(group)}
                          onPublishRetry={() => {
                            if (primary) void retryFailedAction(group);
                          }}
                        />
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile cards */}
              <div className="space-y-3 lg:hidden">
                {filteredGroups.map((group) => {
                  const isOpen = expanded.has(group.inventoryItemId);
                  const actions = getManagementActions({
                    capabilities,
                    group,
                    connectionStatus: liveConnection.status,
                    hasViewableUrl: Boolean(
                      group.primaryListing && listingUrl(group.primaryListing)
                    ),
                  });
                  return (
                    <ProductCard
                      key={group.inventoryItemId}
                      group={group}
                      isOpen={isOpen}
                      onToggle={() => toggleExpanded(group.inventoryItemId)}
                      actions={actions}
                      listingUrl={listingUrl}
                      providerName={providerName}
                      connectionId={liveConnection.id}
                      busy={busy}
                      currency={listingCurrency}
                      onEdit={openEditDialog}
                      onEnd={setEndListing}
                      onSync={(listing) => void syncSingleListing(listing)}
                      onViewError={() => setErrorGroupId(group.inventoryItemId)}
                      onRetry={() => void retryFailedAction(group)}
                    />
                  );
                })}
              </div>
            </>
          )}
        </section>
      )}

      {tab === "activity" && (
        <section className="space-y-5" role="tabpanel">
          <div className="rounded-xl border bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">Sync Activity</h2>
                <p className="text-xs text-muted-foreground">
                  Pending operations, failed updates, conflicts, and recent sync
                  history for {providerName}.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void runInventoryResync("activity")}
                disabled={busy !== null}
              >
                {busy === "sync:activity" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RotateCcw className="h-4 w-4" />
                )}
                Reconcile Inventory
              </Button>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div className="rounded-lg border bg-muted/20 p-3">
                <dt className="text-xs text-muted-foreground">Last successful sync</dt>
                <dd className="mt-1 font-medium">
                  {formatFullDateTime(lastSuccessfulSync)}
                </dd>
              </div>
              <div className="rounded-lg border bg-muted/20 p-3">
                <dt className="text-xs text-muted-foreground">Pending operations</dt>
                <dd className="mt-1 font-medium">
                  {data?.syncJobs.filter(
                    (job) => job.status === "pending" || job.status === "processing"
                  ).length ?? 0}
                </dd>
              </div>
              <div className="rounded-lg border bg-muted/20 p-3">
                <dt className="text-xs text-muted-foreground">Failed updates</dt>
                <dd className="mt-1 font-medium">
                  {data?.syncJobs.filter((job) => job.status === "failed").length ?? 0}
                </dd>
              </div>
              <div className="rounded-lg border bg-muted/20 p-3">
                <dt className="text-xs text-muted-foreground">Open conflicts</dt>
                <dd className="mt-1 font-medium">
                  {(data?.conflicts.length ?? 0) + orphanListings.length}
                </dd>
              </div>
            </dl>
          </div>

          <ActivityJobsList
            jobs={data?.syncJobs ?? []}
            onRetry={() => void runInventoryResync("failed-job")}
            busy={busy !== null}
          />

          <ActivityConflictsList
            conflicts={data?.conflicts ?? []}
            orphanListings={orphanListings}
            inventoryItems={data?.inventoryItems ?? []}
          />

          <div className="rounded-xl border bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Scheduled &amp; Manual Sync Runs</h3>
              {liveConnection.last_sync_attempt_at && (
                <span className="text-xs text-muted-foreground">
                  Last attempt {formatFullDateTime(liveConnection.last_sync_attempt_at)}
                </span>
              )}
            </div>
            {(data?.syncRuns ?? []).length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">
                No durable sync runs recorded for this connection yet.
              </p>
            ) : (
              <ul className="mt-3 divide-y">
                {(data?.syncRuns ?? []).map((run) => (
                  <li
                    key={run.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-medium capitalize">
                        {run.job_type.replace(/_/g, " ")}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatFullDateTime(run.started_at || run.created_at)} ·{" "}
                        {run.attempts ?? 1} attempt{(run.attempts ?? 1) === 1 ? "" : "s"}
                      </p>
                      {run.error_message && (
                        <p className="text-xs text-destructive">{run.error_message}</p>
                      )}
                    </div>
                    <span
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize",
                        run.status === "completed"
                          ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : run.status === "failed"
                            ? "border-destructive/30 bg-destructive/10 text-destructive"
                            : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                      )}
                    >
                      {run.status === "failed" ? "Failed · retry with reconciliation" : run.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border bg-card p-5">
            <h3 className="text-sm font-semibold">Recent Sync Logs</h3>
            {(data?.syncLogs ?? []).length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">
                No sync logs recorded for this connection yet.
              </p>
            ) : (
              <ul className="mt-3 divide-y">
                {(data?.syncLogs ?? []).map((log) => (
                  <li
                    key={log.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-medium capitalize">
                        {log.sync_type.replace(/_/g, " ")}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatFullDateTime(log.started_at)} ·{" "}
                        {log.items_processed ?? 0} processed ·{" "}
                        {log.items_failed ?? 0} failed
                      </p>
                      {log.error_message && (
                        <p className="text-xs text-destructive">{log.error_message}</p>
                      )}
                    </div>
                    <span
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize",
                        log.status === "completed"
                          ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : log.status === "failed"
                            ? "border-destructive/30 bg-destructive/10 text-destructive"
                            : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                      )}
                    >
                      {log.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {tab === "settings" && (
        <section role="tabpanel" className="space-y-4">
          <div className="rounded-xl border bg-card p-4 text-xs text-muted-foreground">
            Marketplace-specific connection, policy, and account settings for{" "}
            <span className="font-medium text-foreground">{providerName}</span>. The
            marketplace header, summary, and product table stay consistent across
            all marketplaces.
          </div>
          {settingsContent ? (
            <div className="overflow-hidden rounded-xl border bg-card [&>div>div:first-child]:hidden">
              {settingsContent}
            </div>
          ) : (
            <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
              No additional settings are available for this marketplace.
            </div>
          )}
        </section>
      )}

      {/* Edit listing dialog */}
      <Dialog
        open={Boolean(editListing)}
        onOpenChange={(open) => {
          if (!open) setEditListing(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Listing</DialogTitle>
            <DialogDescription>
              Update the DeckLedger listing record for {providerName}. Price and
              quantity changes are queued for marketplace synchronization where
              the marketplace API supports it.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="management-edit-title">Listing title</Label>
              <Input
                id="management-edit-title"
                value={editTitle}
                onChange={(event) => setEditTitle(event.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="management-edit-price">
                  Price ({listingCurrency})
                </Label>
                <Input
                  id="management-edit-price"
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={editPrice}
                  onChange={(event) => setEditPrice(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="management-edit-quantity">Marketplace quantity</Label>
                <Input
                  id="management-edit-quantity"
                  type="number"
                  min="0"
                  step="1"
                  value={editQuantity}
                  onChange={(event) => setEditQuantity(event.target.value)}
                />
              </div>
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
            <Button
              type="button"
              onClick={() => void saveListingEdit()}
              disabled={Boolean(editListing && busy === `edit:${editListing.id}`)}
            >
              {editListing && busy === `edit:${editListing.id}` && (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* End listing confirm dialog */}
      <Dialog
        open={Boolean(endListing)}
        onOpenChange={(open) => {
          if (!open) setEndListing(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>End Listing</DialogTitle>
            <DialogDescription>
              End “{endListing?.title}” on {providerName}? DeckLedger inventory is
              not deleted. The listing status is updated only after the
              marketplace responds.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setEndListing(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void confirmEndListing()}
              disabled={Boolean(endListing && busy === `end:${endListing.id}`)}
            >
              {endListing && busy === `end:${endListing.id}` ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              End Listing
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Sync error dialog */}
      <Dialog
        open={Boolean(errorGroupId)}
        onOpenChange={(open) => {
          if (!open) setErrorGroupId(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sync Error Details</DialogTitle>
            <DialogDescription>
              {errorGroup?.inventory.card_name ?? "Listing"} on {providerName}
            </DialogDescription>
          </DialogHeader>
          {errorGroup && (
            <div className="space-y-3 text-sm">
              {errorGroup.hasOversellRisk && (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertDescription className="text-xs">
                    Marketplace quantity ({errorGroup.publishedQuantity}) is
                    higher than DeckLedger available ({errorGroup.available}).
                    Sync inventory or end the listing to prevent an oversell.
                  </AlertDescription>
                </Alert>
              )}
              {errorGroup.listings
                .filter((listing) => listing.last_error)
                .map((listing) => (
                  <div key={listing.id} className="rounded-lg border p-3">
                    <p className="font-medium">{listing.title}</p>
                    <p className="mt-1 text-xs text-destructive">
                      {listing.last_error}
                    </p>
                  </div>
                ))}
              {errorGroup.failedJobs.map((job) => (
                <div key={job.id} className="rounded-lg border p-3">
                  <p className="text-xs font-medium capitalize">
                    Failed queue action: {job.action.replace(/_/g, " ")}
                  </p>
                  <p className="mt-1 text-xs text-destructive">
                    {job.last_error || "No error message recorded."}
                  </p>
                </div>
              ))}
              {!errorGroup.hasOversellRisk &&
                !errorGroup.listings.some((listing) => listing.last_error) &&
                errorGroup.failedJobs.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    No detailed error message was recorded. Retry the action or
                    reconcile inventory.
                  </p>
                )}
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setErrorGroupId(null)}
            >
              Close
            </Button>
            {errorGroup && (
              <Button
                type="button"
                onClick={() => {
                  setErrorGroupId(null);
                  void retryFailedAction(errorGroup);
                }}
                disabled={busy !== null}
              >
                <RotateCcw className="h-4 w-4" />
                Retry Failed Action
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SummaryCard({
  label,
  value,
  helper,
  tone,
}: {
  label: string;
  value: number;
  helper: string;
  tone: "default" | "warning";
}) {
  return (
    <div
      className={cn(
        "rounded-xl border bg-card p-4",
        tone === "warning" && "border-amber-500/30"
      )}
    >
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-1.5 text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-0.5 text-[11px] text-muted-foreground">{helper}</p>
    </div>
  );
}

interface ProductRowProps {
  group: MarketplaceProductGroup;
  isOpen: boolean;
  onToggle: () => void;
  actions: ReturnType<typeof getManagementActions>;
  listingUrl: (listing: ManagementListing) => string | null;
  providerName: string;
  connectionId: string;
  busy: string | null;
  currency: string;
  onEdit: (listing: ManagementListing) => void;
  onEnd: (listing: ManagementListing) => void;
  onSync: (listing: ManagementListing) => void;
  onViewError: () => void;
  onRetry: () => void;
  onPublishRetry?: () => void;
}

function ProductRow({
  group,
  isOpen,
  onToggle,
  actions,
  listingUrl,
  providerName,
  connectionId,
  busy,
  currency,
  onEdit,
  onEnd,
  onSync,
  onViewError,
  onRetry,
  onPublishRetry,
}: ProductRowProps) {
  const inventory = group.inventory;
  const primary = group.primaryListing;
  const imageUrls = getCardImageUrls(inventory);
  const isBusy = busy !== null;
  const canView = actions.includes("view_listing") && primary;
  const canEdit = actions.includes("edit_listing") && primary;
  const canEnd = actions.includes("end_listing") && group.activeListings.length > 0;
  const canSync =
    actions.includes("sync_inventory") && group.activeListings.length > 0;
  const canRetry = actions.includes("retry_failed_action");
  const canPublish = actions.includes("publish_inventory");
  const hasMenu =
    canEnd ||
    canSync ||
    canRetry ||
    actions.includes("view_sync_error") ||
    group.hasDuplicateListings ||
    canView;

  const endTarget = group.activeListings[0] ?? primary;
  const primaryAction = (() => {
    if (group.syncStatus === "failed" && canRetry)
      return (
        <Button type="button" size="sm" variant="outline" onClick={onRetry} disabled={isBusy}>
          <RotateCcw className="h-3.5 w-3.5" />
          Retry
        </Button>
      );
    if (group.syncStatus === "out_of_sync" && canSync) {
      const target = group.activeListings[0];
      return (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => target && onSync(target)}
          disabled={isBusy}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Sync
        </Button>
      );
    }
    if (canPublish) {
      return (
        <Button
          size="sm"
          variant="outline"
          render={
            <Link
              href={`/listings/create?connectionId=${encodeURIComponent(connectionId)}&inventoryItemId=${encodeURIComponent(group.inventoryItemId)}`}
            />
          }
        >
          <Plus className="h-3.5 w-3.5" />
          Publish
        </Button>
      );
    }
    if (canView && primary) {
      return (
        <Button
          size="sm"
          variant="outline"
          render={
            <a
              href={listingUrl(primary) ?? "#"}
              target="_blank"
              rel="noreferrer"
            />
          }
        >
          <ExternalLink className="h-3.5 w-3.5" />
          View
        </Button>
      );
    }
    if (group.draftListings.length > 0 && primary) {
      return (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onEdit(primary)}
          disabled={isBusy}
        >
          <Pencil className="h-3.5 w-3.5" />
          Edit
        </Button>
      );
    }
    return null;
  })();

  return (
    <>
      <tr className="border-b align-top transition-colors last:border-b-0 hover:bg-muted/20">
        <td className="px-5 py-4">
          <div className="flex items-start gap-3.5">
            <button
              type="button"
              onClick={onToggle}
              className="mt-0.5 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label={isOpen ? "Collapse listing details" : "Expand listing details"}
              aria-expanded={isOpen}
            >
              {isOpen ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
            </button>
            <ListingCardImage
              urls={imageUrls}
              alt={inventory.card_name}
              className="h-[76px] w-[54px] shrink-0"
              placeholderLabel="No card image"
            />
            <div className="min-w-0 space-y-1 py-0.5">
              <button
                type="button"
                onClick={onToggle}
                className="text-left text-sm font-semibold leading-snug hover:underline"
              >
                {inventory.card_name}
              </button>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {[inventory.set_name, inventory.card_number ? `#${inventory.card_number}` : null]
                  .filter(Boolean)
                  .join(" · ") || "Set not set"}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {[inventory.condition, inventory.finish, inventory.language]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <PublicationBadge group={group} />
                {group.hasDuplicateListings && (
                  <Badge variant="outline" className="text-[11px] font-normal">
                    {group.listings.length} listing records
                  </Badge>
                )}
              </div>
            </div>
          </div>
        </td>
        <td className="px-4 py-4">
          <p className="text-base font-semibold tabular-nums">{group.available}</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {group.reserved > 0 ? `${group.reserved} reserved · ` : ""}
            {group.totalStock} total
            {group.sold > 0 ? ` · ${group.sold} sold` : ""}
          </p>
        </td>
        <td className="px-4 py-4">
          <p className="text-base font-semibold tabular-nums">
            {group.listings.length === 0 ? "—" : group.publishedQuantity}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {group.activeListings.length > 0
              ? `${group.activeListings.length} active listing${group.activeListings.length === 1 ? "" : "s"}`
              : group.draftListings.length > 0
                ? "Draft / publishing"
                : group.listings.length > 0
                  ? "No active listings"
                  : "Not listed here"}
          </p>
          {group.hasOversellRisk && (
            <p className="mt-1 flex items-center gap-1 text-xs font-medium text-destructive">
              <AlertTriangle className="h-3.5 w-3.5" />
              Active while sold out
            </p>
          )}
        </td>
        <td className="px-4 py-4">
          <SyncStatusBadge status={group.syncStatus} />
          <div className="mt-1.5 space-y-0.5 text-xs leading-relaxed text-muted-foreground">
            {group.lastSyncedAt && (
              <p>Last sync {formatRelativeSync(group.lastSyncedAt)}</p>
            )}
            {group.pendingJobs.length > 0 && (
              <p>{group.pendingJobs.length} pending operation{group.pendingJobs.length === 1 ? "" : "s"}</p>
            )}
            {group.failedJobs.length > 0 && (
              <p className="text-destructive">
                {group.failedJobs.length} failed update{group.failedJobs.length === 1 ? "" : "s"}
              </p>
            )}
          </div>
        </td>
        <td className="px-4 py-4">
          <div className="flex items-center justify-end gap-1.5">
            {primaryAction}
            {hasMenu && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`Actions for ${inventory.card_name}`}
                    />
                  }
                >
                  <MoreHorizontal className="h-4 w-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  {canView && primary && listingUrl(primary) && (
                    <DropdownMenuItem
                      render={
                        <a
                          href={listingUrl(primary) ?? undefined}
                          target="_blank"
                          rel="noreferrer"
                        />
                      }
                    >
                      <ExternalLink className="h-4 w-4" />
                      View Listing
                    </DropdownMenuItem>
                  )}
                  {canEdit && primary && (
                    <DropdownMenuItem onClick={() => onEdit(primary)}>
                      <Pencil className="h-4 w-4" />
                      Edit Listing
                    </DropdownMenuItem>
                  )}
                  {canEdit && primary && (
                    <DropdownMenuItem onClick={() => onEdit(primary)}>
                      <SquarePen className="h-4 w-4" />
                      Update Price
                    </DropdownMenuItem>
                  )}
                  {canSync && (
                    <DropdownMenuItem
                      onClick={() => {
                        const target = group.activeListings[0];
                        if (target) onSync(target);
                      }}
                    >
                      <RefreshCw className="h-4 w-4" />
                      Sync Inventory
                    </DropdownMenuItem>
                  )}
                  {canEnd && endTarget && (
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => onEnd(endTarget)}
                    >
                      <Trash2 className="h-4 w-4" />
                      End Listing
                    </DropdownMenuItem>
                  )}
                  {(actions.includes("view_sync_error") || canRetry) && (
                    <DropdownMenuSeparator />
                  )}
                  {actions.includes("view_sync_error") && (
                    <DropdownMenuItem onClick={onViewError}>
                      <Eye className="h-4 w-4" />
                      View Sync Error
                    </DropdownMenuItem>
                  )}
                  {canRetry && (
                    <DropdownMenuItem
                      onClick={onPublishRetry ?? onRetry}
                    >
                      <RotateCcw className="h-4 w-4" />
                      Retry Failed Action
                    </DropdownMenuItem>
                  )}
                  {group.hasDuplicateListings && (
                    <DropdownMenuItem onClick={onToggle}>
                      <ChevronDown className="h-4 w-4" />
                      {isOpen ? "Hide" : "Show"} all {group.listings.length} listings
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </td>
      </tr>
      {isOpen && (
        <tr className="border-b bg-muted/10 last:border-b-0">
          <td colSpan={5} className="px-5 py-4">
            <ProductDetails
              group={group}
              listingUrl={listingUrl}
              providerName={providerName}
              connectionId={connectionId}
              busy={busy}
              currency={currency}
              canPublish={canPublish}
              onEdit={onEdit}
              onEnd={onEnd}
              onSync={onSync}
              onViewError={onViewError}
            />
          </td>
        </tr>
      )}
    </>
  );
}

function ProductCard({
  group,
  isOpen,
  onToggle,
  actions,
  listingUrl,
  providerName,
  connectionId,
  busy,
  currency,
  onEdit,
  onEnd,
  onSync,
  onViewError,
  onRetry,
}: ProductRowProps) {
  const inventory = group.inventory;
  const primary = group.primaryListing;
  const imageUrls = getCardImageUrls(inventory);
  const canEdit = actions.includes("edit_listing") && primary;
  const canPublish = actions.includes("publish_inventory");
  const canView = actions.includes("view_listing") && primary;
  const canSync = actions.includes("sync_inventory") && group.activeListings.length > 0;
  const canRetry = actions.includes("retry_failed_action");
  const endTarget = group.activeListings[0] ?? primary;
  const multiple = group.listings.length > 1;
  const hasMenu =
    actions.includes("end_listing") ||
    actions.includes("view_sync_error") ||
    canRetry ||
    canSync ||
    canEdit;

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="flex items-start gap-3">
        <ListingCardImage
          urls={imageUrls}
          alt={inventory.card_name}
          className="h-[78px] w-[56px] shrink-0"
          placeholderLabel="No image"
        />
        <div className="min-w-0 flex-1 space-y-1">
          <button
            type="button"
            onClick={onToggle}
            className="flex w-full items-start justify-between gap-2 text-left"
          >
            <span className="text-sm font-semibold leading-snug">
              {inventory.card_name}
            </span>
            {isOpen ? (
              <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            )}
          </button>
          <p className="text-xs text-muted-foreground">
            {[inventory.set_name, inventory.card_number ? `#${inventory.card_number}` : null]
              .filter(Boolean)
              .join(" · ") || "Set not set"}
          </p>
          <div className="flex flex-wrap gap-1.5 pt-1">
            <PublicationBadge group={group} />
            <SyncStatusBadge status={group.syncStatus} />
          </div>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-3 rounded-lg border bg-muted/20 p-3 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">DeckLedger Available</dt>
          <dd className="mt-0.5 font-semibold tabular-nums">{group.available}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Marketplace Quantity</dt>
          <dd className="mt-0.5 font-semibold tabular-nums">
            {group.listings.length === 0 ? "—" : group.publishedQuantity}
          </dd>
        </div>
      </dl>
      {group.hasOversellRisk && (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-destructive">
          <AlertTriangle className="h-3.5 w-3.5" />
          Active while sold out — sync or end this listing.
        </p>
      )}
      {multiple && (
        <p className="mt-2 text-xs text-muted-foreground">
          {group.listings.length} listing records grouped under this inventory item.
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {canPublish && (
          <Button
            size="sm"
            variant="outline"
            render={
              <Link
                href={`/listings/create?connectionId=${encodeURIComponent(connectionId)}&inventoryItemId=${encodeURIComponent(group.inventoryItemId)}`}
              />
            }
          >
            <Plus className="h-3.5 w-3.5" />
            Publish
          </Button>
        )}
        {canSync && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => {
              const target = group.activeListings[0];
              if (target) onSync(target);
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync
          </Button>
        )}
        {canView && primary && listingUrl(primary) && (
          <Button
            size="sm"
            variant="outline"
            render={
              <a href={listingUrl(primary) ?? undefined} target="_blank" rel="noreferrer" />
            }
          >
            <ExternalLink className="h-3.5 w-3.5" />
            View
          </Button>
        )}
        {hasMenu && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={`More actions for ${inventory.card_name}`}
                />
              }
            >
              <MoreHorizontal className="h-4 w-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {canEdit && primary && (
                <>
                  <DropdownMenuItem onClick={() => onEdit(primary)}>
                    <Pencil className="h-4 w-4" />
                    Edit Listing
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onEdit(primary)}>
                    <SquarePen className="h-4 w-4" />
                    Update Price
                  </DropdownMenuItem>
                </>
              )}
              {actions.includes("end_listing") && endTarget && (
                <DropdownMenuItem variant="destructive" onClick={() => onEnd(endTarget)}>
                  <Trash2 className="h-4 w-4" />
                  End Listing
                </DropdownMenuItem>
              )}
              {actions.includes("view_sync_error") && (
                <DropdownMenuItem onClick={onViewError}>
                  <Eye className="h-4 w-4" />
                  View Sync Error
                </DropdownMenuItem>
              )}
              {canRetry && (
                <DropdownMenuItem onClick={onRetry}>
                  <RotateCcw className="h-4 w-4" />
                  Retry Failed Action
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {isOpen && (
        <div className="mt-4 border-t pt-4">
          <ProductDetails
            group={group}
            listingUrl={listingUrl}
            providerName={providerName}
            connectionId={connectionId}
            busy={busy}
            currency={currency}
            canPublish={canPublish}
            onEdit={onEdit}
            onEnd={onEnd}
            onSync={onSync}
            onViewError={onViewError}
          />
        </div>
      )}
    </div>
  );
}

function ProductDetails({
  group,
  listingUrl,
  providerName,
  connectionId,
  busy,
  currency,
  canPublish,
  onEdit,
  onEnd,
  onSync,
  onViewError,
}: {
  group: MarketplaceProductGroup;
  listingUrl: (listing: ManagementListing) => string | null;
  providerName: string;
  connectionId: string;
  busy: string | null;
  currency: string;
  canPublish: boolean;
  onEdit: (listing: ManagementListing) => void;
  onEnd: (listing: ManagementListing) => void;
  onSync: (listing: ManagementListing) => void;
  onViewError: () => void;
}) {
  const inventory = group.inventory;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border bg-background p-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            DeckLedger inventory
          </p>
          <p className="mt-1 text-sm font-medium">
            {group.available} available
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {inventory.condition || "Condition not set"}
            {inventory.finish ? ` · ${inventory.finish}` : ""}
            {inventory.language ? ` · ${inventory.language}` : ""}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {group.reserved} reserved · {group.sold} sold · {group.totalStock} total
          </p>
        </div>
        <div className="rounded-lg border bg-background p-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            Marketplace sync
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <SyncStatusBadge status={group.syncStatus} />
            <PublicationBadge group={group} />
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {group.lastSyncedAt
              ? `Last successful listing sync: ${formatFullDateTime(group.lastSyncedAt)}`
              : "No successful sync recorded yet"}
          </p>
        </div>
        <div className="rounded-lg border bg-background p-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            Operations
          </p>
          <p className="mt-1 text-sm font-medium">
            {group.pendingJobs.length} pending · {group.failedJobs.length} failed
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {providerName} listing records: {group.listings.length}
          </p>
        </div>
      </div>

      {inventory.sku && (
        <p className="text-xs text-muted-foreground">
          SKU: <span className="font-mono text-foreground">{inventory.sku}</span>
        </p>
      )}

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Listings and variants for this inventory item
        </p>
        {group.listings.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed bg-background p-3">
            <p className="text-xs text-muted-foreground">
              This inventory item is not listed on {providerName} yet.
            </p>
            {canPublish && (
              <Button
                size="sm"
                variant="outline"
                render={
                  <Link
                    href={`/listings/create?connectionId=${encodeURIComponent(connectionId)}&inventoryItemId=${encodeURIComponent(group.inventoryItemId)}`}
                  />
                }
              >
                <Plus className="h-3.5 w-3.5" />
                Publish Inventory
              </Button>
            )}
          </div>
        ) : (
          group.listings.map((listing) => {
            const url = listingUrl(listing);
            const status = (listing.status || "unknown").toLowerCase();
            const isActive = status === "active";
            const isDraft = status === "draft" || status === "publishing";
            const isError = status === "error" || status === "failed";
            const hasError =
              isError ||
              (status !== "ended" &&
                typeof listing.last_error === "string" &&
                listing.last_error.trim().length > 0);
            return (
              <div
                key={listing.id}
                className="rounded-lg border bg-background p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-sm font-medium leading-snug">
                      {listing.title}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatMoney(listing.listing_price, listing.currency || currency)} ·{" "}
                      Marketplace qty {Number(listing.quantity ?? 0)} ·{" "}
                      Status:{" "}
                      <span className="font-medium capitalize text-foreground">
                        {status.replace(/_/g, " ")}
                      </span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {listing.last_synced_at
                        ? `Last sync ${formatFullDateTime(listing.last_synced_at)}`
                        : "Not synced yet"}
                      {listing.sku ? ` · SKU ${listing.sku}` : ""}
                    </p>
                    {listing.last_error && (
                      <p className="text-xs text-destructive">
                        {listing.last_error}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {url && (
                      <Button
                        size="sm"
                        variant="outline"
                        render={<a href={url} target="_blank" rel="noreferrer" />}
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        View
                      </Button>
                    )}
                    {(isActive || isDraft || isError) && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => onEdit(listing)}
                        disabled={busy !== null}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                      </Button>
                    )}
                    {isActive && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => onSync(listing)}
                          disabled={busy !== null}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Sync Inventory
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="text-destructive hover:text-destructive"
                          onClick={() => onEnd(listing)}
                          disabled={busy !== null}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          End Listing
                        </Button>
                      </>
                    )}
                    {hasError && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={onViewError}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        View Sync Error
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function ActivityJobsList({
  jobs,
  onRetry,
  busy,
}: {
  jobs: ManagementSyncJob[];
  onRetry: () => void;
  busy: boolean;
}) {
  const failed = jobs.filter((job) => job.status === "failed");
  const pending = jobs.filter(
    (job) => job.status === "pending" || job.status === "processing"
  );
  const completed = jobs
    .filter((job) => job.status === "completed")
    .slice(0, 15);

  return (
    <div className="rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Inventory Sync Queue</h3>
          <p className="text-xs text-muted-foreground">
            Pending and failed quantity updates. Retries are safe and idempotent.
          </p>
        </div>
        {failed.length > 0 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onRetry}
            disabled={busy}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Retry Failed Actions
          </Button>
        )}
      </div>
      {jobs.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">
          No queued inventory operations for this connection.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          {failed.length > 0 && (
            <JobList
              title="Failed updates"
              jobs={failed}
              emptyText=""
              tone="failed"
            />
          )}
          {pending.length > 0 && (
            <JobList
              title="Pending operations"
              jobs={pending}
              emptyText=""
              tone="pending"
            />
          )}
          {completed.length > 0 && (
            <JobList
              title="Recently completed"
              jobs={completed}
              emptyText=""
              tone="completed"
            />
          )}
        </div>
      )}
    </div>
  );
}

function JobList({
  title,
  jobs,
  emptyText,
  tone,
}: {
  title: string;
  jobs: ManagementSyncJob[];
  emptyText: string;
  tone: "failed" | "pending" | "completed";
}) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </p>
      {jobs.length === 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="mt-2 divide-y rounded-lg border">
          {jobs.map((job) => (
            <li key={job.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5 text-sm">
              <div className="min-w-0 space-y-0.5">
                <p className="font-medium">
                  {job.action === "end_listing" ? "End listing" : "Set quantity"}
                  {job.target_quantity !== null && job.target_quantity !== undefined
                    ? ` → ${job.target_quantity}`
                    : ""}
                </p>
                <p className="text-xs text-muted-foreground">
                  {job.updated_at
                    ? formatFullDateTime(job.updated_at)
                    : formatFullDateTime(job.created_at)}
                  {job.attempts ? ` · ${job.attempts} attempt${job.attempts === 1 ? "" : "s"}` : ""}
                </p>
                {job.last_error && (
                  <p className="text-xs text-destructive">{job.last_error}</p>
                )}
              </div>
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize",
                  tone === "failed"
                    ? "border-destructive/30 bg-destructive/10 text-destructive"
                    : tone === "pending"
                      ? "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                      : "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                )}
              >
                {tone === "pending" && <Loader2 className="h-3 w-3 animate-spin" />}
                {job.status}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ActivityConflictsList({
  conflicts,
  orphanListings,
  inventoryItems,
}: {
  conflicts: ManagementConflict[];
  orphanListings: ManagementListing[];
  inventoryItems: ManagementInventoryItem[];
}) {
  const invById = new Map(inventoryItems.map((item) => [item.id, item] as const));
  if (conflicts.length === 0 && orphanListings.length === 0) return null;
  return (
    <div className="rounded-xl border bg-card p-5">
      <h3 className="text-sm font-semibold">Conflicts and Unlinked Listings</h3>
      <p className="text-xs text-muted-foreground">
        Open inventory conflicts or marketplace listings that do not reference a
        DeckLedger inventory item. Records are never merged by card name or SKU.
      </p>
      <ul className="mt-3 divide-y">
        {conflicts.map((conflict) => {
          const inv = conflict.inventory_item_id
            ? invById.get(conflict.inventory_item_id)
            : null;
          return (
            <li key={conflict.id} className="py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">
                  {inv?.card_name || "Inventory conflict"}{" "}
                  <span className="font-normal text-muted-foreground">
                    ({conflict.conflict_type.replace(/_/g, " ")})
                  </span>
                </p>
                {conflict.severity && (
                  <Badge variant={conflict.severity === "high" ? "destructive" : "outline"}>
                    {conflict.severity}
                  </Badge>
                )}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {formatFullDateTime(conflict.created_at)}
              </p>
            </li>
          );
        })}
        {orphanListings.map((listing) => (
          <li key={listing.id} className="py-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium">{listing.title}</p>
              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                Not linked
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Listing status: {(listing.status || "unknown").replace(/_/g, " ")}
              {listing.external_listing_id
                ? ` · Marketplace ID ${listing.external_listing_id}`
                : ""}
              {listing.last_error ? ` · ${listing.last_error}` : ""}
            </p>
            <Link
              href={`/listings?listingId=${encodeURIComponent(listing.id)}`}
              className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Review in Listings
              <ExternalLink className="h-3 w-3" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
