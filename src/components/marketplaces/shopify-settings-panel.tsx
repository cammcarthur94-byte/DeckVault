"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  MapPin,
  Package,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShoppingBag,
  Store,
  Upload,
} from "lucide-react";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import type {
  ShopifyLocation,
  ShopifyPublication,
} from "@/lib/marketplaces/shopify-api";
import {
  LISTING_TEMPLATES,
  renderMarketplaceListingTemplate,
  type CustomListingTemplateOverrides,
  type ListingTemplateId,
} from "@/lib/marketplaces/listing-templates";
import { ConnectionHeader } from "@/components/marketplaces/connection-header";
import { RemoveConnectionDialog } from "@/components/marketplaces/remove-connection-dialog";
import {
  formatFullDateTime,
  formatRelativeSync,
} from "@/components/marketplaces/connection-status-badge";
import {
  SortableHeader,
  TableColumnsMenu,
  TablePagination,
  useSortableRows,
  useTablePrefs,
  type TableColumnDef,
} from "@/components/shared/data-table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Card,
  CardContent,
  CardDescription,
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
import { Alert, AlertDescription } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import { formatCurrencyValue } from "@/lib/pricing/currency";

interface ShopifyListingRow {
  id: string;
  inventory_item_id: string | null;
  external_listing_id: string | null;
  sku: string;
  title: string;
  listing_price: number | null;
  currency: string;
  quantity: number;
  status: string;
  last_synced_at: string | null;
  last_error: string | null;
  metadata?: Record<string, unknown> | null;
}

interface ShopifySyncJobRow {
  id: string;
  job_type: string;
  status: string;
  summary?: Record<string, unknown> | null;
  error_message?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  created_at: string;
}

interface PublishableInventoryRow {
  id: string;
  sku: string;
  card_name: string;
  set_name: string | null;
  card_number: string | null;
  condition: string;
  quantity: number;
  reserved_quantity: number;
  listing_price: number | null;
  estimated_market_value: number | null;
  currency: string;
}

const SHOPIFY_LINKED_COLUMNS: TableColumnDef[] = [
  { id: "product", label: "Product", locked: true },
  { id: "sku", label: "SKU" },
  { id: "price", label: "Price" },
  { id: "qty", label: "Qty" },
  { id: "status", label: "Status" },
  { id: "synced", label: "Last Synced" },
];

type ShopifyTab =
  | "overview"
  | "products"
  | "locations"
  | "sync"
  | "settings";

interface ShopifySettingsPanelProps {
  connection: MarketplaceConnectionRecord;
  shopifyOAuthReady: boolean;
  webhookUrl: string;
  privacyPolicyUrl: string;
  termsOfServiceUrl: string;
  onBack: () => void;
  onConnectionChanged: () => Promise<void>;
}

export function ShopifySettingsPanel({
  connection,
  shopifyOAuthReady,
  webhookUrl,
  privacyPolicyUrl,
  termsOfServiceUrl,
  onBack,
  onConnectionChanged,
}: ShopifySettingsPanelProps) {
  const [tab, setTab] = useState<ShopifyTab>("overview");
  const [liveConn, setLiveConn] =
    useState<MarketplaceConnectionRecord>(connection);
  const [listings, setListings] = useState<ShopifyListingRow[]>([]);
  const [jobs, setJobs] = useState<ShopifySyncJobRow[]>([]);
  const [inventoryPool, setInventoryPool] = useState<PublishableInventoryRow[]>(
    []
  );
  const [selectedInvIds, setSelectedInvIds] = useState<Set<string>>(new Set());
  const [publishStatus, setPublishStatus] = useState<"ACTIVE" | "DRAFT">(
    "ACTIVE"
  );
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limitExceededError, setLimitExceededError] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const [productView, setProductView] = useState<"linked" | "publish">(
    "linked"
  );
  const [linkedSearch, setLinkedSearch] = useState("");
  const [linkedStatusFilter, setLinkedStatusFilter] = useState<
    "all" | "active" | "draft" | "error"
  >("all");
  const [publishSearch, setPublishSearch] = useState("");
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const linkedInventoryIds = useMemo(() => {
    const ids = new Set<string>();
    for (const l of listings) {
      if (l.inventory_item_id) ids.add(l.inventory_item_id);
    }
    return ids;
  }, [listings]);

  const linkedSkus = useMemo(() => {
    const skus = new Set<string>();
    for (const l of listings) {
      if (l.sku) skus.add(l.sku);
    }
    return skus;
  }, [listings]);

  const filteredListings = useMemo(() => {
    const q = linkedSearch.trim().toLowerCase();
    return listings.filter((l) => {
      if (linkedStatusFilter !== "all" && l.status !== linkedStatusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        l.title.toLowerCase().includes(q) || l.sku.toLowerCase().includes(q)
      );
    });
  }, [listings, linkedSearch, linkedStatusFilter]);

  const linkedPrefs = useTablePrefs("marketplace-shopify-linked", SHOPIFY_LINKED_COLUMNS, {
    defaultPageSize: 10,
  });
  const linkedSort = useSortableRows(
    filteredListings,
    {
      product: (l) => l.title,
      sku: (l) => l.sku,
      price: (l) => (l.listing_price === null ? null : Number(l.listing_price)),
      qty: (l) => l.quantity,
      status: (l) => l.status,
      synced: (l) => l.last_synced_at,
    },
    { key: "product", direction: "asc" }
  );
  const [linkedPage, setLinkedPage] = useState(1);
  const linkedPageCount = Math.max(
    1,
    Math.ceil(linkedSort.sortedRows.length / linkedPrefs.pageSize)
  );
  const safeLinkedPage = Math.min(linkedPage, linkedPageCount);
  const pagedListings = linkedSort.sortedRows.slice(
    (safeLinkedPage - 1) * linkedPrefs.pageSize,
    safeLinkedPage * linkedPrefs.pageSize
  );

  const filteredInventoryPool = useMemo(() => {
    const q = publishSearch.trim().toLowerCase();
    if (!q) return inventoryPool;
    return inventoryPool.filter(
      (i) =>
        i.card_name.toLowerCase().includes(q) ||
        i.sku.toLowerCase().includes(q) ||
        (i.set_name?.toLowerCase().includes(q) ?? false)
    );
  }, [inventoryPool, publishSearch]);

  const poolSort = useSortableRows(filteredInventoryPool, {
    card: (i) => i.card_name,
    sku: (i) => i.sku,
    avail: (i) => Math.max(0, i.quantity - i.reserved_quantity),
    price: (i) => i.listing_price ?? i.estimated_market_value,
  });

  const settings = (liveConn.settings as Record<string, unknown> | null) ?? {};
  const shopDomain =
    liveConn.shop_domain ||
    (typeof settings.shopDomain === "string" ? settings.shopDomain : "");
  const shopName =
    liveConn.account_identifier ||
    (typeof settings.shopName === "string" ? settings.shopName : shopDomain) ||
    "Shopify Store";
  const locations = Array.isArray(settings.shopifyLocations)
    ? (settings.shopifyLocations as ShopifyLocation[])
    : [];
  const publications = Array.isArray(settings.shopifyPublications)
    ? (settings.shopifyPublications as ShopifyPublication[])
    : [];
  const selectedPublicationIds = Array.isArray(settings.selectedPublicationIds)
    ? (settings.selectedPublicationIds as string[])
    : publications.map((p) => p.id);
  const publicationsScopeMissing = Boolean(settings.publicationsScopeMissing);
  const defaultLocationId =
    typeof settings.defaultLocationId === "string"
      ? settings.defaultLocationId
      : "";
  const defaultProductStatus =
    settings.defaultProductStatus === "DRAFT" ? "DRAFT" : "ACTIVE";
  const autoSyncInventory = settings.autoSyncInventory !== false;
  const webhookStatus =
    liveConn.webhook_status && typeof liveConn.webhook_status === "object"
      ? (liveConn.webhook_status as Record<string, unknown>)
      : null;
  const webhookCheckedAt = liveConn.webhook_verified_at ?? null;
  const webhookMissing = Array.isArray(webhookStatus?.missingTopics)
    ? (webhookStatus.missingTopics as string[])
    : [];
  const webhookMismatched = Array.isArray(webhookStatus?.mismatchedTopics)
    ? (webhookStatus.mismatchedTopics as unknown[])
    : [];
  const webhooksHealthy =
    Boolean(webhookCheckedAt) &&
    webhookStatus !== null &&
    webhookStatus.healthy === true &&
    webhookMissing.length === 0 &&
    webhookMismatched.length === 0 &&
    !webhookStatus.error;
  const scopeVerification =
    settings.scopeVerification &&
    typeof settings.scopeVerification === "object"
      ? (settings.scopeVerification as Record<string, unknown>)
      : null;
  const scopeMissing = Array.isArray(scopeVerification?.missingScopes)
    ? (scopeVerification.missingScopes as string[])
    : [];
  const scopesHealthy =
    scopeVerification !== null &&
    scopeVerification.verified === true &&
    scopeMissing.length === 0;
  const lastSuccessfulSync =
    liveConn.last_successful_sync_at || liveConn.last_synced_at || null;
  const savedTemplate =
    (settings.listingTemplate as CustomListingTemplateOverrides | undefined) ??
    {};

  const [templateId, setTemplateId] = useState<ListingTemplateId>(
    savedTemplate.templateId ?? "shopify_tcg_standard"
  );
  const [customTitlePattern, setCustomTitlePattern] = useState(
    savedTemplate.customTitlePattern ?? ""
  );
  const [shippingNote, setShippingNote] = useState(
    savedTemplate.shippingNote ?? ""
  );
  const [useStructuredTags, setUseStructuredTags] = useState(
    Boolean(savedTemplate.useStructuredTags)
  );

  const samplePreview = renderMarketplaceListingTemplate(
    {
      sku: "DL-POK-8308DF",
      card_name: "Pikachu",
      game_slug: "pokemon",
      set_name: "Sword & Shield",
      card_number: "65/202",
      rarity: "Common",
      finish: "normal",
      language: "en",
      condition: "near_mint",
    },
    "shopify",
    {
      templateId,
      customTitlePattern: customTitlePattern.trim() || null,
      shippingNote: shippingNote.trim() || null,
      useStructuredTags,
    }
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [syncRes, invRes] = await Promise.all([
        fetch(`/api/marketplaces/shopify/sync?connectionId=${connection.id}`),
        fetch("/api/inventory?page=1&pageSize=50&sort=newest"),
      ]);
      if (syncRes.ok) {
        const j = await syncRes.json();
        if (j.connection) setLiveConn(j.connection);
        setListings(j.listings ?? []);
        setJobs(j.jobs ?? []);
      }
      if (invRes.ok) {
        const ij = await invRes.json();
        setInventoryPool(ij.items ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [connection.id]);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) void loadData();
    });
    return () => {
      cancelled = true;
    };
  }, [loadData]);

  async function runSyncAction(
    action:
      | "health"
      | "locations"
      | "inventory"
      | "orders"
      | "publish_catalogs"
      | "full"
  ) {
    setBusyAction(action);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/marketplaces/shopify/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connectionId: liveConn.id, action }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(
          json.error ||
            `Shopify ${action.replace(/_/g, " ")} sync failed.`
        );
      } else if (action === "publish_catalogs") {
        const count = json.summary?.catalogs?.publishedCount ?? 0;
        setNotice(
          `Published ${count} linked product${count === 1 ? "" : "s"} to your selected Shopify sales channels & catalogs.`
        );
      } else {
        setNotice(
          `Shopify ${action.replace(/_/g, " ")} sync completed successfully.`
        );
      }
      await loadData();
      await onConnectionChanged();
    } catch {
      setError("Network error contacting Shopify sync endpoint.");
    } finally {
      setBusyAction(null);
    }
  }

  async function runWebhookAction(action: "verify" | "register_missing") {
    setBusyAction(action);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/marketplaces/shopify/webhooks/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connectionId: liveConn.id, action }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(
          json.error ||
            "Shopify verification found missing scopes or webhook subscriptions."
        );
      } else {
        const created = json.verification?.registeredTopics?.length ?? 0;
        const updated = json.verification?.updatedTopics?.length ?? 0;
        setNotice(
          action === "register_missing" && (created > 0 || updated > 0)
            ? `Shopify verification passed. Registered ${created} missing webhook${created === 1 ? "" : "s"} and updated ${updated} callback${updated === 1 ? "" : "s"}.`
            : "Shopify OAuth scopes and required webhook registrations verified."
        );
      }
      await loadData();
      await onConnectionChanged();
    } catch {
      setError("Network error contacting Shopify verification endpoint.");
    } finally {
      setBusyAction(null);
    }
  }

  async function saveShopifySettings(patch: {
    defaultLocationId?: string | null;
    defaultProductStatus?: "ACTIVE" | "DRAFT";
    autoSyncInventory?: boolean;
    selectedPublicationIds?: string[];
    listingTemplate?: CustomListingTemplateOverrides;
  }) {
    setBusyAction("settings");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/marketplaces/shopify/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: liveConn.id,
          action: "update_settings",
          settings: patch,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not update Shopify settings.");
        return;
      }
      setNotice("Shopify settings saved.");
      await loadData();
      await onConnectionChanged();
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePublishSelected() {
    if (selectedInvIds.size === 0) return;
    setBusyAction("publish");
    setError(null);
    setLimitExceededError(false);
    setNotice(null);
    try {
      const res = await fetch("/api/marketplaces/shopify/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: liveConn.id,
          inventoryItemIds: Array.from(selectedInvIds),
          status: publishStatus,
          locationId: defaultLocationId || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (res.status === 429 || json.limitExceeded) {
          setLimitExceededError(true);
        }
        setError(json.error || "Failed to publish inventory to Shopify.");
        return;
      }
      const failedMsgs = (json.results ?? [])
        .filter((r: { ok: boolean }) => !r.ok)
        .map((r: { error?: string }) => r.error)
        .filter(Boolean);
      const firstWarning = (json.results ?? [])
        .map((r: { publishWarning?: string | null }) => r.publishWarning)
        .find((w: string | null | undefined): w is string => Boolean(w));
      if (json.failed > 0) {
        setError(
          `Published ${json.succeeded}, failed ${json.failed}: ${failedMsgs.join("; ")}`
        );
      } else if (firstWarning) {
        setError(
          `Synced ${json.succeeded} product(s) to Shopify, but catalog publishing reported: ${firstWarning}`
        );
      } else {
        setNotice(
          `Successfully published ${json.succeeded} product(s) to Shopify and added them to your active sales channels & catalogs.`
        );
      }
      setSelectedInvIds(new Set());
      await loadData();
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDisconnect() {
    setBusyAction("disconnect");
    setError(null);
    try {
      const res = await fetch(`/api/marketplaces/${liveConn.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disconnect" }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j.error || "Failed to disconnect Shopify store.");
        return;
      }
      setConfirmDisconnectOpen(false);
      await onConnectionChanged();
      onBack();
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRemoveConnection() {
    setBusyAction("remove");
    setError(null);
    try {
      const res = await fetch(`/api/marketplaces/${liveConn.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j.error || "Failed to remove Shopify connection.");
        return;
      }
      setConfirmRemoveOpen(false);
      await onConnectionChanged();
      onBack();
    } finally {
      setBusyAction(null);
    }
  }

  const tabs: Array<{ id: ShopifyTab; label: string; icon: typeof Store }> = [
    { id: "overview", label: "Overview", icon: Store },
    { id: "products", label: `Products (${listings.length})`, icon: Package },
    {
      id: "locations",
      label: `Inventory Locations (${locations.length})`,
      icon: MapPin,
    },
    { id: "sync", label: "Sync & Health", icon: RefreshCw },
    { id: "settings", label: "Preferences", icon: Settings2 },
  ];
  const reconnectHref =
    shopifyOAuthReady && shopDomain
      ? `/api/marketplaces/shopify/oauth/start?shop=${encodeURIComponent(shopDomain)}&connectionId=${liveConn.id}`
      : null;

  return (
    <div className="space-y-5">
      {/* Header bar */}
      <ConnectionHeader
        connection={liveConn}
        title={shopName}
        subtitle={`Shopify · ${shopDomain || "Store"}`}
        badges={
          liveConn.currency
            ? [{ label: liveConn.currency, variant: "outline" }]
            : undefined
        }
        exportCsvHref="/api/listings/export?provider=shopify"
        externalHref={
          shopDomain
            ? {
                href: `https://${shopDomain}/admin`,
                label: "Open Shopify Admin",
              }
            : undefined
        }
        reconnectHref={
          shopifyOAuthReady && shopDomain
            ? `/api/marketplaces/shopify/oauth/start?shop=${encodeURIComponent(shopDomain)}&connectionId=${liveConn.id}`
            : undefined
        }
        onBack={onBack}
        onRefresh={() => runSyncAction("health")}
        refreshing={busyAction === "health"}
        busy={busyAction !== null}
        onDisconnect={() => setConfirmDisconnectOpen(true)}
        onRemove={() => setConfirmRemoveOpen(true)}
      />

      {/* Connection health: keep the two key actions in one place. */}
      <Card className="shadow-xs">
        <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-medium text-foreground">OAuth scopes</span>
              <Badge
                variant="outline"
                className={cn(
                  "text-[10px]",
                  scopesHealthy
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                )}
              >
                {scopesHealthy
                  ? "All granted"
                  : scopeMissing.length > 0
                    ? `${scopeMissing.length} missing`
                    : "Needs check"}
              </Badge>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-medium text-foreground">Webhooks</span>
              <Badge
                variant="outline"
                className={cn(
                  "text-[10px]",
                  webhooksHealthy
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                )}
              >
                {webhooksHealthy ? "Verified" : "Needs check"}
              </Badge>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {reconnectHref && (
              <Button
                type="button"
                size="sm"
                variant={scopesHealthy ? "outline" : "default"}
                nativeButton={false}
                render={<a href={reconnectHref} />}
              >
                <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                Reconnect OAuth
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant={webhooksHealthy ? "outline" : "default"}
              disabled={busyAction !== null}
              onClick={() => runWebhookAction("verify")}
            >
              {busyAction === "verify" ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
              )}
              Verify with Shopify
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setTab("sync")}
            >
              Details
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Alerts */}
      {(liveConn.auth_error || error) && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
            <AlertDescription className="text-xs">
              {error || liveConn.auth_error}
            </AlertDescription>
            {limitExceededError && (
              <Button
                size="xs"
                variant="outline"
                nativeButton={false}
                className="shrink-0 border-destructive/40 bg-background text-destructive hover:bg-destructive/10"
                render={<a href="/listings" />}
              >
                <Settings2 className="mr-1 h-3 w-3" />
                Modify Listing Limits
              </Button>
            )}
          </div>
        </Alert>
      )}
      {notice && (
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription className="text-xs">{notice}</AlertDescription>
        </Alert>
      )}

      {/* Tab strip */}
      <div className="flex gap-1 overflow-x-auto rounded-lg border bg-muted/30 p-1">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === id
                ? "bg-card text-foreground shadow-2xs ring-1 ring-border"
                : "text-muted-foreground hover:bg-card/60 hover:text-foreground"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="py-12 text-center">
          <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <>
          {/* TAB 1: OVERVIEW */}
          {tab === "overview" && (
            <div className="grid gap-4 md:grid-cols-2">
              <Card className="shadow-xs">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Store Diagnostics</CardTitle>
                  <CardDescription className="text-xs">
                    Verified Shopify Admin GraphQL (2026-10) connection and
                    encrypted token health.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 text-xs">
                  <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/20 p-3">
                    <div>
                      <p className="text-[11px] text-muted-foreground">
                        Shop Name
                      </p>
                      <p className="mt-0.5 font-semibold">{shopName}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground">
                        Shop Domain
                      </p>
                      <p className="mt-0.5 truncate font-mono text-[11px]">
                        {shopDomain || "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground">
                        Store Currency
                      </p>
                      <p className="mt-0.5 font-semibold">
                        {liveConn.currency || "USD"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground">
                        Linked Products / Locations
                      </p>
                      <p className="mt-0.5 font-semibold">
                        {listings.length} product(s) · {locations.length}{" "}
                        location(s)
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={busyAction !== null}
                      onClick={() => runSyncAction("full")}
                    >
                      {busyAction === "full" ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Run Full Sync
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setTab("products")}
                    >
                      <Upload className="mr-1.5 h-3.5 w-3.5" />
                      Publish Inventory
                    </Button>
                    {shopDomain && (
                      <Button
                        size="sm"
                        variant="outline"
                        nativeButton={false}
                        render={
                          <a
                            href={`https://${shopDomain}/admin`}
                            target="_blank"
                            rel="noreferrer"
                          />
                        }
                      >
                        Shopify Admin
                        <ExternalLink className="ml-1.5 h-3 w-3" />
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>

              <Card className="shadow-xs">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">
                    Centralized Inventory &amp; Order Flow
                  </CardTitle>
                  <CardDescription className="text-xs">
                    DeckLedger acts as your single source of truth to prevent
                    overselling across eBay and Shopify.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs text-muted-foreground">
                  <div className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
                      1
                    </span>
                    <p className="pt-0.5 leading-relaxed">
                      Select your default Shopify fulfillment location under{" "}
                      <button
                        type="button"
                        onClick={() => setTab("locations")}
                        className="font-medium text-foreground underline underline-offset-2"
                      >
                        Inventory Locations
                      </button>
                      .
                    </p>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
                      2
                    </span>
                    <p className="pt-0.5 leading-relaxed">
                      Publish DeckLedger cards under{" "}
                      <button
                        type="button"
                        onClick={() => setTab("products")}
                        className="font-medium text-foreground underline underline-offset-2"
                      >
                        Products
                      </button>{" "}
                      — existing SKUs update in place without creating duplicates.
                    </p>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
                      3
                    </span>
                    <p className="pt-0.5 leading-relaxed">
                      Incoming Shopify orders deduplicate automatically, deduct
                      stock once, and restore stock on cancellations.
                    </p>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {/* TAB 2: PRODUCTS */}
          {tab === "products" && (
            <div className="space-y-4">
              {/* Product Sub-view Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setProductView("linked")}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                      productView === "linked"
                        ? "bg-background text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    Linked Products ({listings.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setProductView("publish")}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                      productView === "publish"
                        ? "bg-background text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    Publish from Inventory ({inventoryPool.length})
                  </button>
                </div>

                {productView === "linked" ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setProductView("publish")}
                  >
                    <Plus className="mr-1.5 h-3.5 w-3.5" />
                    Publish Inventory
                  </Button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={publishStatus}
                      onValueChange={(v) =>
                        setPublishStatus(v === "DRAFT" ? "DRAFT" : "ACTIVE")
                      }
                    >
                      <SelectTrigger className="h-8 w-40 text-xs">
                        <SelectValue>
                          {publishStatus === "DRAFT"
                            ? "Publish as Draft"
                            : "Publish as Active"}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ACTIVE">
                          Publish as Active
                        </SelectItem>
                        <SelectItem value="DRAFT">Publish as Draft</SelectItem>
                      </SelectContent>
                    </Select>
                    <Button
                      size="sm"
                      disabled={
                        selectedInvIds.size === 0 || busyAction !== null
                      }
                      onClick={handlePublishSelected}
                    >
                      {busyAction === "publish" ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Upload className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Publish Selected ({selectedInvIds.size})
                    </Button>
                  </div>
                )}
              </div>

              {productView === "linked" ? (
                <Card className="shadow-xs">
                  <CardHeader className="border-b pb-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <CardTitle className="text-sm">
                          Linked Shopify Products
                        </CardTitle>
                        <CardDescription className="text-xs">
                          Cards synced between DeckLedger inventory and your
                          Shopify store.
                        </CardDescription>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative w-full sm:w-56">
                          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                          <Input
                            value={linkedSearch}
                            onChange={(e) => setLinkedSearch(e.target.value)}
                            placeholder="Search title or SKU..."
                            className="h-8 pl-8 text-xs"
                          />
                        </div>
                        <div className="inline-flex rounded-md border bg-muted/40 p-0.5 text-[11px]">
                          {(["all", "active", "draft", "error"] as const).map(
                            (st) => (
                              <button
                                key={st}
                                type="button"
                                onClick={() => setLinkedStatusFilter(st)}
                                className={cn(
                                  "rounded px-2 py-1 font-medium capitalize transition-colors",
                                  linkedStatusFilter === st
                                    ? "bg-background text-foreground shadow-2xs"
                                    : "text-muted-foreground hover:text-foreground"
                                )}
                              >
                                {st}
                              </button>
                                                      ))}
                        </div>
                        <TableColumnsMenu
                          columns={SHOPIFY_LINKED_COLUMNS}
                          prefs={linkedPrefs}
                        />
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="p-0">
                    {listings.length === 0 ? (
                      <div className="px-4 py-10 text-center">
                        <p className="text-sm font-medium">
                          No linked Shopify products yet
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Publish cards from your DeckLedger inventory to start
                          syncing stock and prices.
                        </p>
                        <Button
                          type="button"
                          size="sm"
                          className="mt-4"
                          onClick={() => setProductView("publish")}
                        >
                          <Upload className="mr-1.5 h-3.5 w-3.5" />
                          Publish Inventory
                        </Button>
                      </div>
                    ) : filteredListings.length === 0 ? (
                      <p className="py-8 text-center text-xs text-muted-foreground">
                        No linked products match your search or filter.
                      </p>
                    ) : (
                      <div className="max-h-[520px] overflow-auto">
                        <table className="w-full min-w-[720px] text-xs">
                          <thead className="sticky top-0 z-10 border-b bg-muted/95 text-[11px] text-muted-foreground backdrop-blur-xs">
                            <tr>
                              <SortableHeader
                                label="Product"
                                columnKey="product"
                                sortKey={linkedSort.sortKey}
                                sortDirection={linkedSort.sortDirection}
                                onSort={linkedSort.toggleSort}
                                className="px-4"
                              />
                              {linkedPrefs.isVisible("sku") && (
                                <SortableHeader
                                  label="SKU"
                                  columnKey="sku"
                                  sortKey={linkedSort.sortKey}
                                  sortDirection={linkedSort.sortDirection}
                                  onSort={linkedSort.toggleSort}
                                />
                              )}
                              {linkedPrefs.isVisible("price") && (
                                <SortableHeader
                                  label="Price"
                                  columnKey="price"
                                  align="right"
                                  sortKey={linkedSort.sortKey}
                                  sortDirection={linkedSort.sortDirection}
                                  onSort={linkedSort.toggleSort}
                                />
                              )}
                              {linkedPrefs.isVisible("qty") && (
                                <SortableHeader
                                  label="Qty"
                                  columnKey="qty"
                                  align="right"
                                  sortKey={linkedSort.sortKey}
                                  sortDirection={linkedSort.sortDirection}
                                  onSort={linkedSort.toggleSort}
                                />
                              )}
                              {linkedPrefs.isVisible("status") && (
                                <SortableHeader
                                  label="Status"
                                  columnKey="status"
                                  sortKey={linkedSort.sortKey}
                                  sortDirection={linkedSort.sortDirection}
                                  onSort={linkedSort.toggleSort}
                                />
                              )}
                              {linkedPrefs.isVisible("synced") && (
                                <SortableHeader
                                  label="Last Synced"
                                  columnKey="synced"
                                  align="right"
                                  sortKey={linkedSort.sortKey}
                                  sortDirection={linkedSort.sortDirection}
                                  onSort={linkedSort.toggleSort}
                                  className="px-4"
                                />
                              )}
                            </tr>
                          </thead>
                          <tbody
                            className={cn(
                              "divide-y",
                              linkedPrefs.density === "compact" && "[&_td]:py-1.5"
                            )}
                          >
                            {pagedListings.map((l) => (
                              <tr
                                key={l.id}
                                className="transition-colors hover:bg-muted/25"
                              >
                                <td className="max-w-[340px] px-4 py-2.5">
                                  <p className="break-words font-medium text-foreground">
                                    {l.title}
                                  </p>
                                  {l.last_error && (
                                    <p className="mt-0.5 break-words text-[11px] text-destructive">
                                      {l.last_error}
                                    </p>
                                  )}
                                </td>
                                {linkedPrefs.isVisible("sku") && (
                                  <td className="break-all px-3 py-2.5 font-mono text-[11px] text-muted-foreground">
                                    {l.sku}
                                  </td>
                                )}
                                {linkedPrefs.isVisible("price") && (
                                  <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums">
                                    {l.listing_price !== null
                                      ? formatCurrencyValue(
                                          Number(l.listing_price),
                                          l.currency || liveConn.currency || "USD"
                                        )
                                      : "—"}
                                  </td>
                                )}
                                {linkedPrefs.isVisible("qty") && (
                                  <td className="px-3 py-2.5 text-right tabular-nums">
                                    {l.quantity}
                                  </td>
                                )}
                                {linkedPrefs.isVisible("status") && (
                                <td className="px-3 py-2.5">
                                  <span
                                    className={cn(
                                      "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize leading-none",
                                      l.status === "active"
                                        ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                        : l.status === "error"
                                          ? "border-destructive/30 bg-destructive/10 text-destructive"
                                          : "border-border bg-muted/60 text-muted-foreground"
                                    )}
                                  >
                                    <span
                                      className={cn(
                                        "h-1.5 w-1.5 rounded-full",
                                        l.status === "active"
                                          ? "bg-emerald-500"
                                          : l.status === "error"
                                            ? "bg-destructive"
                                            : "bg-muted-foreground/50"
                                      )}
                                    />
                                    {l.status}
                                  </span>
                                </td>
                                )}
                                {linkedPrefs.isVisible("synced") && (
                                  <td
                                    className="whitespace-nowrap px-4 py-2.5 text-right text-[11px] text-muted-foreground"
                                    title={formatFullDateTime(l.last_synced_at)}
                                  >
                                    {formatRelativeSync(l.last_synced_at)}
                                  </td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {filteredListings.length > 0 && (
                      <TablePagination
                        page={safeLinkedPage}
                        pageCount={linkedPageCount}
                        pageSize={linkedPrefs.pageSize}
                        total={filteredListings.length}
                        onPageChange={setLinkedPage}
                        onPageSizeChange={linkedPrefs.setPageSize}
                      />
                    )}
                  </CardContent>
                </Card>
              ) : (
                <Card className="shadow-xs">
                  <CardHeader className="border-b pb-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <CardTitle className="text-sm">
                          Publish DeckLedger Inventory to Shopify
                        </CardTitle>
                        <CardDescription className="text-xs">
                          Select cards to create or update linked Shopify
                          products without duplicates.
                        </CardDescription>
                      </div>
                      <div className="relative w-full sm:w-60">
                        <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                        <Input
                          value={publishSearch}
                          onChange={(e) => setPublishSearch(e.target.value)}
                          placeholder="Search card, set, or SKU..."
                          className="h-8 pl-8 text-xs"
                        />
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="p-0">
                    {inventoryPool.length === 0 ? (
                      <p className="py-8 text-center text-xs text-muted-foreground">
                        No inventory items available yet. Scan or add cards in
                        Inventory first.
                      </p>
                    ) : filteredInventoryPool.length === 0 ? (
                      <p className="py-8 text-center text-xs text-muted-foreground">
                        No inventory items match &ldquo;{publishSearch}&rdquo;.
                      </p>
                    ) : (
                      <div className="max-h-[420px] overflow-auto">
                        <table className="w-full min-w-[640px] text-xs">
                          <thead className="sticky top-0 z-10 border-b bg-muted/95 text-[11px] text-muted-foreground backdrop-blur-xs">
                            <tr>
                              <th className="w-10 px-4 py-2.5 text-left">
                                <input
                                  type="checkbox"
                                  aria-label="Select all visible inventory items"
                                  className="h-3.5 w-3.5 rounded accent-primary"
                                  checked={
                                    filteredInventoryPool.length > 0 &&
                                    filteredInventoryPool.every((i) =>
                                      selectedInvIds.has(i.id)
                                    )
                                  }
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setSelectedInvIds((prev) => {
                                        const next = new Set(prev);
                                        for (const i of filteredInventoryPool) {
                                          next.add(i.id);
                                        }
                                        return next;
                                      });
                                    } else {
                                      setSelectedInvIds((prev) => {
                                        const next = new Set(prev);
                                        for (const i of filteredInventoryPool) {
                                          next.delete(i.id);
                                        }
                                        return next;
                                      });
                                    }
                                  }}
                                />
                              </th>
                              <SortableHeader
                                label="Card"
                                columnKey="card"
                                sortKey={poolSort.sortKey}
                                sortDirection={poolSort.sortDirection}
                                onSort={poolSort.toggleSort}
                              />
                              <SortableHeader
                                label="SKU"
                                columnKey="sku"
                                sortKey={poolSort.sortKey}
                                sortDirection={poolSort.sortDirection}
                                onSort={poolSort.toggleSort}
                              />
                              <th className="px-3 py-2.5 text-left text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                                Sync State
                              </th>
                              <SortableHeader
                                label="Avail"
                                columnKey="avail"
                                align="right"
                                sortKey={poolSort.sortKey}
                                sortDirection={poolSort.sortDirection}
                                onSort={poolSort.toggleSort}
                              />
                              <SortableHeader
                                label="Price"
                                columnKey="price"
                                align="right"
                                sortKey={poolSort.sortKey}
                                sortDirection={poolSort.sortDirection}
                                onSort={poolSort.toggleSort}
                                className="px-4"
                              />
                            </tr>
                          </thead>
                          <tbody className="divide-y">
                            {poolSort.sortedRows.map((inv) => {
                              const avail = Math.max(
                                0,
                                inv.quantity - inv.reserved_quantity
                              );
                              const price =
                                inv.listing_price ?? inv.estimated_market_value;
                              const isLinked =
                                linkedInventoryIds.has(inv.id) ||
                                linkedSkus.has(inv.sku);
                              const isSelected = selectedInvIds.has(inv.id);
                              return (
                                <tr
                                  key={inv.id}
                                  onClick={() => {
                                    setSelectedInvIds((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(inv.id)) next.delete(inv.id);
                                      else next.add(inv.id);
                                      return next;
                                    });
                                  }}
                                  className={cn(
                                    "cursor-pointer transition-colors hover:bg-muted/30",
                                    isSelected && "bg-primary/5"
                                  )}
                                >
                                  <td
                                    className="px-4 py-2.5"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <input
                                      type="checkbox"
                                      className="h-3.5 w-3.5 rounded accent-primary"
                                      checked={isSelected}
                                      onChange={() => {
                                        setSelectedInvIds((prev) => {
                                          const next = new Set(prev);
                                          if (next.has(inv.id))
                                            next.delete(inv.id);
                                          else next.add(inv.id);
                                          return next;
                                        });
                                      }}
                                    />
                                  </td>
                                  <td className="px-3 py-2.5">
                                    <span className="break-words font-medium text-foreground">
                                      {inv.card_name}
                                    </span>
                                    {inv.set_name ? (
                                      <span className="ml-1.5 text-muted-foreground">
                                        {inv.set_name}
                                        {inv.card_number
                                          ? ` #${inv.card_number}`
                                          : ""}
                                      </span>
                                    ) : null}
                                  </td>
                                  <td className="px-3 py-2.5 font-mono text-[11px] text-muted-foreground">
                                    {inv.sku}
                                  </td>
                                  <td className="px-3 py-2.5">
                                    {isLinked ? (
                                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                                        Linked
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center rounded-full border bg-muted/50 px-2 py-0.5 text-[10px] text-muted-foreground">
                                        Not listed
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-3 py-2.5 text-right tabular-nums">
                                    {avail}
                                  </td>
                                  <td className="px-4 py-2.5 text-right font-medium tabular-nums">
                                    {price !== null
                                      ? formatCurrencyValue(
                                          Number(price),
                                          liveConn.currency || "USD"
                                        )
                                      : "—"}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}
            </div>
          )}

          {/* TAB 3: INVENTORY LOCATIONS */}
          {tab === "locations" && (
            <Card className="shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between gap-2 border-b pb-3">
                <div>
                  <CardTitle className="text-sm">
                    Shopify Inventory Locations
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Select which Shopify fulfillment location receives
                    DeckLedger stock updates.
                  </CardDescription>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyAction !== null}
                  onClick={() => runSyncAction("locations")}
                >
                  {busyAction === "locations" ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Refresh Locations
                </Button>
              </CardHeader>
              <CardContent className="space-y-2.5 pt-4">
                {locations.length === 0 ? (
                  <p className="py-4 text-center text-xs text-muted-foreground">
                    No Shopify locations cached yet. Click Refresh Locations to
                    fetch them from your store.
                  </p>
                ) : (
                  locations.map((loc) => {
                    const isDefault = loc.id === defaultLocationId;
                    const addr = [
                      loc.address?.city,
                      loc.address?.provinceCode,
                      loc.address?.countryCode,
                    ]
                      .filter(Boolean)
                      .join(", ");
                    return (
                      <div
                        key={loc.id}
                        className={cn(
                          "flex items-center justify-between gap-3 rounded-lg border p-3.5 text-xs transition-colors",
                          isDefault
                            ? "border-primary/30 bg-primary/5"
                            : "bg-card"
                        )}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-foreground">
                              {loc.name}
                            </span>
                            {isDefault && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                                <Check className="h-2.5 w-2.5" />
                                Default
                              </span>
                            )}
                            {loc.fulfillsOnlineOrders && (
                              <Badge
                                variant="secondary"
                                className="text-[10px]"
                              >
                                Online Fulfillment
                              </Badge>
                            )}
                          </div>
                          <p className="mt-1 truncate text-[11px] text-muted-foreground">
                            {addr || loc.id}
                          </p>
                        </div>
                        <Button
                          size="xs"
                          variant={isDefault ? "secondary" : "outline"}
                          disabled={isDefault || busyAction !== null}
                          onClick={() =>
                            saveShopifySettings({ defaultLocationId: loc.id })
                          }
                        >
                          {isDefault ? "Selected" : "Set as Default"}
                        </Button>
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>
          )}

          {/* TAB 4: SYNCHRONIZATION */}
          {tab === "sync" && (
            <div className="space-y-4">
              <div className="grid gap-3 md:grid-cols-3">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => runSyncAction("full")}
                  className="flex flex-col items-start gap-2 rounded-xl border bg-card p-4 text-left shadow-2xs transition-all hover:border-primary/40 hover:shadow-xs disabled:opacity-60"
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      {busyAction === "full" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <RefreshCw className="h-4 w-4" />
                      )}
                    </span>
                    <Badge variant="secondary" className="text-[10px]">
                      Recommended
                    </Badge>
                  </div>
                  <div>
                    <p className="text-sm font-semibold">Full Sync</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Refresh store locations, push stock, and import orders.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => runSyncAction("inventory")}
                  className="flex flex-col items-start gap-2 rounded-xl border bg-card p-4 text-left shadow-2xs transition-all hover:border-primary/40 hover:shadow-xs disabled:opacity-60"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400">
                    {busyAction === "inventory" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Package className="h-4 w-4" />
                    )}
                  </span>
                  <div>
                    <p className="text-sm font-semibold">Push Stock Levels</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Sync DeckLedger available quantities to Shopify variants.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => runSyncAction("orders")}
                  className="flex flex-col items-start gap-2 rounded-xl border bg-card p-4 text-left shadow-2xs transition-all hover:border-primary/40 hover:shadow-xs disabled:opacity-60"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                    {busyAction === "orders" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ShoppingBag className="h-4 w-4" />
                    )}
                  </span>
                  <div>
                    <p className="text-sm font-semibold">Import Orders</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Pull recent Shopify orders and deduct sold stock once.
                    </p>
                  </div>
                </button>
              </div>

              <Card className="shadow-xs">
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <CardTitle className="text-sm">
                        Webhook &amp; OAuth Details
                      </CardTitle>
                      <CardDescription className="text-xs">
                        HMAC-SHA256 verified receiver. Health comes from live
                        Shopify verification, never from the shop domain.
                      </CardDescription>
                    </div>
                    <Badge
                      variant="outline"
                      className={cn(
                        "text-[10px]",
                        webhooksHealthy && scopesHealthy
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                      )}
                    >
                      {webhooksHealthy && scopesHealthy
                        ? "Verified"
                        : "Needs verification"}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="flex items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2">
                    <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground">
                      {webhookUrl}
                    </code>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        void navigator.clipboard.writeText(webhookUrl);
                        setCopiedWebhook(true);
                        setTimeout(() => setCopiedWebhook(false), 2000);
                      }}
                    >
                      {copiedWebhook ? (
                        <>
                          <Check className="mr-1 h-3 w-3 text-emerald-600" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="mr-1 h-3 w-3" />
                          Copy
                        </>
                      )}
                    </Button>
                  </div>
                  <dl className="grid gap-2 sm:grid-cols-2">
                    <div className="rounded-lg border p-2.5">
                      <dt className="text-[11px] text-muted-foreground">
                        OAuth scopes
                      </dt>
                      <dd className="mt-0.5 font-medium">
                        {scopeVerification === null
                          ? "Not verified against Shopify"
                          : scopesHealthy
                            ? `${Array.isArray(scopeVerification.grantedScopes) ? scopeVerification.grantedScopes.length : 0} granted scopes verified`
                            : scopeMissing.length > 0
                              ? `Missing: ${scopeMissing.join(", ")}`
                              : "Verification failed"}
                      </dd>
                    </div>
                    <div className="rounded-lg border p-2.5">
                      <dt className="text-[11px] text-muted-foreground">
                        Webhook registrations
                      </dt>
                      <dd className="mt-0.5 font-medium">
                        {!webhookCheckedAt
                          ? "Not verified against Shopify"
                          : webhooksHealthy
                            ? `All ${Array.isArray(webhookStatus?.requiredTopics) ? webhookStatus.requiredTopics.length : 0} required topics registered`
                            : webhookMissing.length > 0
                              ? `Missing: ${webhookMissing.join(", ")}`
                              : webhookMismatched.length > 0
                                ? `${webhookMismatched.length} callback URL mismatch${webhookMismatched.length === 1 ? "" : "es"}`
                                : "Verification failed"}
                      </dd>
                    </div>
                    <div className="rounded-lg border p-2.5">
                      <dt className="text-[11px] text-muted-foreground">
                        Last successful webhook delivery
                      </dt>
                      <dd className="mt-0.5 font-medium">
                        {liveConn.last_webhook_delivery_at
                          ? `${formatFullDateTime(liveConn.last_webhook_delivery_at)}${liveConn.last_webhook_topic ? ` · ${liveConn.last_webhook_topic}` : ""}`
                          : "No successful delivery recorded yet"}
                      </dd>
                    </div>
                    <div className="rounded-lg border p-2.5">
                      <dt className="text-[11px] text-muted-foreground">
                        Last successful sync
                      </dt>
                      <dd className="mt-0.5 font-medium">
                        {lastSuccessfulSync
                          ? formatFullDateTime(lastSuccessfulSync)
                          : "No completed sync recorded yet"}
                      </dd>
                    </div>
                    <div className="rounded-lg border p-2.5">
                      <dt className="text-[11px] text-muted-foreground">
                        Privacy policy URL (Shopify app listing)
                      </dt>
                      <dd className="mt-0.5">
                        <a
                          href={privacyPolicyUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="break-all font-medium text-primary underline underline-offset-2"
                        >
                          {privacyPolicyUrl}
                        </a>
                      </dd>
                    </div>
                    <div className="rounded-lg border p-2.5">
                      <dt className="text-[11px] text-muted-foreground">
                        Terms of service URL (Shopify app listing)
                      </dt>
                      <dd className="mt-0.5">
                        <a
                          href={termsOfServiceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="break-all font-medium text-primary underline underline-offset-2"
                        >
                          {termsOfServiceUrl}
                        </a>
                      </dd>
                    </div>
                  </dl>
                  {webhookCheckedAt && !webhooksHealthy && typeof webhookStatus?.error === "string" && (
                    <p className="text-[11px] text-destructive">
                      {webhookStatus.error}
                    </p>
                  )}
                  {!scopesHealthy && scopeVerification && typeof scopeVerification.error === "string" && (
                    <p className="text-[11px] text-destructive">
                      {scopeVerification.error}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={busyAction !== null}
                      onClick={() => runWebhookAction("verify")}
                    >
                      {busyAction === "verify" ? (
                        <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="mr-1 h-3 w-3" />
                      )}
                      Verify with Shopify
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      disabled={busyAction !== null}
                      onClick={() => runWebhookAction("register_missing")}
                    >
                      {busyAction === "register_missing" ? (
                        <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                      ) : (
                        <Plus className="mr-1 h-3 w-3" />
                      )}
                      Register Missing Webhooks
                    </Button>
                  </div>
                  {webhookCheckedAt && (
                    <p className="text-[11px] text-muted-foreground">
                      Last checked {formatFullDateTime(webhookCheckedAt)}. Only
                      owners and admins can verify or register webhooks.
                    </p>
                  )}
                </CardContent>
              </Card>

              <Card className="shadow-xs">
                <CardHeader className="border-b pb-3">
                  <CardTitle className="text-sm">Recent Sync Jobs</CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  {jobs.length === 0 ? (
                    <p className="py-6 text-center text-xs text-muted-foreground">
                      No sync jobs recorded yet.
                    </p>
                  ) : (
                    <div className="divide-y">
                      {jobs.map((j) => (
                        <div
                          key={j.id}
                          className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-medium capitalize text-foreground">
                              {j.job_type.replace(/_/g, " ")}
                            </span>
                            {j.error_message && (
                              <p className="mt-0.5 truncate text-[11px] text-destructive">
                                {j.error_message}
                              </p>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-2.5">
                            <span
                              className={cn(
                                "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize leading-none",
                                j.status === "completed"
                                  ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                  : j.status === "failed"
                                    ? "border-destructive/30 bg-destructive/10 text-destructive"
                                    : "border-border bg-muted/60 text-muted-foreground"
                              )}
                            >
                              {j.status}
                            </span>
                            <span
                              className="text-[11px] text-muted-foreground whitespace-nowrap"
                              title={formatFullDateTime(
                                j.completed_at || j.created_at
                              )}
                            >
                              {formatRelativeSync(
                                j.completed_at || j.created_at
                              )}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {/* TAB 5: SETTINGS */}
          {tab === "settings" && (
            <div className="space-y-4">
              <Card className="shadow-xs">
                <CardHeader className="border-b pb-3">
                  <CardTitle className="text-sm">
                    Publishing &amp; Sync Preferences
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Control default product visibility and automated stock
                    updates for this store.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 pt-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border p-3.5">
                    <div className="space-y-0.5">
                      <p className="font-medium text-foreground">
                        Default Product Status
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Choose whether newly published DeckLedger cards start as
                        Active or Draft on Shopify.
                      </p>
                    </div>
                    <Select
                      value={defaultProductStatus}
                      disabled={busyAction !== null}
                      onValueChange={(v) =>
                        saveShopifySettings({
                          defaultProductStatus:
                            v === "DRAFT" ? "DRAFT" : "ACTIVE",
                        })
                      }
                    >
                      <SelectTrigger className="h-8 w-36 text-xs">
                        <SelectValue>
                          {defaultProductStatus === "DRAFT"
                            ? "Draft"
                            : "Active (Live)"}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ACTIVE">Active (Live)</SelectItem>
                        <SelectItem value="DRAFT">Draft</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex items-center justify-between gap-4 rounded-lg border p-3.5">
                    <div className="space-y-0.5">
                      <p className="font-medium text-foreground">
                        Centralized Stock Synchronization
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Keep Shopify quantities aligned with DeckLedger
                        available stock during sync jobs.
                      </p>
                    </div>
                    <Switch
                      aria-label="Centralized Stock Synchronization"
                      checked={autoSyncInventory}
                      disabled={busyAction !== null}
                      onCheckedChange={(checked) =>
                        saveShopifySettings({ autoSyncInventory: checked })
                      }
                    />
                  </div>
                </CardContent>
              </Card>

              <Card className="shadow-xs">
                <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 border-b pb-3">
                  <div>
                    <CardTitle className="text-sm">
                      Sales Channels &amp; Catalog Publishing
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Choose which Shopify sales channels and market catalogs
                      receive Active products automatically when published from
                      DeckLedger.
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={busyAction !== null}
                      onClick={() => runSyncAction("health")}
                    >
                      {busyAction === "health" ? (
                        <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="mr-1 h-3 w-3" />
                      )}
                      Refresh Channels
                    </Button>
                    {listings.length > 0 && !publicationsScopeMissing && (
                      <Button
                        type="button"
                        size="xs"
                        disabled={
                          busyAction !== null ||
                          selectedPublicationIds.length === 0
                        }
                        onClick={() => runSyncAction("publish_catalogs")}
                      >
                        {busyAction === "publish_catalogs" ? (
                          <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                        ) : (
                          <Upload className="mr-1 h-3 w-3" />
                        )}
                        Publish All Linked ({listings.length})
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-2.5 pt-4 text-xs">
                  {publicationsScopeMissing ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs">
                      <div className="space-y-0.5">
                        <p className="font-medium text-foreground">
                          Reconnect Shopify to enable catalog publishing
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          Grant <code className="font-mono">read_publications</code>{" "}
                          and <code className="font-mono">write_publications</code>{" "}
                          permissions so DeckLedger can publish products directly
                          to Online Store, Shop, and market catalogs.
                        </p>
                      </div>
                      {shopifyOAuthReady && shopDomain && (
                        <Button
                          size="xs"
                          nativeButton={false}
                          render={
                            <a
                              href={`/api/marketplaces/shopify/oauth/start?shop=${encodeURIComponent(shopDomain)}&connectionId=${liveConn.id}`}
                            />
                          }
                        >
                          <ExternalLink className="mr-1 h-3 w-3" />
                          Reconnect OAuth
                        </Button>
                      )}
                    </div>
                  ) : publications.length === 0 ? (
                    <p className="py-3 text-center text-xs text-muted-foreground">
                      No Shopify sales channels cached yet. Click Refresh
                      Channels to load Online Store, Shop, and market catalogs.
                    </p>
                  ) : (
                    publications.map((pub) => {
                      const enabled = selectedPublicationIds.includes(pub.id);
                      return (
                        <div
                          key={pub.id}
                          className={cn(
                            "flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 transition-colors",
                            enabled
                              ? "border-primary/25 bg-primary/5"
                              : "bg-card"
                          )}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate font-medium text-foreground">
                                {pub.name}
                              </span>
                              {pub.autoPublish && (
                                <Badge
                                  variant="secondary"
                                  className="text-[10px]"
                                >
                                  Auto-publish
                                </Badge>
                              )}
                            </div>
                            <p className="truncate font-mono text-[10px] text-muted-foreground">
                              {pub.id}
                            </p>
                          </div>
                          <Switch
                            aria-label={`Publish to ${pub.name}`}
                            checked={enabled}
                            disabled={busyAction !== null}
                            onCheckedChange={(checked) => {
                              const next = checked
                                ? Array.from(
                                    new Set([
                                      ...selectedPublicationIds,
                                      pub.id,
                                    ])
                                  )
                                : selectedPublicationIds.filter(
                                    (id) => id !== pub.id
                                  );
                              void saveShopifySettings({
                                selectedPublicationIds: next,
                              });
                            }}
                          />
                        </div>
                      );
                    })
                  )}
                </CardContent>
              </Card>

              <Card className="shadow-xs">
                <CardHeader className="border-b pb-3">
                  <CardTitle className="text-sm">
                    Product Listing Template
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Customize titles, structured HTML card specs, SEO metadata,
                    and automated collection tags.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 pt-4 text-xs">
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Template Preset</Label>
                      <Select
                        value={templateId}
                        onValueChange={(v) =>
                          v && setTemplateId(v as ListingTemplateId)
                        }
                      >
                        <SelectTrigger className="h-9 w-full text-xs">
                          <SelectValue>
                            {LISTING_TEMPLATES.find((t) => t.id === templateId)
                              ?.name ?? templateId}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {LISTING_TEMPLATES.map((t) => (
                            <SelectItem key={t.id} value={t.id}>
                              {t.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="text-[11px] text-muted-foreground">
                        {
                          LISTING_TEMPLATES.find((t) => t.id === templateId)
                            ?.description
                        }
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs">
                        Custom Title Pattern (optional)
                      </Label>
                      <Input
                        value={customTitlePattern}
                        onChange={(e) => setCustomTitlePattern(e.target.value)}
                        placeholder="{cardName} {cardNumber} - {setName} ({finishShort}) - {condition}"
                        className="h-9 font-mono text-xs"
                      />
                      <p className="text-[10px] text-muted-foreground">
                        Tokens: <code>{"{cardName}"}</code>,{" "}
                        <code>{"{cardNumber}"}</code>,{" "}
                        <code>{"{setName}"}</code>, <code>{"{rarity}"}</code>,{" "}
                        <code>{"{finishShort}"}</code>,{" "}
                        <code>{"{condition}"}</code>,{" "}
                        <code>{"{gameShort}"}</code>
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">
                      Packaging &amp; Shipping Note (optional override)
                    </Label>
                    <Input
                      value={shippingNote}
                      onChange={(e) => setShippingNote(e.target.value)}
                      placeholder="Ships securely in a protective penny sleeve and rigid top loader..."
                      className="h-9 text-xs"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 rounded-lg border p-3.5">
                    <div className="space-y-0.5">
                      <p className="font-medium text-foreground">
                        Structured Collection Tags (<code>set:</code>,{" "}
                        <code>rarity:</code>, <code>condition:</code>)
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Adds prefix tags for Shopify Automated Collections and
                        storefront filtering.
                      </p>
                    </div>
                    <Switch
                      aria-label="Structured Collection Tags"
                      checked={useStructuredTags}
                      onCheckedChange={setUseStructuredTags}
                    />
                  </div>

                  {/* Live template preview */}
                  <div className="rounded-md border bg-muted/25 p-3 space-y-2">
                    <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
                      Live Listing Preview
                    </p>
                    <p className="text-sm font-semibold">
                      {samplePreview.title}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      <span className="font-medium text-foreground">SEO:</span>{" "}
                      {samplePreview.seoTitle} — {samplePreview.seoDescription}
                    </p>
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {samplePreview.tags.map((tag) => (
                        <Badge
                          key={tag}
                          variant="secondary"
                          className="text-[10px]"
                        >
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  </div>

                  <Button
                    size="sm"
                    disabled={busyAction !== null}
                    onClick={() =>
                      saveShopifySettings({
                        listingTemplate: {
                          templateId,
                          customTitlePattern: customTitlePattern.trim() || null,
                          shippingNote: shippingNote.trim() || null,
                          useStructuredTags,
                        },
                      })
                    }
                  >
                    {busyAction === "settings" && (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    )}
                    Save Listing Template
                  </Button>
                </CardContent>
              </Card>
            </div>
          )}
        </>
      )}
      <Dialog
        open={confirmDisconnectOpen}
        onOpenChange={setConfirmDisconnectOpen}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base">
              Disconnect Shopify Store?
            </DialogTitle>
            <DialogDescription className="text-xs">
              This removes stored encrypted OAuth tokens for{" "}
              <span className="font-medium text-foreground">{shopName}</span>.
              Your settings stay saved so you can reconnect later, and your
              inventory, orders, and Shopify products will not be deleted.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busyAction === "disconnect"}
              onClick={() => setConfirmDisconnectOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={busyAction === "disconnect"}
              onClick={handleDisconnect}
            >
              {busyAction === "disconnect" && (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              )}
              Disconnect Store
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <RemoveConnectionDialog
        connection={liveConn}
        providerName="Shopify"
        open={confirmRemoveOpen}
        busy={busyAction === "remove"}
        onOpenChange={(open) => {
          if (!open && busyAction !== "remove") setConfirmRemoveOpen(false);
        }}
        onConfirm={handleRemoveConnection}
      />
    </div>
  );
}
