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

interface WhatnotSettingsPanelProps {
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

export function WhatnotSettingsPanel({
  connection: initialConnection,
  onBack,
  onConnectionChanged,
}: WhatnotSettingsPanelProps) {
  const [connection, setConnection] = useState(initialConnection);
  const [accountLabel, setAccountLabel] = useState(
    initialConnection.account_identifier || ""
  );
  const [newToken, setNewToken] = useState("");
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
      const res = await fetch("/api/marketplaces/whatnot/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: connection.id,
          syncType: "health",
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Whatnot API verification failed.");
        return;
      }
      setInfo("Whatnot Seller API token verified and healthy.");
      await onConnectionChanged();
    } finally {
      setBusy(null);
    }
  }

  async function handleUpdateToken(e: React.FormEvent) {
    e.preventDefault();
    if (!newToken.trim()) return;
    setBusy("token");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/marketplaces/whatnot/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accessToken: newToken.trim(),
          accountLabel: accountLabel.trim() || undefined,
          connectionId: connection.id,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Could not verify Whatnot token.");
        return;
      }
      setNewToken("");
      setConnection((prev) => ({
        ...prev,
        status: "connected",
        account_identifier: json.accountLabel || prev.account_identifier,
      }));
      setInfo("Whatnot Seller API token verified and encrypted.");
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
      const res = await fetch("/api/marketplaces/whatnot/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: connection.id,
          syncType: "orders",
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Failed to sync Whatnot orders.");
        return;
      }
      setInfo(
        `Synced Whatnot orders: ${json.imported ?? 0} imported, ${json.updated ?? 0} updated.`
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
      const res = await fetch("/api/marketplaces/whatnot/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: connection.id,
          inventoryItemIds: Array.from(selectedInvIds),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Whatnot publish failed.");
        return;
      }
      setSelectedInvIds(new Set());
      const failedResults = Array.isArray(json.results)
        ? (json.results as Array<{ sku: string; status: string; error?: string }>).filter(
            (r) => r.status === "error"
          )
        : [];
      if (failedResults.length > 0 && (json.publishedCount ?? 0) === 0) {
        setError(
          `Whatnot rejected ${failedResults.length} item(s): ${failedResults[0]?.error || "Unknown error"}`
        );
      } else {
        setInfo(
          `Published ${json.publishedCount ?? 0} item(s) to Whatnot${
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
      setInfo("Whatnot listing limits updated.");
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
        setInfo("Disconnected Whatnot account and removed stored token.");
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

  return (
    <div className="space-y-4">
      <ConnectionHeader
        connection={connection}
        title={connection.account_identifier || "Whatnot Seller"}
        subtitle={`Whatnot Seller API (REST v2) · ${connection.region || "US"} · ${connection.currency || "USD"}`}
        badges={[{ label: isConnected ? "API v2" : "CSV / Setup", variant: "outline" }]}
        exportCsvHref="/api/listings/export?provider=whatnot"
        externalHref={{
          href: "https://seller.whatnot.com/",
          label: "Open Whatnot Seller Hub",
        }}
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
        {/* Personal Access Token Card */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <KeyRound className="h-4 w-4 text-primary" />
              Whatnot Seller API Credentials
            </CardTitle>
            <CardDescription className="text-xs">
              Generate a Personal Access Token in{" "}
              <strong>Whatnot Seller Hub → Seller API</strong> (starts with{" "}
              <code className="font-mono">wn_pat_tk_</code>).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <form onSubmit={handleUpdateToken} className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="whatnot-label" className="text-xs">
                  Seller Handle / Label
                </Label>
                <Input
                  id="whatnot-label"
                  value={accountLabel}
                  onChange={(e) => setAccountLabel(e.target.value)}
                  placeholder="e.g. @lighthousetcg"
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="whatnot-pat" className="text-xs">
                  {isConnected ? "Rotate Personal Access Token" : "Personal Access Token"}
                </Label>
                <Input
                  id="whatnot-pat"
                  type="password"
                  value={newToken}
                  onChange={(e) => setNewToken(e.target.value)}
                  placeholder="wn_pat_tk_..."
                  className="h-8 font-mono text-xs"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="submit"
                  size="sm"
                  disabled={busy !== null || !newToken.trim()}
                >
                  {busy === "token" ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  {isConnected ? "Update & Verify Token" : "Connect Whatnot"}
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
                    Sync Whatnot Orders
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Publish Inventory to Whatnot */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Send className="h-4 w-4 text-primary" />
                Publish Inventory to Whatnot
              </CardTitle>
              <Badge variant="secondary" className="text-[10px]">
                {selectedInvIds.size} selected
              </Badge>
            </div>
            <CardDescription className="text-xs">
              Push in-stock singles directly to your Whatnot Seller catalog via
              REST v2 (Buy-It-Now / show inventory).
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
              disabled={busy !== null || !isConnected || selectedInvIds.size === 0}
              onClick={handlePublishSelected}
            >
              {busy === "publish" ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="mr-1.5 h-3.5 w-3.5" />
              )}
              Publish {selectedInvIds.size} Item(s) to Whatnot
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
              Whatnot Listing Limits
            </CardTitle>
            <Badge variant="outline" className="text-[10px]">
              {formatListingLimitsSummary(limits)}
            </Badge>
          </div>
          <CardDescription className="text-xs">
            Optional daily, weekly, or monthly cap for Whatnot publishes and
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
              idPrefix={`whatnot-limits-${connection.id}`}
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
        providerName="Whatnot"
        open={confirmRemoveOpen}
        busy={busy === "remove"}
        onOpenChange={(open) => !open && setConfirmRemoveOpen(false)}
        onConfirm={handleRemove}
      />
    </div>
  );
}
