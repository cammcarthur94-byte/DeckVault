"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Gauge,
  Loader2,
  MapPin,
  Save,
  Send,
  ShoppingBag,
} from "lucide-react";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import type { SquareLocation } from "@/lib/marketplaces/square-api";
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
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { formatCurrencyValue } from "@/lib/pricing/currency";

interface SquareSettingsPanelProps {
  connection: MarketplaceConnectionRecord;
  squareOAuthReady: boolean;
  squareRedirectUri: string;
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

export function SquareSettingsPanel({
  connection: initialConnection,
  squareOAuthReady,
  squareRedirectUri,
  onBack,
  onConnectionChanged,
}: SquareSettingsPanelProps) {
  const [connection, setConnection] = useState(initialConnection);
  const settings = (connection.settings ?? {}) as Record<string, unknown>;
  const locations = Array.isArray(settings.squareLocations)
    ? (settings.squareLocations as SquareLocation[])
    : [];
  const [defaultLocationId, setDefaultLocationId] = useState<string>(
    typeof settings.defaultLocationId === "string"
      ? settings.defaultLocationId
      : locations[0]?.id ?? ""
  );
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

  async function handleRefreshMetadata() {
    setBusy("metadata");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/marketplaces/square/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: connection.id,
          syncType: "metadata",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Failed to refresh Square locations.");
        return;
      }
      setInfo(
        `Refreshed Square merchant (${json.merchantName || "Square"}) and ${json.locations?.length ?? 0} location(s).`
      );
      await onConnectionChanged();
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveLocation() {
    setBusy("location");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/marketplaces/${connection.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          settings: { defaultLocationId },
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not save Square location.");
        return;
      }
      if (json.connection) setConnection(json.connection);
      setInfo("Default Square inventory location saved.");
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
      const res = await fetch("/api/marketplaces/square/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: connection.id,
          syncType: "orders",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Failed to sync Square orders.");
        return;
      }
      setInfo(
        `Synced Square orders: ${json.imported ?? 0} imported, ${json.updated ?? 0} updated.`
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
      const res = await fetch("/api/marketplaces/square/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: connection.id,
          inventoryItemIds: Array.from(selectedInvIds),
          locationId: defaultLocationId || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Square publish failed.");
        return;
      }
      setSelectedInvIds(new Set());
      setInfo(
        `Published ${json.publishedCount ?? 0} item(s) to Square Catalog${
          json.failedCount > 0 ? ` (${json.failedCount} failed)` : ""
        }.`
      );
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
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not save listing limits.");
        return;
      }
      if (json.connection) setConnection(json.connection);
      setInfo("Square listing limits updated.");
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
        setInfo("Disconnected Square account and removed stored tokens.");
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

  const reconnectHref = squareOAuthReady
    ? `/api/marketplaces/square/oauth/start?region=${connection.region || "US"}&connectionId=${connection.id}`
    : undefined;

  return (
    <div className="space-y-4">
      <ConnectionHeader
        connection={connection}
        title={connection.account_identifier || "Square Merchant"}
        subtitle={`Square · ${connection.region || "US"} · ${connection.currency || "USD"}`}
        badges={
          connection.environment
            ? [
                {
                  label: connection.environment,
                  variant: "outline",
                  uppercase: true,
                },
              ]
            : undefined
        }
        exportCsvHref="/api/listings/export?provider=square"
        externalHref={{
          href: "https://squareup.com/dashboard/items/library",
          label: "Open Square Item Library",
        }}
        reconnectHref={reconnectHref}
        onBack={onBack}
        onRefresh={handleRefreshMetadata}
        refreshing={busy === "metadata"}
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
        {/* Square Location Card */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <MapPin className="h-4 w-4 text-primary" />
              Square Inventory Location
            </CardTitle>
            <CardDescription className="text-xs">
              Select the Square POS/Online location where DeckLedger syncs
              stock counts and imports orders.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {locations.length === 0 ? (
              <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                No Square locations cached yet. Click{" "}
                <strong>Refresh Locations</strong> above.
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={defaultLocationId}
                  onValueChange={(v) => v && setDefaultLocationId(v)}
                >
                  <SelectTrigger className="h-9 flex-1 text-xs">
                    <SelectValue placeholder="Choose Square location" />
                  </SelectTrigger>
                  <SelectContent>
                    {locations.map((loc) => (
                      <SelectItem key={loc.id} value={loc.id}>
                        {loc.name} ({loc.status || "ACTIVE"})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="sm"
                  disabled={busy !== null || !defaultLocationId}
                  onClick={handleSaveLocation}
                >
                  {busy === "location" ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Save
                </Button>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p className="text-[11px] text-muted-foreground">
                OAuth Redirect URI:{" "}
                <code className="break-all font-mono text-[10px]">
                  {squareRedirectUri}
                </code>
              </p>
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
                Sync Square Orders
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Publish Inventory to Square */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Send className="h-4 w-4 text-primary" />
                Publish Inventory to Square Catalog
              </CardTitle>
              <Badge variant="secondary" className="text-[10px]">
                {selectedInvIds.size} selected
              </Badge>
            </div>
            <CardDescription className="text-xs">
              Upsert cards into Square&apos;s Item Library with SKU tracking and
              sync physical stock counts.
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
                        Qty {avail} · {formatCurrencyValue(price, connection.currency || "USD")}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
            <Button
              type="button"
              size="sm"
              disabled={busy !== null || selectedInvIds.size === 0}
              onClick={handlePublishSelected}
            >
              {busy === "publish" ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="mr-1.5 h-3.5 w-3.5" />
              )}
              Publish {selectedInvIds.size} Item(s) to Square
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
              Square Listing Limits
            </CardTitle>
            <Badge variant="outline" className="text-[10px]">
              {formatListingLimitsSummary(limits)}
            </Badge>
          </div>
          <CardDescription className="text-xs">
            Optional daily, weekly, or monthly cap for Square catalog publishes
            and exports.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveLimits} className="space-y-3">
            <ListingLimitsFields
              limits={limits}
              onChange={setLimits}
              status={limitStatus}
              disabled={busy !== null}
              idPrefix={`square-limits-${connection.id}`}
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
        providerName="Square"
        open={confirmRemoveOpen}
        busy={busy === "remove"}
        onOpenChange={(open) => !open && setConfirmRemoveOpen(false)}
        onConfirm={handleRemove}
      />
    </div>
  );
}
