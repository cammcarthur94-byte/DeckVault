"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Gauge,
  Loader2,
  Plus,
  Save,
  Send,
  Settings2,
  StopCircle,
  Trash2,
} from "lucide-react";
import { ListingLimitsFields } from "@/components/marketplaces/listing-limits-fields";
import {
  EMPTY_LISTING_LIMITS,
  formatListingLimitsSummary,
  getListingLimitBlockMessage,
  type ListingLimitStatus,
  type ListingLimits,
} from "@/lib/marketplaces/listing-limits";
import { Badge } from "@/components/ui/badge";
import {
  exportListingsForProvider,
} from "@/lib/marketplaces/adapters";
import { StatusBadge } from "@/components/shared/status-badge";
import { PageHeader } from "@/components/shared/page-header";
import { TableEmptyRow } from "@/components/shared/table-empty-row";
import { EbayPublishDialog } from "@/components/marketplaces/ebay-publish-dialog";
import {
  generateEbayListingDescription,
} from "@/lib/marketplaces/ebay";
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
import { Alert, AlertDescription } from "@/components/ui/alert";

interface ConnectionOption {
  id: string;
  provider: string;
  region: string;
  status: string;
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
}

interface ListingRow {
  id: string;
  sku: string;
  title: string;
  listing_price: number;
  currency: string;
  quantity: number;
  status: string;
  external_listing_id: string | null;
  last_synced_at: string | null;
  last_error: string | null;
  connection: ConnectionOption | null;
  inventory_item: {
    id: string;
    card_name: string;
    game_slug: string;
    set_name: string | null;
    card_number: string | null;
    condition: string;
  } | null;
}

interface ListingsWorkspaceProps {
  initialListings: ListingRow[];
  connections: ConnectionOption[];
  inventoryItems: InventoryOption[];
  businessName: string;
}

export function ListingsWorkspace({
  initialListings,
  connections,
  inventoryItems,
  businessName,
}: ListingsWorkspaceProps) {
  const [listings, setListings] = useState<ListingRow[]>(initialListings);
  const [statusFilter, setStatusFilter] = useState("all");
  const [exportProvider, setExportProvider] =
    useState<MarketplaceProvider>("ebay");
  const [composeOpen, setComposeOpen] = useState(false);
  const [ebayPublishOpen, setEbayPublishOpen] = useState(false);
  const [selectedConnectionId, setSelectedConnectionId] = useState(
    connections[0]?.id ?? ""
  );
  const [selectedInvIds, setSelectedInvIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
      drafts[conn.id] = found ? { ...found.limits } : { ...EMPTY_LISTING_LIMITS };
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
      setInfo("Listing limits saved.");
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
    setBusy(true);
    setError(null);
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
        setError(json.error || "Could not create draft listings.");
        return;
      }
      setComposeOpen(false);
      setSelectedInvIds(new Set());
      setInfo(
        `Created ${json.createdCount} draft listing(s)${json.skipped?.length ? ` (${json.skipped.length} skipped)` : ""}.`
      );
      await refreshListings();
    } finally {
      setBusy(false);
    }
  }

  async function handleListingAction(
    listingId: string,
    action: "publish" | "end"
  ) {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/listings/${listingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || `Failed to ${action} listing.`);
        return;
      }
      setInfo(
        action === "publish" ? "Listing published." : "Listing ended."
      );
      await refreshListings();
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
    setInfo(null);
    const providerLabel =
      exportProviderItems[exportProvider]?.replace(" CSV", "") ||
      exportProvider.toUpperCase();
    const status =
      limitStatuses.find((s) => s.provider === exportProvider) ?? null;
    let rows = visibleListings;
    let trimmedFrom: number | null = null;

    if (status && status.effectiveRemaining !== null) {
      if (status.effectiveRemaining <= 0) {
        setError(getListingLimitBlockMessage(status, providerLabel));
        return;
      }
      if (rows.length > status.effectiveRemaining) {
        trimmedFrom = rows.length;
        rows = rows.slice(0, status.effectiveRemaining);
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
        setError(json.error || `Could not record ${providerLabel} export.`);
        return;
      }
    }

    const { csv, filename } = exportListingsForProvider(
      exportProvider,
      rows.map((l) => ({
        sku: l.sku,
        title: l.title,
        card_name: l.inventory_item?.card_name ?? l.title,
        game_slug: l.inventory_item?.game_slug ?? "pokemon",
        set_name: l.inventory_item?.set_name ?? null,
        card_number: l.inventory_item?.card_number ?? null,
        rarity: null,
        finish: null,
        condition: l.inventory_item?.condition ?? "near_mint",
        language: "en",
        quantity: l.quantity,
        listing_price: Number(l.listing_price),
        estimated_market_value: null,
        currency: l.currency,
        description: l.inventory_item
          ? generateEbayListingDescription({
              sku: l.sku,
              cardName: l.inventory_item.card_name,
              gameSlug: l.inventory_item.game_slug,
              setName: l.inventory_item.set_name,
              cardNumber: l.inventory_item.card_number,
              condition: l.inventory_item.condition,
              quantity: l.quantity,
              listingPrice: Number(l.listing_price),
              currency: l.currency,
            })
          : l.title,
      }))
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
        trimmedFrom !== null
          ? `Exported ${rows.length} of ${trimmedFrom} listings to ${providerLabel} CSV. Your listing limit held back ${trimmedFrom - rows.length} listing${trimmedFrom - rows.length === 1 ? "" : "s"}.`
          : `Exported ${rows.length} listing${rows.length === 1 ? "" : "s"} to ${providerLabel} CSV.`
      );
    }
  }

  const visibleListings = listings.filter((l) =>
    statusFilter === "all" ? true : l.status === statusFilter
  );
  const exportProviderItems: Record<string, string> = {
    ebay: "eBay CSV",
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
  const connectionItems = Object.fromEntries(
    connections.map((c) => [
      c.id,
      `${c.provider.toUpperCase()} (${c.region}) — ${c.status}`,
    ])
  );
  const selectedConnection =
    connections.find((c) => c.id === selectedConnectionId) ?? null;
  const selectedLimitStatus = selectedConnection
    ? limitStatuses.find((s) => s.connectionId === selectedConnection.id) ?? null
    : null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Listings"
        description={`${businessName} · Compose, preview, publish, and export multichannel listings from centralized inventory.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Listings" },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              items={exportProviderItems}
              value={exportProvider}
              onValueChange={(v) => {
                if (v) setExportProvider(v as MarketplaceProvider);
              }}
            >
              <SelectTrigger className="h-9 w-36 text-xs" aria-label="Export provider">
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
              className="h-9"
              disabled={connections.length === 0}
              onClick={openLimitSettings}
            >
              <Gauge className="mr-1.5 h-3.5 w-3.5" />
              Listing Limits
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
            <Link href="/marketplaces" className="underline font-medium">
              Marketplaces
            </Link>{" "}
            before composing listings.
          </AlertDescription>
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

      {connections.length > 0 && (
        <Card className="shadow-xs">
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 pb-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Gauge className="h-4 w-4 text-primary" />
                Listing Limits
              </CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">
                Track how many listings you can send to each platform today,
                this week, and this month.
              </p>
            </div>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={openLimitSettings}
            >
              <Settings2 className="mr-1 h-3 w-3" />
              Edit limits
            </Button>
          </CardHeader>
          <CardContent>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {connections.map((conn) => {
                const status = limitStatuses.find(
                  (s) => s.connectionId === conn.id
                );
                const exhausted =
                  status !== undefined && status.effectiveRemaining === 0;
                return (
                  <div
                    key={conn.id}
                    className={`space-y-2.5 rounded-lg border p-3 ${
                      exhausted ? "border-destructive/40 bg-destructive/5" : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold uppercase">
                          {conn.provider.replace(/_/g, " ")}
                          <span className="ml-1 font-normal text-muted-foreground">
                            ({conn.region})
                          </span>
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {status?.accountLabel || `Status: ${conn.status}`}
                        </p>
                      </div>
                      <Badge
                        variant={exhausted ? "destructive" : "outline"}
                        className="shrink-0 text-[10px]"
                      >
                        {!status
                          ? "Loading"
                          : status.effectiveRemaining === null
                            ? "No limits"
                            : exhausted
                              ? "Limit reached"
                              : `${status.effectiveRemaining} left`}
                      </Badge>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(["day", "week", "month"] as const).map((window) => (
                        <div
                          key={window}
                          className="rounded-md border bg-muted/20 px-2 py-1.5"
                        >
                          <p className="text-[10px] capitalize text-muted-foreground">
                            {window}
                          </p>
                          <p className="text-[11px] font-medium tabular-nums">
                            {!status
                              ? "—"
                              : status.limits[window] === null
                                ? `${status.usage[window]} sent`
                                : `${status.usage[window]} / ${status.limits[window]}`}
                          </p>
                          <p className="text-[10px] text-muted-foreground">
                            {!status || status.limits[window] === null
                              ? "No limit"
                              : `${status.remaining[window]} left`}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="shadow-xs">
        <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">
            Marketplace Listings ({visibleListings.length})
          </CardTitle>
          <Select
            items={listingStatusItems}
            value={statusFilter}
            onValueChange={(v) => {
              if (v) setStatusFilter(v);
            }}
          >
            <SelectTrigger className="h-8 w-40 text-xs" aria-label="Filter listings by status">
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
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 border-y bg-muted/95 backdrop-blur text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">
                    Marketplace
                  </th>
                  <th className="px-3 py-2 text-left font-medium">SKU</th>
                  <th className="px-3 py-2 text-left font-medium">Title</th>
                  <th className="px-3 py-2 text-right font-medium">Price</th>
                  <th className="px-3 py-2 text-right font-medium">Qty</th>
                  <th className="px-3 py-2 text-left font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {visibleListings.length === 0 ? (
                  <TableEmptyRow
                    colSpan={7}
                    title="No listings yet"
                    description="Click Compose Listings to generate drafts from your available inventory."
                  />
                ) : (
                  visibleListings.map((l) => (
                    <tr key={l.id} className="hover:bg-muted/30">
                      <td className="px-3 py-2.5 text-xs uppercase font-medium">
                        {l.connection?.provider || "—"} ({l.connection?.region})
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs">{l.sku}</td>
                      <td className="px-3 py-2.5 text-xs">
                        <button
                          type="button"
                          className="text-left font-medium hover:underline"
                          onClick={() => {
                            setEditListing(l);
                            setEditTitle(l.title);
                            setEditPrice(String(l.listing_price));
                            setEditQty(String(l.quantity));
                          }}
                        >
                          {l.title}
                        </button>
                        {l.last_error && (
                          <p className="text-[11px] text-destructive">
                            {l.last_error}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-xs tabular-nums">
                        {l.currency} ${Number(l.listing_price).toFixed(2)}
                      </td>
                      <td className="px-3 py-2.5 text-right text-xs tabular-nums">
                        {l.quantity}
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge status={l.status} />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          {l.status !== "active" ? (
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={busy}
                              onClick={() => handleListingAction(l.id, "publish")}
                            >
                              <Send className="mr-1 h-3 w-3" />
                              Publish
                            </Button>
                          ) : (
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={busy}
                              onClick={() => handleListingAction(l.id, "end")}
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
                          >
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Compose Draft Listings Dialog */}
      <Dialog open={composeOpen} onOpenChange={setComposeOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Compose Marketplace Listings</DialogTitle>
            <DialogDescription>
              Select a marketplace channel and available inventory items. Titles
              are auto-generated within eBay&apos;s 80-character limit.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleComposeDrafts} className="space-y-4">
            <Select
              items={connectionItems}
              value={selectedConnectionId}
              onValueChange={(v) => {
                if (v) setSelectedConnectionId(v);
              }}
            >
              <SelectTrigger className="w-full h-9 text-xs">
                <SelectValue placeholder="Choose marketplace channel" />
              </SelectTrigger>
              <SelectContent>
                {connections.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.provider.toUpperCase()} ({c.region}) — {c.status}
                  </SelectItem>
                ))}
                              </SelectContent>
              </Select>

            {selectedLimitStatus &&
              selectedLimitStatus.effectiveRemaining !== null && (
                <p
                  className={`rounded-md border px-3 py-2 text-[11px] ${
                    selectedLimitStatus.effectiveRemaining === 0
                      ? "border-destructive/30 bg-destructive/10 text-destructive"
                      : "bg-muted/30 text-muted-foreground"
                  }`}
                >
                  {selectedLimitStatus.effectiveRemaining === 0
                    ? getListingLimitBlockMessage(
                        selectedLimitStatus,
                        selectedConnection?.provider.toUpperCase()
                      )
                    : `${selectedLimitStatus.effectiveRemaining} listing${selectedLimitStatus.effectiveRemaining === 1 ? "" : "s"} can still be sent to ${selectedConnection?.provider.toUpperCase() ?? "this platform"} in the current limit period.`}
                </p>
              )}

            <div className="max-h-64 overflow-y-auto rounded-md border divide-y">
              {inventoryItems.length === 0 ? (
                <p className="p-6 text-center text-xs text-muted-foreground">
                  No available in-stock inventory items found.
                </p>
              ) : (
                inventoryItems.map((inv) => {
                  const avail = Math.max(0, inv.quantity - inv.reserved_quantity);
                  return (
                    <label
                      key={inv.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-muted/40 cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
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
                        <span className="truncate">
                          <span className="font-medium">{inv.card_name}</span>{" "}
                          <span className="text-muted-foreground font-mono">
                            ({inv.sku})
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
                  busy || !selectedConnectionId || selectedInvIds.size === 0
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
      <Dialog open={limitsOpen} onOpenChange={setLimitsOpen}>
        <DialogContent className="sm:max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Gauge className="h-4 w-4 text-primary" />
              Listing Limits
            </DialogTitle>
            <DialogDescription>
              Set the maximum number of listings you can send to each platform
              per day, week, or month. Leave a field blank for no limit. Limits
              use UTC time and apply to direct publishing and CSV exports.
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
                    className="space-y-2 rounded-lg border p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold uppercase">
                          {conn.provider.replace(/_/g, " ")}{" "}
                          <span className="font-normal text-muted-foreground">
                            ({conn.region})
                          </span>
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {status?.accountLabel || `Status: ${conn.status}`}
                        </p>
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
          refreshListings();
        }}
      />
    </div>
  );
}
