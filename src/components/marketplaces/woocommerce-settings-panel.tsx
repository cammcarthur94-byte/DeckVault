"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Gauge,
  KeyRound,
  Loader2,
  Save,
  Send,
  ShoppingBag,
} from "lucide-react";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import {
  formatListingLimitsSummary,
  parseListingLimits,
  type ListingLimitStatus,
  type ListingLimits,
} from "@/lib/marketplaces/listing-limits";
import { ConnectionHeader } from "@/components/marketplaces/connection-header";
import { RemoveConnectionDialog } from "@/components/marketplaces/remove-connection-dialog";
import { ListingLimitsFields } from "@/components/marketplaces/listing-limits-fields";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { formatCurrencyValue } from "@/lib/pricing/currency";

interface WooCommerceSettingsPanelProps {
  connection: MarketplaceConnectionRecord;
  onBack: () => void;
  onConnectionChanged: () => Promise<void> | void;
}

interface InventoryOption {
  id: string;
  sku: string;
  card_name: string;
  set_name: string | null;
  quantity: number;
  reserved_quantity: number;
  listing_price: number | null;
  estimated_market_value: number | null;
}

export function WooCommerceSettingsPanel({
  connection: initialConnection,
  onBack,
  onConnectionChanged,
}: WooCommerceSettingsPanelProps) {
  const [connection, setConnection] = useState(initialConnection);
  const settings = (connection.settings ?? {}) as Record<string, unknown>;
  const [storeUrl, setStoreUrl] = useState(
    (typeof settings.storeUrl === "string" && settings.storeUrl) ||
      initialConnection.shop_domain ||
      ""
  );
  const [storeLabel, setStoreLabel] = useState(
    initialConnection.account_identifier || ""
  );
  const [currency, setCurrency] = useState(
    initialConnection.currency || "USD"
  );
  const [consumerKey, setConsumerKey] = useState("");
  const [consumerSecret, setConsumerSecret] = useState("");
  const [limits, setLimits] = useState<ListingLimits>(() =>
    parseListingLimits(initialConnection.settings)
  );
  const [limitStatus, setLimitStatus] = useState<ListingLimitStatus | null>(
    null
  );
  const [inventoryItems, setInventoryItems] = useState<InventoryOption[]>([]);
  const [selectedInvIds, setSelectedInvIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);

  const refreshLimitStatus = useCallback(async () => {
    const res = await fetch(
      `/api/listings/limits?connectionId=${initialConnection.id}`
    );
    if (res.ok) {
      const json = await res.json();
      setLimitStatus(json.statuses?.[0] ?? null);
    }
  }, [initialConnection.id]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch(`/api/listings/limits?connectionId=${initialConnection.id}`).then(
        (r) => (r.ok ? r.json() : null)
      ),
      fetch("/api/inventory?pageSize=100").then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([limJson, invJson]) => {
        if (cancelled) return;
        if (limJson) setLimitStatus(limJson.statuses?.[0] ?? null);
        if (invJson?.items) {
          setInventoryItems(
            (invJson.items as InventoryOption[]).filter(
              (i) => i.quantity - i.reserved_quantity > 0
            )
          );
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [initialConnection.id]);

  async function handleCheckHealth() {
    setBusy("health");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/marketplaces/woocommerce/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: connection.id,
          syncType: "health",
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "WooCommerce API verification failed.");
        return;
      }
      setInfo("WooCommerce REST API v3 connection verified and healthy.");
      await onConnectionChanged();
    } finally {
      setBusy(null);
    }
  }

  async function handleUpdateKeys(e: React.FormEvent) {
    e.preventDefault();
    if (!storeUrl.trim() || !consumerKey.trim() || !consumerSecret.trim()) {
      return;
    }
    setBusy("keys");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/marketplaces/woocommerce/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storeUrl: storeUrl.trim(),
          consumerKey: consumerKey.trim(),
          consumerSecret: consumerSecret.trim(),
          storeLabel: storeLabel.trim() || undefined,
          currency: currency.trim().toUpperCase() || "USD",
          connectionId: connection.id,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Could not verify WooCommerce keys.");
        return;
      }
      setConsumerKey("");
      setConsumerSecret("");
      setConnection((prev) => ({
        ...prev,
        status: "connected",
        account_identifier: json.storeLabel || prev.account_identifier,
        currency: currency.trim().toUpperCase() || prev.currency,
      }));
      setInfo("WooCommerce REST API credentials verified and encrypted.");
      await onConnectionChanged();
    } finally {
      setBusy(null);
    }
  }

  async function handleSyncOrders() {
    setBusy("orders");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/marketplaces/woocommerce/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: connection.id,
          syncType: "orders",
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Failed to sync WooCommerce orders.");
        return;
      }
      setInfo(
        `Synced WooCommerce orders: ${json.imported ?? 0} imported, ${json.updated ?? 0} updated.`
      );
      await onConnectionChanged();
    } finally {
      setBusy(null);
    }
  }

  async function handlePublishSelected() {
    if (selectedInvIds.size === 0) return;
    setBusy("publish");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/marketplaces/woocommerce/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: connection.id,
          inventoryItemIds: Array.from(selectedInvIds),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "WooCommerce publish failed.");
        return;
      }
      setSelectedInvIds(new Set());
      const failedResults = Array.isArray(json.results)
        ? (
            json.results as Array<{
              sku: string;
              status: string;
              error?: string;
            }>
          ).filter((r) => r.status === "error")
        : [];
      if (failedResults.length > 0 && (json.publishedCount ?? 0) === 0) {
        setError(
          `WooCommerce rejected ${failedResults.length} item(s): ${failedResults[0]?.error || "Unknown error"}`
        );
      } else {
        setInfo(
          `Published ${json.publishedCount ?? 0} item(s) to WooCommerce${
            failedResults.length > 0
              ? ` (${failedResults.length} failed: ${failedResults[0]?.error || "Unknown error"})`
              : ""
          }.`
        );
      }
      await Promise.all([refreshLimitStatus(), onConnectionChanged()]);
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveLimits(e: React.FormEvent) {
    e.preventDefault();
    setBusy("limits");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/marketplaces/${connection.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          settings: { listingLimits: limits },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Could not save listing limits.");
        return;
      }
      if (json.connection) setConnection(json.connection);
      setInfo("WooCommerce listing limits updated.");
      await Promise.all([refreshLimitStatus(), onConnectionChanged()]);
    } finally {
      setBusy(null);
    }
  }

  async function handleDisconnect() {
    setBusy("disconnect");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/marketplaces/${connection.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disconnect" }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.connection) setConnection(json.connection);
        setInfo("Disconnected WooCommerce store and removed stored keys.");
        await onConnectionChanged();
      }
    } finally {
      setBusy(null);
    }
  }

  async function handleRemove() {
    setBusy("remove");
    try {
      const res = await fetch(`/api/marketplaces/${connection.id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setConfirmRemoveOpen(false);
        await onConnectionChanged();
        onBack();
      }
    } finally {
      setBusy(null);
    }
  }

  const isConnected = connection.status === "connected";
  const reconnectHref = storeUrl
    ? `/api/marketplaces/woocommerce/oauth/start?storeUrl=${encodeURIComponent(storeUrl)}&connectionId=${connection.id}`
    : undefined;

  return (
    <div className="space-y-4">
      <ConnectionHeader
        connection={connection}
        title={connection.account_identifier || "WooCommerce Store"}
        subtitle={`WooCommerce REST API v3 · ${connection.currency || "USD"}`}
        badges={[
          { label: isConnected ? "REST v3" : "CSV / Setup", variant: "outline" },
        ]}
        exportCsvHref="/api/listings/export?provider=woocommerce"
        externalHref={
          storeUrl
            ? { href: `${storeUrl.replace(/\/+$/, "")}/wp-admin`, label: "Open WP Admin" }
            : undefined
        }
        reconnectHref={reconnectHref}
        onBack={onBack}
        onRefresh={isConnected ? handleCheckHealth : undefined}
        refreshing={busy === "health"}
        busy={busy !== null}
        onDisconnect={handleDisconnect}
        onRemove={() => setConfirmRemoveOpen(true)}
      />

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

      <div className="grid gap-4 lg:grid-cols-2">
        {/* WooCommerce Credentials Card */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <KeyRound className="h-4 w-4 text-primary" />
              WooCommerce REST API Credentials
            </CardTitle>
            <CardDescription className="text-xs">
              Generate Read/Write keys in{" "}
              <strong>WooCommerce → Settings → Advanced → REST API</strong>, or
              use <strong>Reconnect</strong> above for 1-click approval.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <form onSubmit={handleUpdateKeys} className="space-y-2.5">
              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="woo-label" className="text-xs">
                    Store Name
                  </Label>
                  <Input
                    id="woo-label"
                    value={storeLabel}
                    onChange={(e) => setStoreLabel(e.target.value)}
                    placeholder="e.g. Lighthouse TCG Store"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="woo-currency" className="text-xs">
                    Currency
                  </Label>
                  <Input
                    id="woo-currency"
                    maxLength={3}
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                    placeholder="CAD"
                    className="h-8 font-mono text-xs uppercase"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="woo-store-url" className="text-xs">
                  Store URL
                </Label>
                <Input
                  id="woo-store-url"
                  value={storeUrl}
                  onChange={(e) => setStoreUrl(e.target.value)}
                  placeholder="https://yourstore.com"
                  className="h-8 text-xs"
                />
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="woo-ck" className="text-xs">
                    Consumer Key
                  </Label>
                  <Input
                    id="woo-ck"
                    type="password"
                    value={consumerKey}
                    onChange={(e) => setConsumerKey(e.target.value)}
                    placeholder="ck_..."
                    className="h-8 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="woo-cs" className="text-xs">
                    Consumer Secret
                  </Label>
                  <Input
                    id="woo-cs"
                    type="password"
                    value={consumerSecret}
                    onChange={(e) => setConsumerSecret(e.target.value)}
                    placeholder="cs_..."
                    className="h-8 font-mono text-xs"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Button
                  type="submit"
                  size="sm"
                  disabled={
                    busy !== null ||
                    !storeUrl.trim() ||
                    !consumerKey.trim() ||
                    !consumerSecret.trim()
                  }
                >
                  {busy === "keys" ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  {isConnected ? "Update & Verify" : "Connect WooCommerce"}
                </Button>
                {isConnected && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={handleSyncOrders}
                  >
                    {busy === "orders" ? (
                      <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                    ) : (
                      <ShoppingBag className="mr-1 h-3 w-3" />
                    )}
                    Sync WooCommerce Orders
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Publish Inventory to WooCommerce */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Send className="h-4 w-4 text-primary" />
                Publish Inventory to WooCommerce
              </CardTitle>
              <Badge variant="secondary" className="text-[10px]">
                {selectedInvIds.size} selected
              </Badge>
            </div>
            <CardDescription className="text-xs">
              Publish cards as simple products with images, SKU tracking, and
              managed stock quantities.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="max-h-48 divide-y overflow-y-auto rounded-md border">
              {inventoryItems.length === 0 ? (
                <p className="p-4 text-center text-xs text-muted-foreground">
                  No in-stock inventory items available to publish.
                </p>
              ) : (
                inventoryItems.map((inv) => {
                  const avail = Math.max(0, inv.quantity - inv.reserved_quantity);
                  const price = Number(
                    inv.listing_price ?? inv.estimated_market_value ?? 0
                  );
                  return (
                    <label
                      key={inv.id}
                      className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-muted/30"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selectedInvIds.has(inv.id)}
                          onChange={() =>
                            setSelectedInvIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(inv.id)) next.delete(inv.id);
                              else next.add(inv.id);
                              return next;
                            })
                          }
                        />
                        <span className="truncate font-medium">
                          {inv.card_name}
                        </span>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {inv.sku}
                        </span>
                      </span>
                      <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
                        Qty {avail} · {formatCurrencyValue(price, currency)}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
            <Button
              type="button"
              size="sm"
              disabled={busy !== null || !isConnected || selectedInvIds.size === 0}
              onClick={handlePublishSelected}
            >
              {busy === "publish" ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="mr-1.5 h-3.5 w-3.5" />
              )}
              Publish {selectedInvIds.size} Item(s) to WooCommerce
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Listing Limits */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Gauge className="h-4 w-4 text-primary" />
              WooCommerce Listing Limits
            </CardTitle>
            <Badge variant="outline" className="text-[10px]">
              {formatListingLimitsSummary(limits)}
            </Badge>
          </div>
          <CardDescription className="text-xs">
            Optional daily, weekly, or monthly cap for WooCommerce publishes and
            CSV exports.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveLimits} className="space-y-3">
            <ListingLimitsFields
              limits={limits}
              onChange={setLimits}
              status={limitStatus}
              disabled={busy !== null}
              idPrefix={`woo-limits-${connection.id}`}
            />
            <Button type="submit" size="sm" disabled={busy !== null}>
              {busy === "limits" ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="mr-1.5 h-3.5 w-3.5" />
              )}
              Save Limits
            </Button>
          </form>
        </CardContent>
      </Card>

      <RemoveConnectionDialog
        connection={confirmRemoveOpen ? connection : null}
        providerName="WooCommerce"
        open={confirmRemoveOpen}
        busy={busy === "remove"}
        onOpenChange={(open) => !open && setConfirmRemoveOpen(false)}
        onConfirm={handleRemove}
      />
    </div>
  );
}
