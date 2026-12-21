"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Loader2,
  MapPin,
  Package,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Store,
  Unplug,
  Upload,
} from "lucide-react";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import type { ShopifyLocation } from "@/lib/marketplaces/shopify-api";
import {
  LISTING_TEMPLATES,
  renderMarketplaceListingTemplate,
  type CustomListingTemplateOverrides,
  type ListingTemplateId,
} from "@/lib/marketplaces/listing-templates";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";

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
  onBack: () => void;
  onConnectionChanged: () => Promise<void>;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "Never" : d.toLocaleString();
}

export function ShopifySettingsPanel({
  connection,
  shopifyOAuthReady,
  webhookUrl,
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
  const [notice, setNotice] = useState<string | null>(null);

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
  const defaultLocationId =
    typeof settings.defaultLocationId === "string"
      ? settings.defaultLocationId
      : "";
  const defaultProductStatus =
    settings.defaultProductStatus === "DRAFT" ? "DRAFT" : "ACTIVE";
  const autoSyncInventory = settings.autoSyncInventory !== false;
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
    action: "health" | "locations" | "inventory" | "orders" | "full"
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
        setError(json.error || `Shopify ${action} sync failed.`);
      } else {
        setNotice(`Shopify ${action} sync completed successfully.`);
      }
      await loadData();
      await onConnectionChanged();
    } catch {
      setError("Network error contacting Shopify sync endpoint.");
    } finally {
      setBusyAction(null);
    }
  }

  async function saveShopifySettings(patch: {
    defaultLocationId?: string | null;
    defaultProductStatus?: "ACTIVE" | "DRAFT";
    autoSyncInventory?: boolean;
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
        setError(json.error || "Failed to publish inventory to Shopify.");
        return;
      }
      const failedMsgs = (json.results ?? [])
        .filter((r: { ok: boolean }) => !r.ok)
        .map((r: { error?: string }) => r.error)
        .filter(Boolean);
      if (json.failed > 0) {
        setError(
          `Published ${json.succeeded}, failed ${json.failed}: ${failedMsgs.join("; ")}`
        );
      } else {
        setNotice(
          `Successfully published/updated ${json.succeeded} product(s) on Shopify.`
        );
      }
      setSelectedInvIds(new Set());
      await loadData();
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDisconnect() {
    if (
      !window.confirm(
        `Disconnect ${shopName} (${shopDomain})? Stored Shopify OAuth tokens will be removed.`
      )
    ) {
      return;
    }
    setBusyAction("disconnect");
    setError(null);
    try {
      const res = await fetch(`/api/marketplaces/${liveConn.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const j = await res.json();
        setError(j.error || "Failed to disconnect Shopify store.");
        return;
      }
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
    { id: "sync", label: "Synchronization", icon: RefreshCw },
    { id: "settings", label: "Settings", icon: Settings2 },
  ];

  return (
    <div className="space-y-4">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Button size="sm" variant="outline" onClick={onBack}>
            <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
            All Marketplaces
          </Button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold truncate">{shopName}</h2>
              <Badge
                variant={
                  liveConn.status === "connected"
                    ? "default"
                    : liveConn.status === "error"
                      ? "destructive"
                      : "outline"
                }
                className="text-[10px] capitalize"
              >
                {liveConn.status}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground truncate">
              {shopDomain || "Shopify Store"} · Currency:{" "}
              {liveConn.currency || "USD"} · Last synced:{" "}
              {formatDate(liveConn.last_synced_at)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busyAction !== null}
            onClick={() => runSyncAction("health")}
          >
            {busyAction === "health" ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            )}
            Refresh Connection
          </Button>
          {shopifyOAuthReady && shopDomain && (
            <Button
              size="sm"
              variant="outline"
              nativeButton={false}
              render={
                <a
                  href={`/api/marketplaces/shopify/oauth/start?shop=${encodeURIComponent(shopDomain)}&connectionId=${liveConn.id}`}
                />
              }
            >
              <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
              Reconnect OAuth
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            disabled={busyAction !== null}
            onClick={handleDisconnect}
          >
            <Unplug className="mr-1.5 h-3.5 w-3.5" />
            Disconnect
          </Button>
        </div>
      </div>

      {/* Alerts */}
      {(liveConn.auth_error || error) && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="text-xs">
            {error || liveConn.auth_error}
          </AlertDescription>
        </Alert>
      )}
      {notice && (
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription className="text-xs">{notice}</AlertDescription>
        </Alert>
      )}

      {/* Tab strip */}
      <div className="flex flex-wrap gap-1.5 border-b pb-2">
        {tabs.map(({ id, label, icon: Icon }) => (
          <Button
            key={id}
            size="sm"
            variant={tab === id ? "default" : "ghost"}
            onClick={() => setTab(id)}
            className="h-8 text-xs"
          >
            <Icon className="mr-1.5 h-3.5 w-3.5" />
            {label}
          </Button>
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
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Store Diagnostics</CardTitle>
                  <CardDescription className="text-xs">
                    Verified Shopify Admin GraphQL (2026-04) connection and
                    encrypted token health.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-3 rounded-md border p-3">
                    <div>
                      <p className="text-[11px] text-muted-foreground">
                        Shop Name
                      </p>
                      <p className="font-semibold">{shopName}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground">
                        Shop Domain
                      </p>
                      <p className="font-mono text-[11px] truncate">
                        {shopDomain || "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground">
                        Store Currency
                      </p>
                      <p className="font-semibold">
                        {liveConn.currency || "USD"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground">
                        Linked Products / Locations
                      </p>
                      <p className="font-semibold">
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

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">
                    Centralized Inventory &amp; Order Flow
                  </CardTitle>
                  <CardDescription className="text-xs">
                    DeckLedger acts as your single source of truth to prevent
                    overselling across eBay and Shopify.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2.5 text-xs text-muted-foreground">
                  <p>
                    1. Select your default Shopify fulfillment location under{" "}
                    <button
                      type="button"
                      onClick={() => setTab("locations")}
                      className="font-medium text-foreground underline"
                    >
                      Inventory Locations
                    </button>
                    .
                  </p>
                  <p>
                    2. Publish DeckLedger cards under{" "}
                    <button
                      type="button"
                      onClick={() => setTab("products")}
                      className="font-medium text-foreground underline"
                    >
                      Products
                    </button>{" "}
                    — existing SKUs update in place without creating duplicates.
                  </p>
                  <p>
                    3. Incoming Shopify orders deduplicate automatically, deduct
                    stock once, and restore stock on cancellations.
                  </p>
                </CardContent>
              </Card>
            </div>
          )}

          {/* TAB 2: PRODUCTS */}
          {tab === "products" && (
            <div className="space-y-4">
              <Card>
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-sm">
                        Publish DeckLedger Inventory to Shopify
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Select cards below to create or update linked Shopify
                        products with card metadata, SKU, price, and stock.
                      </CardDescription>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        aria-label="Shopify product status"
                        value={publishStatus}
                        onChange={(e) =>
                          setPublishStatus(
                            e.target.value === "DRAFT" ? "DRAFT" : "ACTIVE"
                          )
                        }
                        className="h-8 rounded-md border bg-background px-2 text-xs"
                      >
                        <option value="ACTIVE">Publish as Active</option>
                        <option value="DRAFT">Publish as Draft</option>
                      </select>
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
                  </div>
                </CardHeader>
                <CardContent>
                  {inventoryPool.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-4">
                      No inventory items available yet. Scan or add cards in
                      Inventory first.
                    </p>
                  ) : (
                    <div className="max-h-64 overflow-y-auto rounded-md border">
                      <table className="w-full text-xs">
                        <thead className="sticky top-0 bg-muted/90 border-b text-muted-foreground">
                          <tr>
                            <th className="w-8 px-2.5 py-1.5 text-left">
                              <input
                                type="checkbox"
                                checked={
                                  inventoryPool.length > 0 &&
                                  inventoryPool.every((i) =>
                                    selectedInvIds.has(i.id)
                                  )
                                }
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedInvIds(
                                      new Set(inventoryPool.map((i) => i.id))
                                    );
                                  } else {
                                    setSelectedInvIds(new Set());
                                  }
                                }}
                              />
                            </th>
                            <th className="px-2.5 py-1.5 text-left">Card</th>
                            <th className="px-2.5 py-1.5 text-left">SKU</th>
                            <th className="px-2.5 py-1.5 text-right">Avail</th>
                            <th className="px-2.5 py-1.5 text-right">Price</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {inventoryPool.map((inv) => {
                            const avail = Math.max(
                              0,
                              inv.quantity - inv.reserved_quantity
                            );
                            const price =
                              inv.listing_price ?? inv.estimated_market_value;
                            return (
                              <tr key={inv.id} className="hover:bg-muted/30">
                                <td className="px-2.5 py-1.5">
                                  <input
                                    type="checkbox"
                                    checked={selectedInvIds.has(inv.id)}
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
                                <td className="px-2.5 py-1.5 font-medium">
                                  {inv.card_name}
                                  {inv.set_name ? (
                                    <span className="ml-1.5 text-muted-foreground font-normal">
                                      ({inv.set_name}
                                      {inv.card_number
                                        ? ` #${inv.card_number}`
                                        : ""}
                                      )
                                    </span>
                                  ) : null}
                                </td>
                                <td className="px-2.5 py-1.5 font-mono text-[11px]">
                                  {inv.sku}
                                </td>
                                <td className="px-2.5 py-1.5 text-right tabular-nums">
                                  {avail}
                                </td>
                                <td className="px-2.5 py-1.5 text-right tabular-nums">
                                  {price !== null
                                    ? `${inv.currency} $${Number(price).toFixed(2)}`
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

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">
                    Linked Shopify Products ({listings.length})
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {listings.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-4">
                      No DeckLedger inventory items are linked to Shopify yet.
                    </p>
                  ) : (
                    <div className="overflow-x-auto rounded-md border">
                      <table className="w-full text-xs">
                        <thead className="bg-muted/60 border-b text-muted-foreground">
                          <tr>
                            <th className="px-2.5 py-1.5 text-left">Title</th>
                            <th className="px-2.5 py-1.5 text-left">SKU</th>
                            <th className="px-2.5 py-1.5 text-right">Price</th>
                            <th className="px-2.5 py-1.5 text-right">Qty</th>
                            <th className="px-2.5 py-1.5 text-left">Status</th>
                            <th className="px-2.5 py-1.5 text-right">
                              Last Synced
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {listings.map((l) => (
                            <tr key={l.id} className="hover:bg-muted/30">
                              <td className="px-2.5 py-2 font-medium max-w-[260px] truncate">
                                {l.title}
                              </td>
                              <td className="px-2.5 py-2 font-mono text-[11px]">
                                {l.sku}
                              </td>
                              <td className="px-2.5 py-2 text-right tabular-nums">
                                {l.listing_price !== null
                                  ? `${l.currency} $${Number(l.listing_price).toFixed(2)}`
                                  : "—"}
                              </td>
                              <td className="px-2.5 py-2 text-right tabular-nums">
                                {l.quantity}
                              </td>
                              <td className="px-2.5 py-2">
                                <Badge
                                  variant={
                                    l.status === "active"
                                      ? "default"
                                      : l.status === "error"
                                        ? "destructive"
                                        : "secondary"
                                  }
                                  className="text-[10px] capitalize"
                                >
                                  {l.status}
                                </Badge>
                              </td>
                              <td className="px-2.5 py-2 text-right text-muted-foreground">
                                {formatDate(l.last_synced_at)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {/* TAB 3: INVENTORY LOCATIONS */}
          {tab === "locations" && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                <div>
                  <CardTitle className="text-sm">
                    Shopify Inventory Locations
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Select which Shopify location receives DeckLedger stock
                    updates.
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
              <CardContent className="space-y-2.5">
                {locations.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-4">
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
                        className="flex items-center justify-between gap-3 rounded-md border p-3 text-xs"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold">{loc.name}</span>
                            {isDefault && (
                              <Badge className="text-[10px]">Default</Badge>
                            )}
                            {loc.fulfillsOnlineOrders && (
                              <Badge variant="secondary" className="text-[10px]">
                                Online Fulfillment
                              </Badge>
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground mt-0.5">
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
                          {isDefault ? "Selected" : "Set Default"}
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
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">
                    Manual &amp; Webhook Synchronization
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Push DeckLedger stock quantities to Shopify or import recent
                    Shopify orders.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={busyAction !== null}
                      onClick={() => runSyncAction("full")}
                    >
                      {busyAction === "full" && (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      )}
                      Full Sync (Store + Stock + Orders)
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyAction !== null}
                      onClick={() => runSyncAction("inventory")}
                    >
                      Push Inventory Quantities
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyAction !== null}
                      onClick={() => runSyncAction("orders")}
                    >
                      Import Shopify Orders
                    </Button>
                  </div>

                  <div className="rounded-md border bg-muted/30 p-3 text-xs space-y-1">
                    <p className="font-medium">
                      Shopify Webhook Endpoint (HMAC-SHA256 Verified)
                    </p>
                    <p className="font-mono text-[11px] text-muted-foreground break-all">
                      {webhookUrl}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Supported topics: <code>orders/create</code>,{" "}
                      <code>orders/cancelled</code>, <code>orders/updated</code>,{" "}
                      <code>app/uninstalled</code>.
                    </p>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Recent Sync Jobs</CardTitle>
                </CardHeader>
                <CardContent>
                  {jobs.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-3">
                      No sync jobs recorded yet.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {jobs.map((j) => (
                        <div
                          key={j.id}
                          className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                        >
                          <div>
                            <span className="font-medium capitalize">
                              {j.job_type}
                            </span>
                            {j.error_message && (
                              <p className="text-[11px] text-destructive">
                                {j.error_message}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Badge
                              variant={
                                j.status === "completed"
                                  ? "default"
                                  : j.status === "failed"
                                    ? "destructive"
                                    : "secondary"
                              }
                              className="text-[10px]"
                            >
                              {j.status}
                            </Badge>
                            <span className="text-[11px] text-muted-foreground">
                              {formatDate(j.completed_at || j.created_at)}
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
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">
                    Shopify Publishing &amp; Sync Preferences
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 text-xs">
                  <div className="flex items-center justify-between gap-4 rounded-md border p-3">
                    <div>
                      <p className="font-medium">Default Product Status</p>
                      <p className="text-[11px] text-muted-foreground">
                        Choose whether newly published DeckLedger cards start as
                        Active or Draft on Shopify.
                      </p>
                    </div>
                    <select
                      value={defaultProductStatus}
                      disabled={busyAction !== null}
                      onChange={(e) =>
                        saveShopifySettings({
                          defaultProductStatus:
                            e.target.value === "DRAFT" ? "DRAFT" : "ACTIVE",
                        })
                      }
                      className="h-8 rounded-md border bg-background px-2 text-xs"
                    >
                      <option value="ACTIVE">Active (Live)</option>
                      <option value="DRAFT">Draft</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-4 rounded-md border p-3">
                    <div>
                      <p className="font-medium">
                        Centralized Stock Synchronization
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Keep Shopify quantities aligned with DeckLedger
                        available stock during sync jobs.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={autoSyncInventory}
                      disabled={busyAction !== null}
                      onChange={(e) =>
                        saveShopifySettings({
                          autoSyncInventory: e.target.checked,
                        })
                      }
                      className="h-4 w-4"
                    />
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">
                    Marketplace Product Listing Template
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Choose a marketplace-tailored template for titles,
                    structured HTML card specs, SEO metadata, Cost per item, and
                    automated collection tags.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 text-xs">
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="space-y-1.5">
                      <label className="font-medium">Template Preset</label>
                      <select
                        value={templateId}
                        onChange={(e) =>
                          setTemplateId(e.target.value as ListingTemplateId)
                        }
                        className="h-9 w-full rounded-md border bg-background px-2.5 text-xs"
                      >
                        {LISTING_TEMPLATES.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                      <p className="text-[11px] text-muted-foreground">
                        {
                          LISTING_TEMPLATES.find((t) => t.id === templateId)
                            ?.description
                        }
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label className="font-medium">
                        Custom Title Pattern (optional)
                      </label>
                      <Input
                        value={customTitlePattern}
                        onChange={(e) => setCustomTitlePattern(e.target.value)}
                        placeholder="{cardName} {cardNumber} - {setName} ({finishShort}) - {condition}"
                        className="h-9 text-xs font-mono"
                      />
                      <p className="text-[10px] text-muted-foreground">
                        Tokens: <code>{"{cardName}"}</code>,{" "}
                        <code>{"{cardNumber}"}</code>,{" "}
                        <code>{"{setName}"}</code>, <code>{"{rarity}"}</code>,{" "}
                        <code>{"{finishShort}"}</code>,{" "}
                        <code>{"{condition}"}</code>, <code>{"{gameShort}"}</code>
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="font-medium">
                      Packaging &amp; Shipping Note (optional override)
                    </label>
                    <Input
                      value={shippingNote}
                      onChange={(e) => setShippingNote(e.target.value)}
                      placeholder="Ships securely in a protective penny sleeve and rigid top loader..."
                      className="h-9 text-xs"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 rounded-md border p-3">
                    <div>
                      <p className="font-medium">
                        Structured Collection Tags (<code>set:</code>,{" "}
                        <code>rarity:</code>, <code>condition:</code>)
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Adds prefix tags for Shopify Automated Collections and
                        storefront filtering.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={useStructuredTags}
                      onChange={(e) => setUseStructuredTags(e.target.checked)}
                      className="h-4 w-4"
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
    </div>
  );
}
