"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  Gauge,
  Globe,
  Loader2,
  RefreshCw,
  Save,
  Store,
  Trash2,
  Unplug,
} from "lucide-react";
import {
  formatListingLimitsSummary,
  getListingLimitBlockMessage,
  hasListingLimits,
  parseListingLimits,
  type ListingLimitStatus,
  type ListingLimits,
} from "@/lib/marketplaces/listing-limits";
import { ListingLimitsFields } from "@/components/marketplaces/listing-limits-fields";
import type {
  MarketplaceConnectionRecord,
  MarketplaceDefinition,
} from "@/lib/marketplaces/types";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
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

interface MarketplaceIntegrationPanelProps {
  connection: MarketplaceConnectionRecord;
  definition?: MarketplaceDefinition;
  onBack: () => void;
  onConnectionChanged: () => Promise<void> | void;
}

const AUTH_LABELS: Record<string, string> = {
  oauth: "OAuth 2.0",
  api_key: "API key",
  csv_only: "CSV workflow",
};

const CAPABILITY_ROWS: Array<{
  key: keyof MarketplaceConnectionRecord["capabilities"];
  label: string;
}> = [
  { key: "catalogMatching", label: "Catalog matching" },
  { key: "productListing", label: "Live product publishing" },
  { key: "inventorySynchronization", label: "Inventory sync" },
  { key: "orderRetrieval", label: "Order retrieval" },
  { key: "priceUpdates", label: "Price updates" },
  { key: "csvExportFallback", label: "CSV export" },
];

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Never";
  return d.toLocaleString();
}

function statusBadgeVariant(
  status: MarketplaceConnectionRecord["status"]
): "default" | "destructive" | "secondary" | "outline" {
  if (status === "connected") return "default";
  if (status === "error") return "destructive";
  if (status === "csv_only") return "secondary";
  return "outline";
}

function formatStatus(status: string): string {
  return status.replace(/_/g, " ");
}

export function MarketplaceIntegrationPanel({
  connection: initialConnection,
  definition,
  onBack,
  onConnectionChanged,
}: MarketplaceIntegrationPanelProps) {
  const [connection, setConnection] = useState(initialConnection);
  const [accountIdentifier, setAccountIdentifier] = useState(
    initialConnection.account_identifier ?? ""
  );
  const [shopDomain, setShopDomain] = useState(
    initialConnection.shop_domain ?? ""
  );
  const [region, setRegion] = useState(
    initialConnection.region || definition?.defaultRegion || "US"
  );
  const [limits, setLimits] = useState<ListingLimits>(() =>
    parseListingLimits(initialConnection.settings)
  );
  const [limitStatus, setLimitStatus] = useState<ListingLimitStatus | null>(
    null
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);

  const providerName = definition?.name ?? connection.provider.replace(/_/g, " ");
  const regionOptions =
    definition?.supportedRegions && definition.supportedRegions.length > 0
      ? definition.supportedRegions
      : [
          {
            code: connection.region || "US",
            marketplaceId: connection.provider.toUpperCase(),
            currency: connection.currency || "USD",
            label: `${providerName} ${connection.region || "US"}`,
          },
        ];
  const regionItems = Object.fromEntries(
    regionOptions.map((r) => [r.code, r.label])
  );
  const capabilities = connection.capabilities ?? definition?.capabilities;
  const isCsvOnly =
    connection.status === "csv_only" ||
    capabilities?.authentication === "csv_only";
  const isDisconnected = connection.status === "disconnected";
  const setupUrl = definition?.dashboardUrl;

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
    fetch(`/api/listings/limits?connectionId=${initialConnection.id}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!cancelled && json) setLimitStatus(json.statuses?.[0] ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [initialConnection.id]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setBusy("save");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/marketplaces/${connection.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          region,
          account_identifier: accountIdentifier.trim() || null,
          shop_domain: shopDomain.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || `Could not save ${providerName} settings.`);
        return;
      }
      if (json.connection) setConnection(json.connection);
      setInfo(`${providerName} connection details saved.`);
      await onConnectionChanged();
    } catch {
      setError(`Network error while saving ${providerName} settings.`);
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
        setError(json.error || `Could not save ${providerName} listing limits.`);
        return;
      }
      if (json.connection) {
        setConnection(json.connection);
        setLimits(parseListingLimits(json.connection.settings));
      }
      await onConnectionChanged();
      await refreshLimitStatus();
      setInfo(`${providerName} listing limits saved.`);
    } catch {
      setError(`Network error while saving ${providerName} listing limits.`);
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
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setError(json.error || `Could not disconnect ${providerName}.`);
        return;
      }
      setConfirmDisconnectOpen(false);
      await onConnectionChanged();
      onBack();
    } catch {
      setError(`Network error while disconnecting ${providerName}.`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl border bg-card p-4 shadow-xs">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              onClick={onBack}
              aria-label="Back to all marketplaces"
              className="mt-0.5 shrink-0"
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <MarketplaceIcon provider={connection.provider} size="lg" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-lg font-semibold">
                  {connection.account_identifier ||
                    connection.shop_domain ||
                    providerName}
                </h2>
                <Badge
                  variant={statusBadgeVariant(connection.status)}
                  className="capitalize text-[10px]"
                >
                  {formatStatus(connection.status)}
                </Badge>
                {isCsvOnly && (
                  <Badge variant="outline" className="text-[10px]">
                    CSV Ready
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {providerName} integration · {region} · Last synced:{" "}
                {formatDateTime(connection.last_synced_at)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              nativeButton={false}
              render={
                <a
                  href={`/api/listings/export?provider=${connection.provider}`}
                />
              }
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              Export CSV
            </Button>
            {setupUrl && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                nativeButton={false}
                render={
                  <a href={setupUrl} target="_blank" rel="noreferrer" />
                }
              >
                <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                Open {providerName}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              onClick={() => setConfirmDisconnectOpen(true)}
            >
              <Unplug className="mr-1.5 h-3.5 w-3.5" />
              Disconnect
            </Button>
          </div>
        </div>
      </div>

      {connection.auth_error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle className="text-xs">Connection error</AlertTitle>
          <AlertDescription className="text-xs">
            {connection.auth_error}
          </AlertDescription>
        </Alert>
      )}
      {isDisconnected && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle className="text-xs">
            {providerName} is disconnected
          </AlertTitle>
          <AlertDescription className="text-xs">
            Your saved store details are kept. Go back to All Marketplaces and
            click Enable {providerName} to activate the channel again.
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

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="shadow-xs lg:col-span-2">
          <CardHeader className="border-b pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Store className="h-4 w-4 text-primary" />
              Store details
            </CardTitle>
            <CardDescription className="text-xs">
              These details identify the store on this channel. They are shown
              on your connection card and export records.
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-4">
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="mp-account" className="text-xs">
                    Store or account name
                  </Label>
                  <Input
                    id="mp-account"
                    className="h-9 text-xs"
                    placeholder={`e.g. ${providerName} Card Shop`}
                    value={accountIdentifier}
                    onChange={(e) => setAccountIdentifier(e.target.value)}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    A short name for your seller account.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mp-domain" className="text-xs">
                    Store URL or domain
                  </Label>
                  <div className="relative">
                    <Globe className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="mp-domain"
                      className="h-9 pl-8 text-xs"
                      placeholder="yourstore.com"
                      value={shopDomain}
                      onChange={(e) => setShopDomain(e.target.value)}
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    The storefront address used for this channel.
                  </p>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs">Region and currency</Label>
                  <Select
                    items={regionItems}
                    value={region}
                    onValueChange={(v) => v && setRegion(v)}
                  >
                    <SelectTrigger className="h-9 w-full text-xs">
                      <SelectValue>{regionItems[region] ?? region}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {regionOptions.map((r) => (
                        <SelectItem key={r.code} value={r.code}>
                          {r.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Connection type</Label>
                  <div className="flex h-9 items-center rounded-md border bg-muted/30 px-3 text-xs">
                    <Badge variant="secondary" className="mr-2 text-[10px]">
                      {AUTH_LABELS[capabilities?.authentication ?? ""] ??
                        capabilities?.authentication ??
                        "CSV"}
                    </Badge>
                    <span className="text-muted-foreground">
                      {isCsvOnly
                        ? "Approved CSV import and export"
                        : "Configuration saved in DeckLedger"}
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid gap-3 rounded-lg border bg-muted/20 p-3 text-xs sm:grid-cols-3">
                <div>
                  <span className="block text-[10px] uppercase tracking-wide text-muted-foreground">
                    Provider
                  </span>
                  <span className="font-medium">{providerName}</span>
                </div>
                <div>
                  <span className="block text-[10px] uppercase tracking-wide text-muted-foreground">
                    Account key
                  </span>
                  <span className="font-mono text-[11px] break-all">
                    {connection.account_key || `${connection.provider}:${connection.region.toLowerCase()}`}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] uppercase tracking-wide text-muted-foreground">
                    Last updated
                  </span>
                  <span className="font-medium">
                    {formatDateTime(connection.updated_at)}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
                <p className="text-[11px] text-muted-foreground">
                  Changes apply to this store connection only.
                </p>
                <Button type="submit" size="sm" disabled={busy !== null}>
                  {busy === "save" ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Save details
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card className="shadow-xs">
            <CardHeader className="border-b pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <RefreshCw className="h-4 w-4 text-primary" />
                Setup guide
              </CardTitle>
              <CardDescription className="text-xs">
                Move listings from DeckLedger into {providerName}.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 pt-4">
              <ol className="space-y-3">
                <li className="flex gap-2.5 text-xs">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                    1
                  </span>
                  <div>
                    <p className="font-medium">Add store details</p>
                    <p className="text-[11px] text-muted-foreground">
                      Name the account and add the storefront address.
                    </p>
                  </div>
                </li>
                <li className="flex gap-2.5 text-xs">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                    2
                  </span>
                  <div>
                    <p className="font-medium">Export your listings</p>
                    <p className="text-[11px] text-muted-foreground">
                      Download the {providerName} CSV with prices and stock.
                    </p>
                    <a
                      href={`/api/listings/export?provider=${connection.provider}`}
                      className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                    >
                      <Download className="h-3 w-3" />
                      Download {providerName} CSV
                    </a>
                  </div>
                </li>
                <li className="flex gap-2.5 text-xs">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                    3
                  </span>
                  <div>
                    <p className="font-medium">Import into {providerName}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {definition?.exportNotes ||
                        "Upload the CSV in the provider dashboard."}
                    </p>
                    {setupUrl && (
                      <a
                        href={setupUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Open {providerName} dashboard
                      </a>
                    )}
                  </div>
                </li>
              </ol>
            </CardContent>
          </Card>

          <Card className="shadow-xs">
            <CardHeader className="border-b pb-3">
              <CardTitle className="text-sm">Channel capabilities</CardTitle>
              <CardDescription className="text-xs">
                {connection.capabilities?.authentication === "csv_only"
                  ? "This channel uses a verified CSV workflow."
                  : definition?.apiNotes}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 pt-4">
              {capabilities &&
                CAPABILITY_ROWS.map(({ key, label }) => {
                  const enabled = Boolean(capabilities[key]);
                  return (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span
                        className={
                          enabled
                            ? "text-foreground"
                            : "text-muted-foreground"
                        }
                      >
                        {label}
                      </span>
                      {enabled ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <span className="text-[10px] text-muted-foreground">
                          Not included
                        </span>
                      )}
                    </div>
                  );
                })}
            </CardContent>
          </Card>
        </div>

        <Card className="shadow-xs lg:col-span-3">
          <CardHeader className="border-b pb-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Gauge className="h-4 w-4 text-primary" />
                  Listing limits
                </CardTitle>
                <CardDescription className="mt-1 text-xs">
                  Set the maximum number of listings you can send to{" "}
                  {providerName}. Leave a field blank for no limit. Limits apply
                  to publishing and CSV exports.
                </CardDescription>
              </div>
              <Badge
                variant={
                  hasListingLimits(limits) &&
                  limitStatus?.effectiveRemaining === 0
                    ? "destructive"
                    : "outline"
                }
                className="text-[10px]"
              >
                {!hasListingLimits(limits)
                  ? "No limits"
                  : limitStatus?.effectiveRemaining === 0
                    ? "Limit reached"
                    : limitStatus?.effectiveRemaining !== null &&
                        limitStatus?.effectiveRemaining !== undefined
                      ? `${limitStatus.effectiveRemaining} left`
                      : formatListingLimitsSummary(limits)}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            <form onSubmit={handleSaveLimits} className="space-y-4">
              <ListingLimitsFields
                limits={limits}
                onChange={setLimits}
                status={limitStatus}
                disabled={busy !== null}
                idPrefix={`mp-limits-${connection.id}`}
              />
              {limitStatus &&
                limitStatus.effectiveRemaining !== null &&
                limitStatus.blockedWindows.length > 0 && (
                  <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
                    {getListingLimitBlockMessage(limitStatus, providerName)}
                  </p>
                )}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
                <p className="text-[11px] text-muted-foreground">
                  Usage counts listings sent from DeckLedger, including direct
                  publishes and CSV exports. Windows use UTC time.
                </p>
                <Button type="submit" size="sm" disabled={busy !== null}>
                  {busy === "limits" ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Save listing limits
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <Dialog
        open={confirmDisconnectOpen}
        onOpenChange={setConfirmDisconnectOpen}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Trash2 className="h-4 w-4 text-destructive" />
              Disconnect {providerName}?
            </DialogTitle>
            <DialogDescription className="text-xs">
              This removes stored credentials for{" "}
              {connection.account_identifier ||
                connection.shop_domain ||
                providerName}
              . Your inventory and listings stay in DeckLedger.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setConfirmDisconnectOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={busy === "disconnect"}
              onClick={handleDisconnect}
            >
              {busy === "disconnect" && (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              )}
              Disconnect
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
