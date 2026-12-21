"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Gauge,
  Layers,
  Loader2,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Unplug,
  Zap,
} from "lucide-react";
import {
  EBAY_MARKETPLACES,
  getEbayMarketplaceInfo,
} from "@/lib/marketplaces/ebay";
import type {
  MarketplaceConnectionRecord,
  MarketplaceDefinition,
  MarketplaceProvider,
} from "@/lib/marketplaces/types";
import {
  formatListingLimitsSummary,
  hasListingLimits,
  parseListingLimits,
} from "@/lib/marketplaces/listing-limits";
import { EbaySettingsPanel } from "@/components/marketplaces/ebay-settings-panel";
import { ShopifySettingsPanel } from "@/components/marketplaces/shopify-settings-panel";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import { MarketplaceIntegrationPanel } from "@/components/marketplaces/marketplace-integration-panel";
import { PageHeader } from "@/components/shared/page-header";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

interface MarketplacesWorkspaceProps {
  initialConnections: MarketplaceConnectionRecord[];
  registry: readonly MarketplaceDefinition[];
  ebayOAuthReady: boolean;
  ebayEnvironment: "sandbox" | "production";
  shopifyOAuthReady: boolean;
  shopifyWebhookUrl: string;
  shopifyRedirectUri: string;
  businessName: string;
}

const STORE_PLATFORM_PROVIDERS: MarketplaceProvider[] = [
  "square",
  "wix",
  "woocommerce",
];

const AUTH_LABELS: Record<string, string> = {
  oauth: "OAuth 2.0",
  api_key: "API key",
  csv_only: "CSV workflow",
};

function formatSyncTime(iso: string | null | undefined): string {
  if (!iso) return "Never synced";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Never synced";
  return d.toLocaleString();
}

function formatConnectionStatus(
  status: MarketplaceConnectionRecord["status"]
): string {
  if (status === "csv_only") return "CSV Ready";
  if (status === "connected") return "Connected";
  if (status === "error") return "Error";
  return "Disconnected";
}

function statusVariant(
  status: MarketplaceConnectionRecord["status"]
): "default" | "destructive" | "secondary" | "outline" {
  if (status === "connected") return "default";
  if (status === "error") return "destructive";
  if (status === "csv_only") return "secondary";
  return "outline";
}

interface ChannelCardProps {
  definition: MarketplaceDefinition;
  connections: MarketplaceConnectionRecord[];
  busy: boolean;
  onEnable: (definition: MarketplaceDefinition) => void;
  onManage: (connection: MarketplaceConnectionRecord) => void;
}

function ChannelCard({
  definition,
  connections,
  busy,
  onEnable,
  onManage,
}: ChannelCardProps) {
  const connection = connections[0];
  const statusLabel = connection
    ? formatConnectionStatus(connection.status)
    : definition.capabilities.authentication === "csv_only"
      ? "CSV Ready"
      : "Available";

  return (
    <Card className="flex flex-col overflow-hidden shadow-xs transition-shadow hover:shadow-sm">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <MarketplaceIcon provider={definition.provider} size="lg" />
            <div className="min-w-0">
              <CardTitle className="truncate text-sm">
                {definition.name}
              </CardTitle>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {AUTH_LABELS[definition.capabilities.authentication] ??
                  definition.capabilities.authentication}
                {connections.length > 1 ? ` · ${connections.length} stores` : ""}
              </p>
            </div>
          </div>
          <Badge
            variant={
              connection ? statusVariant(connection.status) : "outline"
            }
            className="shrink-0 text-[10px] capitalize"
          >
            {statusLabel}
          </Badge>
        </div>
        <CardDescription className="pt-1 text-xs leading-relaxed">
          {definition.apiNotes}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col justify-between gap-4 pt-0">
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="outline" className="text-[10px]">
            {definition.defaultRegion} ·{" "}
            {definition.supportedRegions[0]?.currency ?? "USD"}
          </Badge>
          {connection?.account_identifier && (
            <Badge variant="secondary" className="max-w-full truncate text-[10px]">
              {connection.account_identifier}
            </Badge>
          )}
          {definition.capabilities.csvExportFallback && (
            <Badge variant="secondary" className="text-[10px]">
              CSV export
            </Badge>
          )}
          {connection &&
            hasListingLimits(parseListingLimits(connection.settings)) && (
              <Badge variant="outline" className="gap-1 text-[10px]">
                <Gauge className="h-3 w-3" />
                {formatListingLimitsSummary(
                  parseListingLimits(connection.settings)
                )}
              </Badge>
            )}
        </div>

        <div className="flex items-center gap-2">
          {connection ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="flex-1"
              onClick={() => onManage(connection)}
            >
              <Settings2 className="mr-1.5 h-3.5 w-3.5" />
              Configure
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              className="flex-1"
              disabled={busy}
              onClick={() => onEnable(definition)}
            >
              {busy ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Zap className="mr-1.5 h-3.5 w-3.5" />
              )}
              Enable {definition.name}
            </Button>
          )}
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            nativeButton={false}
            aria-label={`Export ${definition.name} CSV`}
            title={`Export ${definition.name} CSV`}
            render={
              <a
                href={`/api/listings/export?provider=${definition.provider}`}
                download
              />
            }
          >
            <Download className="h-3.5 w-3.5" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function MarketplacesWorkspace({
  initialConnections,
  registry,
  ebayOAuthReady,
  ebayEnvironment,
  shopifyOAuthReady,
  shopifyWebhookUrl,
  shopifyRedirectUri,
  businessName,
}: MarketplacesWorkspaceProps) {
  const [connections, setConnections] =
    useState<MarketplaceConnectionRecord[]>(initialConnections);
  const [selectedEbayRegion, setSelectedEbayRegion] = useState("US");
  const [shopifyDomainInput, setShopifyDomainInput] = useState("");
  const [managingConnectionId, setManagingConnectionId] = useState<
    string | null
  >(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const refreshConnections = useCallback(async () => {
    const res = await fetch("/api/marketplaces");
    if (res.ok) {
      const json = await res.json();
      setConnections(json.connections ?? []);
    }
  }, []);

  // Handle OAuth callback query params (?connected=ebay&connectionId=... or ?error=...)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    const connId = params.get("connectionId");
    const oauthErr = params.get("error");
    const detail = params.get("detail");
    if (!connected && !oauthErr) return;

    window.history.replaceState({}, "", "/marketplaces");
    let cancelled = false;
    Promise.resolve().then(async () => {
      if (cancelled) return;
      if (connected === "ebay") {
        await refreshConnections();
        if (cancelled) return;
        setInfo(
          "eBay account connected, OAuth tokens encrypted, and initial Business Policies synced."
        );
        if (connId) setManagingConnectionId(connId);
      } else if (connected === "shopify") {
        await refreshConnections();
        if (cancelled) return;
        setInfo(
          "Shopify store connected, OAuth access token encrypted, and store locations synced."
        );
        if (connId) setManagingConnectionId(connId);
      } else if (oauthErr) {
        const providerLabel = oauthErr.startsWith("shopify") ? "Shopify" : "eBay";
        setError(
          detail
            ? `${providerLabel} OAuth error (${oauthErr}): ${detail}`
            : `${providerLabel} OAuth error: ${oauthErr.replace(/_/g, " ")}`
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [refreshConnections]);

  async function handleRefreshConnection(conn: MarketplaceConnectionRecord) {
    setBusyId(conn.id);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/marketplaces/${conn.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "refresh_health" }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Connection health check failed.");
      } else {
        setInfo(
          json.tokenRefreshed
            ? "Connection verified and access token refreshed."
            : "Connection verified and healthy."
        );
      }
      await refreshConnections();
    } finally {
      setBusyId(null);
    }
  }

  async function handleDisconnect(conn: MarketplaceConnectionRecord) {
    setBusyId(conn.id);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/marketplaces/${conn.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disconnect" }),
      });
      if (!res.ok) {
        const j = await res.json();
        setError(j.error || "Could not disconnect account.");
        return;
      }
      setInfo(
        `Disconnected ${conn.account_identifier || conn.provider} and removed stored tokens.`
      );
      await refreshConnections();
    } finally {
      setBusyId(null);
    }
  }

  async function handleEnableAdapter(def: MarketplaceDefinition) {
    setBusyId(def.provider);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/marketplaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: def.provider,
          region: def.defaultRegion,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || `Could not enable ${def.name}.`);
        return;
      }
      await refreshConnections();
      if (json.connection?.id) {
        setManagingConnectionId(json.connection.id);
      } else {
        setInfo(
          `Enabled ${def.name} (${def.capabilities.authentication === "csv_only" ? "Approved CSV Workflow" : "Ready to Connect"}).`
        );
      }
    } finally {
      setBusyId(null);
    }
  }

  const managingConnection = managingConnectionId
    ? connections.find((c) => c.id === managingConnectionId) ?? null
    : null;

  if (managingConnection && managingConnection.provider === "ebay") {
    return (
      <EbaySettingsPanel
        connection={managingConnection}
        ebayOAuthReady={ebayOAuthReady}
        onBack={() => setManagingConnectionId(null)}
        onConnectionChanged={refreshConnections}
      />
    );
  }

  if (managingConnection && managingConnection.provider === "shopify") {
    return (
      <ShopifySettingsPanel
        connection={managingConnection}
        shopifyOAuthReady={shopifyOAuthReady}
        webhookUrl={shopifyWebhookUrl}
        onBack={() => setManagingConnectionId(null)}
        onConnectionChanged={refreshConnections}
      />
    );
  }

  if (managingConnection) {
    return (
      <MarketplaceIntegrationPanel
        key={managingConnection.id}
        connection={managingConnection}
        definition={registry.find(
          (r) => r.provider === managingConnection.provider
        )}
        onBack={() => setManagingConnectionId(null)}
        onConnectionChanged={refreshConnections}
      />
    );
  }

  const ebayConnections = connections.filter((c) => c.provider === "ebay");
  const shopifyConnections = connections.filter((c) => c.provider === "shopify");
  const storeDefs = registry.filter((r) =>
    STORE_PLATFORM_PROVIDERS.includes(r.provider)
  );
  const otherDefs = registry.filter(
    (r) =>
      r.provider !== "ebay" &&
      r.provider !== "shopify" &&
      !STORE_PLATFORM_PROVIDERS.includes(r.provider)
  );
  const activeConnections = connections.filter(
    (c) => c.status === "connected" || c.status === "csv_only"
  );
  const activeProviders = new Set(activeConnections.map((c) => c.provider));
  const csvReadyCount = registry.filter(
    (r) => r.capabilities.csvExportFallback
  ).length;
  const ebayRegionItems = Object.fromEntries(
    EBAY_MARKETPLACES.map((mp) => [mp.regionCode, mp.label])
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Marketplaces"
        description={`${businessName} · Connect sales channels, manage storefront integrations, and export listings with channel-ready CSV files.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Marketplaces" },
        ]}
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

      {/* Summary metrics */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="shadow-xs">
          <CardContent className="flex items-center gap-3 p-4">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Layers className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[11px] text-muted-foreground">
                Active channels
              </p>
              <p className="text-lg font-semibold tabular-nums">
                {activeProviders.size}
                <span className="text-xs font-normal text-muted-foreground">
                  {" "}
                  / {registry.length}
                </span>
              </p>
            </div>
          </CardContent>
        </Card>
        <Card className="shadow-xs">
          <CardContent className="flex items-center gap-3 p-4">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[11px] text-muted-foreground">
                Connected accounts
              </p>
              <p className="text-lg font-semibold tabular-nums">
                {activeConnections.length}
              </p>
            </div>
          </CardContent>
        </Card>
        <Card className="shadow-xs">
          <CardContent className="flex items-center gap-3 p-4">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400">
              <Download className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[11px] text-muted-foreground">
                CSV-ready channels
              </p>
              <p className="text-lg font-semibold tabular-nums">
                {csvReadyCount}
              </p>
            </div>
          </CardContent>
        </Card>
        <Card className="shadow-xs">
          <CardContent className="flex items-center gap-3 p-4">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <ExternalLink className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[11px] text-muted-foreground">eBay OAuth</p>
              <p className="text-sm font-semibold">
                {ebayOAuthReady ? "Ready" : "Setup needed"}
                <span className="ml-1.5 text-[10px] font-normal uppercase text-muted-foreground">
                  {ebayEnvironment}
                </span>
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Featured eBay Integration */}
      <Card className="overflow-hidden shadow-xs">
        <div className="border-b bg-gradient-to-r from-primary/10 via-card to-card p-4 sm:p-5">
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <MarketplaceIcon provider="ebay" size="lg" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle className="text-base">eBay</CardTitle>
                  <Badge
                    variant="outline"
                    className="uppercase text-[10px]"
                  >
                    {ebayEnvironment}
                  </Badge>
                  <Badge variant="secondary" className="text-[10px]">
                    OAuth 2.0
                  </Badge>
                  {ebayConnections.length > 0 && (
                    <Badge variant="outline" className="text-[10px]">
                      {ebayConnections.length}{" "}
                      {ebayConnections.length === 1 ? "account" : "accounts"}
                    </Badge>
                  )}
                </div>
                <CardDescription className="mt-1 max-w-2xl text-xs leading-relaxed">
                  Official OAuth 2.0, Account API Business Policies, reusable
                  Selling Profiles, Inventory API publishing, and Fulfillment
                  order sync.
                </CardDescription>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              nativeButton={false}
              className="shrink-0"
              render={
                <a href={"/api/listings/export?provider=ebay"} download />
              }
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              Export CSV
            </Button>
          </div>
        </div>

        <CardContent className="grid gap-5 p-4 sm:p-5 lg:grid-cols-5">
          <div className="space-y-3 lg:col-span-3">
            {!ebayOAuthReady && (
              <Alert>
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle className="text-xs">
                  eBay Developer Credentials Needed
                </AlertTitle>
                <AlertDescription className="text-[11px]">
                  Add <code className="font-mono">EBAY_CLIENT_ID</code>,{" "}
                  <code className="font-mono">EBAY_CLIENT_SECRET</code>,{" "}
                  <code className="font-mono">EBAY_RU_NAME</code>,{" "}
                  <code className="font-mono">EBAY_ENV=sandbox</code>, and{" "}
                  <code className="font-mono">MARKETPLACE_ENCRYPTION_KEY</code>{" "}
                  to <code className="font-mono">.env.local</code> to authorize
                  via eBay OAuth.
                </AlertDescription>
              </Alert>
            )}

            {ebayConnections.length > 0 ? (
              <div className="space-y-2.5">
                {ebayConnections.map((conn) => (
                  <div
                    key={conn.id}
                    className="space-y-3 rounded-lg border bg-card p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold">
                          {conn.account_identifier || `eBay (${conn.region})`}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          Region: {conn.region} · Last sync:{" "}
                          {formatSyncTime(conn.last_synced_at)}
                        </p>
                        {hasListingLimits(parseListingLimits(conn.settings)) && (
                          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                            <Gauge className="h-3 w-3" />
                            Limits:{" "}
                            {formatListingLimitsSummary(
                              parseListingLimits(conn.settings)
                            )}
                          </p>
                        )}
                        {(conn.enabled_marketplaces?.length ?? 0) > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {conn.enabled_marketplaces!.map((mp) => (
                              <Badge
                                key={mp}
                                variant="outline"
                                className="h-4 px-1.5 py-0 text-[9px]"
                              >
                                {mp}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </div>
                      <Badge
                        variant={statusVariant(conn.status)}
                        className="shrink-0 text-[10px] capitalize"
                      >
                        {formatConnectionStatus(conn.status)}
                      </Badge>
                    </div>

                    {(conn.auth_error || conn.last_error) && (
                      <p className="rounded bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
                        {conn.auth_error || conn.last_error}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="xs"
                        onClick={() => setManagingConnectionId(conn.id)}
                      >
                        <Settings2 className="mr-1 h-3 w-3" />
                        Manage Settings
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={busyId === conn.id}
                        onClick={() => handleRefreshConnection(conn)}
                      >
                        {busyId === conn.id ? (
                          <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                        ) : (
                          <RefreshCw className="mr-1 h-3 w-3" />
                        )}
                        Refresh
                      </Button>
                      {ebayOAuthReady && (
                        <Button
                          size="xs"
                          variant="outline"
                          nativeButton={false}
                          render={
                            <a
                              href={`/api/marketplaces/ebay/oauth/start?region=${conn.region}&connectionId=${conn.id}`}
                            />
                          }
                        >
                          <ExternalLink className="mr-1 h-3 w-3" />
                          Reconnect
                        </Button>
                      )}
                      {conn.status === "connected" && (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          className="text-destructive hover:text-destructive"
                          disabled={busyId === conn.id}
                          onClick={() => handleDisconnect(conn)}
                        >
                          <Unplug className="mr-1 h-3 w-3" />
                          Disconnect
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed bg-muted/20 p-4 text-xs text-muted-foreground">
                No eBay account is connected yet. Choose your marketplace and
                connect with OAuth to sync policies and orders.
              </div>
            )}

            <div className="flex flex-col gap-2 border-t pt-3 sm:flex-row sm:items-center">
              <Select
                items={ebayRegionItems}
                value={selectedEbayRegion}
                onValueChange={(v) => v && setSelectedEbayRegion(v)}
              >
                <SelectTrigger className="h-9 w-full text-xs sm:w-64">
                  <SelectValue>
                    {getEbayMarketplaceInfo(selectedEbayRegion).label}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {EBAY_MARKETPLACES.map((mp) => (
                    <SelectItem key={mp.regionCode} value={mp.regionCode}>
                      {mp.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {ebayOAuthReady ? (
                <Button
                  size="sm"
                  nativeButton={false}
                  render={
                    <a
                      href={`/api/marketplaces/ebay/oauth/start?region=${selectedEbayRegion}`}
                    />
                  }
                >
                  <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                  Connect eBay Account
                </Button>
              ) : (
                <Button type="button" size="sm" disabled>
                  <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                  Connect eBay Account
                </Button>
              )}
            </div>
          </div>

          <div className="space-y-3 rounded-lg border bg-muted/20 p-4 lg:col-span-2">
            <p className="text-xs font-semibold">Included with eBay</p>
            <ul className="space-y-2 text-xs text-muted-foreground">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                OAuth account connection and encrypted token refresh
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                Business Policy import and reusable Selling Profiles
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                Inventory API publishing with validation preview
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                Order sync, inventory locations, and Seller Hub CSV export
              </li>
            </ul>
            {ebayConnections.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="w-full"
                onClick={() => setManagingConnectionId(ebayConnections[0].id)}
              >
                <Settings2 className="mr-1.5 h-3.5 w-3.5" />
                Open Integration Settings
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Primary Shopify Store Integration Card */}
      <Card className="overflow-hidden shadow-xs">
        <CardHeader className="border-b bg-muted/20 pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <MarketplaceIcon provider="shopify" size="lg" />
              <div>
                <div className="flex items-center gap-2">
                  <CardTitle className="text-base">Shopify</CardTitle>
                  <Badge variant="outline" className="text-[10px]">
                    Admin GraphQL 2026-04
                  </Badge>
                  <Badge
                    variant={
                      shopifyConnections.some((c) => c.status === "connected")
                        ? "default"
                        : "secondary"
                    }
                    className="text-[10px]"
                  >
                    {shopifyConnections.some((c) => c.status === "connected")
                      ? `${shopifyConnections.filter((c) => c.status === "connected").length} Connected`
                      : "Not Connected"}
                  </Badge>
                </div>
                <CardDescription className="mt-0.5 text-xs">
                  Connect your Shopify store(s) via OAuth to publish TCG singles,
                  sync centralized DeckLedger stock, and import orders.
                </CardDescription>
              </div>
            </div>
            <Button
              type="button"
              size="xs"
              variant="outline"
              nativeButton={false}
              render={<a href="/api/listings/export?provider=shopify" download />}
            >
              <Download className="mr-1 h-3 w-3" />
              Shopify CSV
            </Button>
          </div>
        </CardHeader>

        <CardContent className="grid gap-4 p-4 lg:grid-cols-5">
          <div className="space-y-3 lg:col-span-3">
            {!shopifyOAuthReady && (
              <Alert>
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle className="text-xs">
                  Shopify App Credentials Needed
                </AlertTitle>
                <AlertDescription className="text-xs space-y-1">
                  <p>
                    Set <code>SHOPIFY_CLIENT_ID</code> and{" "}
                    <code>SHOPIFY_CLIENT_SECRET</code> in your Vercel / local
                    environment variables, and add this redirect URL in your
                    Shopify Partners App settings:
                  </p>
                  <p className="font-mono text-[11px] break-all">
                    {shopifyRedirectUri}
                  </p>
                </AlertDescription>
              </Alert>
            )}

            {shopifyConnections.length > 0 ? (
              <div className="space-y-2.5">
                {shopifyConnections.map((conn) => (
                  <div
                    key={conn.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">
                          {conn.account_identifier || conn.shop_domain || "Shopify Store"}
                        </span>
                        <Badge
                          variant={statusVariant(conn.status)}
                          className="text-[10px]"
                        >
                          {formatConnectionStatus(conn.status)}
                        </Badge>
                        {conn.currency && (
                          <Badge variant="outline" className="text-[10px]">
                            {conn.currency}
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {conn.shop_domain || "—"} · Last synced:{" "}
                        {formatSyncTime(conn.last_synced_at)}
                      </p>
                      {conn.auth_error && (
                        <p className="text-[11px] text-destructive">
                          {conn.auth_error}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="xs"
                        onClick={() => setManagingConnectionId(conn.id)}
                      >
                        <Settings2 className="mr-1 h-3 w-3" />
                        Manage Store
                      </Button>
                      {shopifyOAuthReady && conn.shop_domain && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          nativeButton={false}
                          render={
                            <a
                              href={`/api/marketplaces/shopify/oauth/start?shop=${encodeURIComponent(conn.shop_domain)}&connectionId=${conn.id}`}
                            />
                          }
                        >
                          <ExternalLink className="mr-1 h-3 w-3" />
                          Reconnect
                        </Button>
                      )}
                      {conn.status === "connected" && (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          className="text-destructive hover:text-destructive"
                          disabled={busyId === conn.id}
                          onClick={() => handleDisconnect(conn)}
                        >
                          <Unplug className="mr-1 h-3 w-3" />
                          Disconnect
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed bg-muted/20 p-4 text-xs text-muted-foreground">
                No Shopify store is connected yet. Enter your store domain below
                and authorize via Shopify OAuth.
              </div>
            )}

            <form
              action="/api/marketplaces/shopify/oauth/start"
              method="GET"
              className="flex flex-col gap-2 border-t pt-3 sm:flex-row sm:items-center"
              onSubmit={(e) => {
                if (!shopifyDomainInput.trim()) {
                  e.preventDefault();
                  setError(
                    "Enter your Shopify store domain (e.g. your-store.myshopify.com)."
                  );
                }
              }}
            >
              <Input
                name="shop"
                value={shopifyDomainInput}
                onChange={(e) => setShopifyDomainInput(e.target.value)}
                placeholder="your-store.myshopify.com"
                className="h-9 text-xs sm:w-64"
                disabled={!shopifyOAuthReady}
              />
              <Button
                type="submit"
                size="sm"
                disabled={!shopifyOAuthReady || !shopifyDomainInput.trim()}
              >
                <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                Connect Shopify Store
              </Button>
            </form>
          </div>

          <div className="space-y-3 rounded-lg border bg-muted/20 p-4 lg:col-span-2">
            <p className="text-xs font-semibold">Included with Shopify</p>
            <ul className="space-y-2 text-xs text-muted-foreground">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                Standalone SaaS OAuth with HMAC verification &amp; encrypted tokens
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                Publish &amp; update TCG products without duplicates (SKU/variant tracking)
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                Centralized stock sync by Shopify fulfillment location
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                Order import, cancellation restock &amp; HMAC-verified webhooks
              </li>
            </ul>
            {shopifyConnections.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="w-full"
                onClick={() => setManagingConnectionId(shopifyConnections[0].id)}
              >
                <Settings2 className="mr-1.5 h-3.5 w-3.5" />
                Open Shopify Settings
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Store platforms */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Online Store Platforms</h3>
            <p className="text-xs text-muted-foreground">
              Connect a storefront or download a channel-ready product CSV.
            </p>
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {storeDefs.map((def) => (
            <ChannelCard
              key={def.provider}
              definition={def}
              connections={connections.filter((c) => c.provider === def.provider)}
              busy={busyId === def.provider}
              onEnable={handleEnableAdapter}
              onManage={(conn) => setManagingConnectionId(conn.id)}
            />
          ))}
        </div>
      </section>

      {/* Marketplaces & specialty channels */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">
              Marketplaces &amp; Specialty Channels
            </h3>
            <p className="text-xs text-muted-foreground">
              Card marketplaces and specialty channels with CSV export.
            </p>
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {otherDefs.map((def) => (
            <ChannelCard
              key={def.provider}
              definition={def}
              connections={connections.filter((c) => c.provider === def.provider)}
              busy={busyId === def.provider}
              onEnable={handleEnableAdapter}
              onManage={(conn) => setManagingConnectionId(conn.id)}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
