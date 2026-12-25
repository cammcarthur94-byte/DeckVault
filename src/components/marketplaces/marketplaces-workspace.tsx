"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Gauge,
  Loader2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Stethoscope,
  Trash2,
  Unplug,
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
import { SquareSettingsPanel } from "@/components/marketplaces/square-settings-panel";
import { WhatnotSettingsPanel } from "@/components/marketplaces/whatnot-settings-panel";
import { WixSettingsPanel } from "@/components/marketplaces/wix-settings-panel";
import { WooCommerceSettingsPanel } from "@/components/marketplaces/woocommerce-settings-panel";
import { CardmarketSettingsPanel } from "@/components/marketplaces/cardmarket-settings-panel";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import { MarketplaceIntegrationPanel } from "@/components/marketplaces/marketplace-integration-panel";
import { MarketplaceManagementView } from "@/components/marketplaces/marketplace-management-view";
import {
  ConnectionStatusBadge,
  MarketplaceHealthBadge,
  formatFullDateTime,
  formatRelativeSync,
} from "@/components/marketplaces/connection-status-badge";
import { ConnectionDiagnosticsDialog } from "@/components/marketplaces/connection-diagnostics-dialog";
import { RemoveConnectionDialog } from "@/components/marketplaces/remove-connection-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { cn } from "@/lib/utils";

interface MarketplacesWorkspaceProps {
  initialConnections: MarketplaceConnectionRecord[];
  registry: readonly MarketplaceDefinition[];
  ebayOAuthReady: boolean;
  ebayEnvironment: "sandbox" | "production";
  shopifyOAuthReady: boolean;
  shopifyWebhookUrl: string;
  shopifyRedirectUri: string;
  shopifyPrivacyPolicyUrl: string;
  shopifyTermsOfServiceUrl: string;
  squareOAuthReady: boolean;
  squareEnvironment: "sandbox" | "production";
  squareRedirectUri: string;
  wixOAuthReady: boolean;
  wixRedirectUri: string;
  businessName: string;
}

type ChannelCategoryFilter = "all" | "direct" | "storefronts" | "marketplaces";
type ConnectionStatusFilter = "all" | "active" | "inactive";

const DIRECT_OAUTH_PROVIDERS: MarketplaceProvider[] = [
  "ebay",
  "shopify",
  "square",
  "wix",
  "woocommerce",
];
const STORE_PLATFORM_PROVIDERS: MarketplaceProvider[] = [];

const AUTH_LABELS: Record<string, string> = {
  oauth: "OAuth 2.0",
  api_key: "API key",
  csv_only: "CSV export",
};

const STATUS_SORT_ORDER: Record<MarketplaceConnectionRecord["status"], number> =
  {
    connected: 0,
    csv_only: 1,
    error: 2,
    disconnected: 3,
  };

function getConnectionDisplayName(
  conn: MarketplaceConnectionRecord,
  providerName: string
): string {
  if (conn.account_identifier) return conn.account_identifier;
  if (conn.shop_domain) return conn.shop_domain;
  if (conn.provider === "ebay") return `eBay (${conn.region})`;
  if (conn.provider === "shopify") return "Shopify Store";
  return `${providerName} (${conn.region})`;
}

function getReconnectHref(
  conn: MarketplaceConnectionRecord,
  ebayOAuthReady: boolean,
  shopifyOAuthReady: boolean,
  squareOAuthReady: boolean,
  wixOAuthReady: boolean
): string | null {
  if (conn.provider === "ebay" && ebayOAuthReady) {
    return `/api/marketplaces/ebay/oauth/start?region=${conn.region}&connectionId=${conn.id}`;
  }
  if (conn.provider === "shopify" && shopifyOAuthReady && conn.shop_domain) {
    return `/api/marketplaces/shopify/oauth/start?shop=${encodeURIComponent(conn.shop_domain)}&connectionId=${conn.id}`;
  }
  if (conn.provider === "square" && squareOAuthReady) {
    return `/api/marketplaces/square/oauth/start?region=${conn.region || "US"}&connectionId=${conn.id}`;
  }
  if (conn.provider === "wix" && wixOAuthReady) {
    return `/api/marketplaces/wix/oauth/start?connectionId=${conn.id}`;
  }
  if (conn.provider === "woocommerce" && conn.shop_domain) {
    return `/api/marketplaces/woocommerce/oauth/start?storeUrl=${encodeURIComponent(conn.shop_domain)}&connectionId=${conn.id}`;
  }
  return null;
}

interface ConnectionTileCardProps {
  connection: MarketplaceConnectionRecord;
  definition?: MarketplaceDefinition;
  busy: boolean;
  reconnectHref: string | null;
  onManage: () => void;
  onDiagnostics: () => void;
  onRefresh?: () => void;
  onDisconnect: () => void;
  onRequestRemove: () => void;
}

function ConnectionTileCard({
  connection,
  definition,
  busy,
  reconnectHref,
  onManage,
  onDiagnostics,
  onRefresh,
  onDisconnect,
  onRequestRemove,
}: ConnectionTileCardProps) {
  const providerName =
    definition?.name ?? connection.provider.replace(/_/g, " ");
  const displayName = getConnectionDisplayName(connection, providerName);
  const limits = parseListingLimits(connection.settings);
  const hasLimits = hasListingLimits(limits);
  const marketplaces = connection.enabled_marketplaces ?? [];
  const visibleMarketplaces = marketplaces.slice(0, 3);
  const hiddenMarketplaceCount = Math.max(
    0,
    marketplaces.length - visibleMarketplaces.length
  );
  const isInactive =
    connection.status === "disconnected" || connection.status === "error";
  const canRefresh =
    Boolean(onRefresh) &&
    (connection.provider === "ebay" ||
      connection.provider === "shopify" ||
      connection.provider === "square" ||
      connection.provider === "whatnot" ||
      connection.provider === "wix" ||
      connection.provider === "woocommerce") &&
    connection.status === "connected";
  const csvHref = `/api/listings/export?provider=${connection.provider}`;

  const missingEbayPolicies =
    connection.provider === "ebay" &&
    connection.status === "connected" &&
    (!connection.policies?.shippingPolicyId ||
      !connection.policies?.returnPolicyId ||
      !connection.policies?.paymentPolicyId);
  const missingShopifyLocation =
    connection.provider === "shopify" &&
    connection.status === "connected" &&
    !(
      typeof (connection.settings as Record<string, unknown> | null)
        ?.defaultLocationId === "string" &&
      Boolean(
        (connection.settings as Record<string, unknown> | null)
          ?.defaultLocationId
      )
    );
  const configRequired = missingEbayPolicies || missingShopifyLocation;

  const subtitle =
    connection.provider === "shopify" && connection.shop_domain
      ? connection.shop_domain
      : `${providerName} · Region ${connection.region || "US"}${connection.currency ? ` · ${connection.currency}` : ""}`;

  return (
    <div
      className={cn(
        "flex flex-col overflow-hidden rounded-xl bg-card shadow-xs transition-all",
        isInactive ? "bg-muted/15" : "hover:shadow-sm"
      )}
    >
      {/* Card Body */}
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <MarketplaceIcon
              provider={connection.provider}
              size="md"
              className={cn("mt-0.5", isInactive && "opacity-70")}
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onManage}
                  className="truncate text-left text-sm font-semibold text-foreground transition-colors hover:text-primary"
                >
                  {displayName}
                </button>
                {configRequired ? (
                  <MarketplaceHealthBadge healthStatus="configuration_required" />
                ) : connection.status === "error" ? (
                  <MarketplaceHealthBadge healthStatus="needs_attention" />
                ) : (
                  <ConnectionStatusBadge status={connection.status} />
                )}
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {subtitle}
              </p>
            </div>
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={busy}
              aria-label={`More actions for ${displayName}`}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              <MoreHorizontal className="h-4 w-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={onManage}>
                <Settings2 className="h-3.5 w-3.5" />
                Manage settings
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onDiagnostics}>
                <Stethoscope className="h-3.5 w-3.5" />
                Run diagnostics
              </DropdownMenuItem>
              {canRefresh && onRefresh && (
                <DropdownMenuItem onClick={onRefresh}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh connection
                </DropdownMenuItem>
              )}
              {reconnectHref && (
                <DropdownMenuItem render={<a href={reconnectHref} />}>
                  <ExternalLink className="h-3.5 w-3.5" />
                  Reconnect OAuth
                </DropdownMenuItem>
              )}
              <DropdownMenuItem render={<a href={csvHref} download />}>
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {connection.status === "connected" && (
                <DropdownMenuItem onClick={onDisconnect}>
                  <Unplug className="h-3.5 w-3.5" />
                  Disconnect
                </DropdownMenuItem>
              )}
              <DropdownMenuItem variant="destructive" onClick={onRequestRemove}>
                <Trash2 className="h-3.5 w-3.5" />
                Remove connection
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Metadata chips */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          {connection.provider === "ebay" && connection.environment && (
            <Badge
              variant="outline"
              className="h-5 px-1.5 text-[10px] font-medium uppercase tracking-wide"
            >
              {connection.environment}
            </Badge>
          )}
          {connection.provider === "shopify" && connection.currency && (
            <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
              {connection.currency}
            </Badge>
          )}
          {visibleMarketplaces.map((mp) => (
            <Badge
              key={mp}
              variant="secondary"
              className="h-5 px-1.5 text-[10px] font-normal"
            >
              {mp}
            </Badge>
          ))}
          {hiddenMarketplaceCount > 0 && (
            <Badge
              variant="outline"
              className="h-5 px-1.5 text-[10px] font-normal text-muted-foreground"
              title={marketplaces.slice(3).join(", ")}
            >
              +{hiddenMarketplaceCount}
            </Badge>
          )}
          {hasLimits && (
            <Badge variant="outline" className="h-5 gap-1 px-1.5 text-[10px]">
              <Gauge className="h-2.5 w-2.5" />
              {formatListingLimitsSummary(limits)}
            </Badge>
          )}
        </div>

        {(connection.auth_error || connection.last_error) && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="line-clamp-2">
              {connection.auth_error || connection.last_error}
            </span>
          </div>
        )}
      </div>

      {/* Card Footer */}
      <div className="flex items-center justify-between gap-2 border-t bg-muted/20 px-4 py-2.5">
        <span
          className="truncate text-[11px] text-muted-foreground"
          title={`Last synced: ${formatFullDateTime(connection.last_synced_at)}`}
        >
          {formatRelativeSync(connection.last_synced_at)}
        </span>

        <div className="flex shrink-0 items-center gap-1.5">
          {isInactive && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={onRequestRemove}
              className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="mr-1 h-3 w-3" />
              Remove
            </Button>
          )}

          {canRefresh && onRefresh && (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={busy}
              onClick={onRefresh}
              aria-label={`Refresh ${displayName}`}
              title="Refresh connection"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
            </Button>
          )}

          {isInactive && reconnectHref ? (
            <Button
              size="xs"
              nativeButton={false}
              render={<a href={reconnectHref} />}
            >
              <ExternalLink className="mr-1 h-3 w-3" />
              Reconnect
            </Button>
          ) : null}

          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={onDiagnostics}
            title="Run connection diagnostics"
          >
            <Stethoscope className="mr-1 h-3 w-3" />
            Diagnose
          </Button>

          <Button
            type="button"
            size="xs"
            variant={isInactive && reconnectHref ? "outline" : "default"}
            onClick={onManage}
          >
            <Settings2 className="mr-1 h-3 w-3" />
            Manage
          </Button>
        </div>
      </div>
    </div>
  );
}

interface DirectoryChannelCardProps {
  definition: MarketplaceDefinition;
  connections: MarketplaceConnectionRecord[];
  busy: boolean;
  onAction: () => void;
  onManageExisting?: (conn: MarketplaceConnectionRecord) => void;
}

function DirectoryChannelCard({
  definition,
  connections,
  busy,
  onAction,
  onManageExisting,
}: DirectoryChannelCardProps) {
  const isDirectOAuth = DIRECT_OAUTH_PROVIDERS.includes(definition.provider);
  const existingConn = connections[0];
  const connectedCount = connections.filter(
    (c) => c.status === "connected" || c.status === "csv_only"
  ).length;

  return (
    <div className="flex flex-col justify-between rounded-xl bg-card p-4 shadow-xs transition-all hover:shadow-sm">
      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <MarketplaceIcon provider={definition.provider} size="md" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">
                {definition.name}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {definition.directorySubtitle ??
                  AUTH_LABELS[definition.capabilities.authentication] ??
                  definition.capabilities.authentication}
              </p>
            </div>
          </div>
          {connectedCount > 0 ? (
            <Badge
              variant="secondary"
              className="shrink-0 bg-emerald-500/10 text-[10px] font-medium text-emerald-700 dark:text-emerald-300"
            >
              {connectedCount > 1 ? `${connectedCount} active` : "Active"}
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className="shrink-0 text-[10px] font-normal text-muted-foreground"
            >
              {isDirectOAuth ? "Live Sync" : "CSV Ready"}
            </Badge>
          )}
        </div>

        <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
          {definition.apiNotes}
        </p>
      </div>

      <div className="mt-4 flex items-center gap-1.5 pt-2">
        {!isDirectOAuth && existingConn && onManageExisting ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="flex-1"
            onClick={() => onManageExisting(existingConn)}
          >
            <Settings2 className="mr-1.5 h-3.5 w-3.5" />
            Manage
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant={isDirectOAuth && connectedCount === 0 ? "default" : "outline"}
            className="flex-1"
            disabled={busy}
            onClick={onAction}
          >
            {busy ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="mr-1.5 h-3.5 w-3.5" />
            )}
            {isDirectOAuth
              ? connectedCount > 0
                ? "Add Account"
                : "Connect"
              : "Add Channel"}
          </Button>
        )}

        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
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
    </div>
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
  shopifyPrivacyPolicyUrl,
  shopifyTermsOfServiceUrl,
  squareOAuthReady,
  squareEnvironment,
  squareRedirectUri,
  wixOAuthReady,
  wixRedirectUri,
  businessName,
}: MarketplacesWorkspaceProps) {
  const router = useRouter();
  const [connections, setConnections] =
    useState<MarketplaceConnectionRecord[]>(initialConnections);
  const [diagnosticsTarget, setDiagnosticsTarget] =
    useState<MarketplaceConnectionRecord | null>(null);
  const [selectedEbayRegion, setSelectedEbayRegion] = useState("US");
  const [shopifyDomainInput, setShopifyDomainInput] = useState("");
  const [squareTokenInput, setSquareTokenInput] = useState("");
  const [squareConnectingToken, setSquareConnectingToken] = useState(false);
  const [squareModalError, setSquareModalError] = useState<string | null>(null);
  const [whatnotTokenInput, setWhatnotTokenInput] = useState("");
  const [whatnotLabelInput, setWhatnotLabelInput] = useState("");
  const [whatnotConnecting, setWhatnotConnecting] = useState(false);
  const [whatnotModalError, setWhatnotModalError] = useState<string | null>(
    null
  );
  const [wixApiKeyInput, setWixApiKeyInput] = useState("");
  const [wixSiteIdInput, setWixSiteIdInput] = useState("");
  const [wixLabelInput, setWixLabelInput] = useState("");
  const [wixCurrencyInput, setWixCurrencyInput] = useState("CAD");
  const [wixConnecting, setWixConnecting] = useState(false);
  const [wixModalError, setWixModalError] = useState<string | null>(null);
  const [wooStoreUrlInput, setWooStoreUrlInput] = useState("");
  const [wooCkInput, setWooCkInput] = useState("");
  const [wooCsInput, setWooCsInput] = useState("");
  const [wooCurrencyInput, setWooCurrencyInput] = useState("CAD");
  const [wooConnecting, setWooConnecting] = useState(false);
  const [wooModalError, setWooModalError] = useState<string | null>(null);
  const [connectModal, setConnectModal] = useState<
    "ebay" | "shopify" | "square" | "whatnot" | "wix" | "woocommerce" | null
  >(null);
  const [managingConnectionId, setManagingConnectionId] = useState<
    string | null
  >(null);
  const [connectionFilter, setConnectionFilter] =
    useState<ConnectionStatusFilter>("all");
  const [channelCategory, setChannelCategory] =
    useState<ChannelCategoryFilter>("all");
  const [channelSearch, setChannelSearch] = useState("");
  const [removeTarget, setRemoveTarget] =
    useState<MarketplaceConnectionRecord | null>(null);
  const [removing, setRemoving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const registryByProvider = useMemo(() => {
    const map = new Map<MarketplaceProvider, MarketplaceDefinition>();
    for (const def of registry) map.set(def.provider, def);
    return map;
  }, [registry]);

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
      } else if (connected === "square") {
        await refreshConnections();
        if (cancelled) return;
        setInfo(
          "Square account connected, OAuth tokens encrypted, and locations synced."
        );
        if (connId) setManagingConnectionId(connId);
      } else if (connected === "wix") {
        await refreshConnections();
        if (cancelled) return;
        setInfo(
          "Wix store connected via OAuth 2.0 and tokens encrypted."
        );
        if (connId) setManagingConnectionId(connId);
      } else if (connected === "woocommerce") {
        await refreshConnections();
        if (cancelled) return;
        setInfo(
          "WooCommerce store connected and REST API keys encrypted."
        );
        if (connId) setManagingConnectionId(connId);
      } else if (oauthErr) {
        const providerLabel = oauthErr.startsWith("shopify")
          ? "Shopify"
          : oauthErr.startsWith("square")
            ? "Square"
            : oauthErr.startsWith("wix")
              ? "Wix"
              : "eBay";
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
      if (conn.provider === "shopify") {
        const res = await fetch("/api/marketplaces/shopify/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ connectionId: conn.id, action: "health" }),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) {
          setError(json.error || "Shopify connection check failed.");
        } else {
          setInfo("Shopify connection verified and healthy.");
        }
      } else if (conn.provider === "square") {
        const res = await fetch("/api/marketplaces/square/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ connectionId: conn.id, syncType: "metadata" }),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) {
          setError(json.error || "Square connection check failed.");
        } else {
          setInfo("Square connection verified and locations refreshed.");
        }
      } else if (conn.provider === "whatnot") {
        const res = await fetch("/api/marketplaces/whatnot/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ connectionId: conn.id, syncType: "health" }),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) {
          setError(json.error || "Whatnot connection check failed.");
        } else {
          setInfo("Whatnot Seller API connection verified and healthy.");
        }
      } else if (conn.provider === "wix") {
        const res = await fetch("/api/marketplaces/wix/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ connectionId: conn.id, syncType: "health" }),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) {
          setError(json.error || "Wix connection check failed.");
        } else {
          setInfo("Wix Stores API connection verified and healthy.");
        }
      } else if (conn.provider === "woocommerce") {
        const res = await fetch("/api/marketplaces/woocommerce/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ connectionId: conn.id, syncType: "health" }),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) {
          setError(json.error || "WooCommerce connection check failed.");
        } else {
          setInfo("WooCommerce REST API v3 connection verified and healthy.");
        }
      } else {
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
      const def = registryByProvider.get(conn.provider);
      const label = getConnectionDisplayName(
        conn,
        def?.name ?? conn.provider.replace(/_/g, " ")
      );
      setInfo(`Disconnected ${label} and removed stored tokens.`);
      await refreshConnections();
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmRemove() {
    if (!removeTarget) return;
    setRemoving(true);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/marketplaces/${removeTarget.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j.error || "Could not remove connection.");
        return;
      }
      const def = registryByProvider.get(removeTarget.provider);
      const label = getConnectionDisplayName(
        removeTarget,
        def?.name ?? removeTarget.provider.replace(/_/g, " ")
      );
      setRemoveTarget(null);
      setInfo(`Removed ${label} from DeckLedger.`);
      await refreshConnections();
    } finally {
      setRemoving(false);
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
          `Added ${def.name} (${def.capabilities.authentication === "csv_only" ? "CSV workflow" : "Ready to connect"}).`
        );
      }
    } finally {
      setBusyId(null);
    }
  }

  const managingConnection = managingConnectionId
    ? connections.find((c) => c.id === managingConnectionId) ?? null
    : null;

  if (managingConnection) {
    const definition = registryByProvider.get(managingConnection.provider);
    let settingsContent: ReactNode = null;
    switch (managingConnection.provider) {
      case "ebay":
        settingsContent = (
          <EbaySettingsPanel
            connection={managingConnection}
            ebayOAuthReady={ebayOAuthReady}
            onBack={() => setManagingConnectionId(null)}
            onConnectionChanged={refreshConnections}
          />
        );
        break;
      case "shopify":
        settingsContent = (
          <ShopifySettingsPanel
            connection={managingConnection}
            shopifyOAuthReady={shopifyOAuthReady}
            webhookUrl={shopifyWebhookUrl}
            privacyPolicyUrl={shopifyPrivacyPolicyUrl}
            termsOfServiceUrl={shopifyTermsOfServiceUrl}
            onBack={() => setManagingConnectionId(null)}
            onConnectionChanged={refreshConnections}
          />
        );
        break;
      case "square":
        settingsContent = (
          <SquareSettingsPanel
            connection={managingConnection}
            squareOAuthReady={squareOAuthReady}
            squareRedirectUri={squareRedirectUri}
            onBack={() => setManagingConnectionId(null)}
            onConnectionChanged={refreshConnections}
          />
        );
        break;
      case "whatnot":
        settingsContent = (
          <WhatnotSettingsPanel
            connection={managingConnection}
            onBack={() => setManagingConnectionId(null)}
            onConnectionChanged={refreshConnections}
          />
        );
        break;
      case "wix":
        settingsContent = (
          <WixSettingsPanel
            connection={managingConnection}
            onBack={() => setManagingConnectionId(null)}
            onConnectionChanged={refreshConnections}
          />
        );
        break;
      case "woocommerce":
        settingsContent = (
          <WooCommerceSettingsPanel
            connection={managingConnection}
            onBack={() => setManagingConnectionId(null)}
            onConnectionChanged={refreshConnections}
          />
        );
        break;
      case "cardmarket":
        settingsContent = (
          <CardmarketSettingsPanel
            connection={managingConnection}
            onBack={() => setManagingConnectionId(null)}
            onConnectionChanged={refreshConnections}
          />
        );
        break;
      default:
        settingsContent = (
          <MarketplaceIntegrationPanel
            key={managingConnection.id}
            connection={managingConnection}
            definition={definition}
            onBack={() => setManagingConnectionId(null)}
            onConnectionChanged={refreshConnections}
          />
        );
    }
    return (
      <MarketplaceManagementView
        key={managingConnection.id}
        connection={managingConnection}
        definition={definition}
        settingsContent={settingsContent}
        onBack={() => setManagingConnectionId(null)}
        onConnectionChanged={refreshConnections}
      />
    );
  }

  const sortedConnections = [...connections].sort((a, b) => {
    const orderDiff =
      (STATUS_SORT_ORDER[a.status] ?? 9) - (STATUS_SORT_ORDER[b.status] ?? 9);
    if (orderDiff !== 0) return orderDiff;
    return a.provider.localeCompare(b.provider);
  });

  const activeCount = connections.filter(
    (c) => c.status === "connected" || c.status === "csv_only"
  ).length;
  const inactiveCount = connections.length - activeCount;

  const filteredConnections = sortedConnections.filter((c) => {
    if (connectionFilter === "active") {
      return c.status === "connected" || c.status === "csv_only";
    }
    if (connectionFilter === "inactive") {
      return c.status === "disconnected" || c.status === "error";
    }
    return true;
  });

  const orderedRegistry = [
    ...registry.filter((r) => DIRECT_OAUTH_PROVIDERS.includes(r.provider)),
    ...registry.filter((r) => STORE_PLATFORM_PROVIDERS.includes(r.provider)),
    ...registry.filter(
      (r) =>
        !DIRECT_OAUTH_PROVIDERS.includes(r.provider) &&
        !STORE_PLATFORM_PROVIDERS.includes(r.provider)
    ),
  ];

  const q = channelSearch.trim().toLowerCase();
  const visibleChannels = orderedRegistry.filter((def) => {
    if (
      channelCategory === "direct" &&
      !DIRECT_OAUTH_PROVIDERS.includes(def.provider)
    ) {
      return false;
    }
    if (
      channelCategory === "storefronts" &&
      !STORE_PLATFORM_PROVIDERS.includes(def.provider)
    ) {
      return false;
    }
    if (
      channelCategory === "marketplaces" &&
      (DIRECT_OAUTH_PROVIDERS.includes(def.provider) ||
        STORE_PLATFORM_PROVIDERS.includes(def.provider))
    ) {
      return false;
    }
    if (!q) return true;
    return (
      def.name.toLowerCase().includes(q) ||
      def.apiNotes.toLowerCase().includes(q) ||
      def.provider.toLowerCase().includes(q)
    );
  });

  const ebayRegionItems = Object.fromEntries(
    EBAY_MARKETPLACES.map((mp) => [mp.regionCode, mp.label])
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Marketplaces"
        description={`${businessName} · Manage connected accounts, storefronts, and CSV export channels.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Marketplaces" },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {activeCount} active
            </span>
            {inactiveCount > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border bg-muted/60 px-2.5 py-1 text-xs font-medium text-muted-foreground">
                <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/50" />
                {inactiveCount} disconnected
              </span>
            )}

            <DropdownMenu>
              <DropdownMenuTrigger className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground shadow-2xs transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Plus className="h-3.5 w-3.5" />
                Connect Account
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem onClick={() => setConnectModal("ebay")}>
                  <MarketplaceIcon provider="ebay" size="sm" className="h-5 w-5 rounded" />
                  Connect eBay Account
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setConnectModal("shopify")}>
                  <MarketplaceIcon provider="shopify" size="sm" className="h-5 w-5 rounded" />
                  Connect Shopify Store
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setConnectModal("square")}>
                  <MarketplaceIcon provider="square" size="sm" className="h-5 w-5 rounded" />
                  Connect Square Account
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setConnectModal("whatnot")}>
                  <MarketplaceIcon provider="whatnot" size="sm" className="h-5 w-5 rounded" />
                  Connect Whatnot Seller
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setConnectModal("wix")}>
                  <MarketplaceIcon provider="wix" size="sm" className="h-5 w-5 rounded" />
                  Connect Wix Store
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setConnectModal("woocommerce")}>
                  <MarketplaceIcon provider="woocommerce" size="sm" className="h-5 w-5 rounded" />
                  Connect WooCommerce Store
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        }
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

      {/* 1. Your Connections */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold">Your Connections</h3>
            <Badge variant="secondary" className="text-[10px] tabular-nums">
              {connections.length}
            </Badge>
          </div>

          {activeCount > 0 && inactiveCount > 0 && (
            <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs">
              {(
                [
                  { id: "all", label: `All (${connections.length})` },
                  { id: "active", label: `Active (${activeCount})` },
                  { id: "inactive", label: `Disconnected (${inactiveCount})` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setConnectionFilter(opt.id)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors",
                    connectionFilter === opt.id
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {filteredConnections.length > 0 ? (
          <div className="grid gap-3 md:grid-cols-2">
            {filteredConnections.map((conn) => (
              <ConnectionTileCard
                key={conn.id}
                connection={conn}
                definition={registryByProvider.get(conn.provider)}
                busy={busyId === conn.id}
                reconnectHref={getReconnectHref(
                  conn,
                  ebayOAuthReady,
                  shopifyOAuthReady,
                  squareOAuthReady,
                  wixOAuthReady
                )}
                onManage={() => setManagingConnectionId(conn.id)}
                onDiagnostics={() => setDiagnosticsTarget(conn)}
                onRefresh={() => handleRefreshConnection(conn)}
                onDisconnect={() => handleDisconnect(conn)}
                onRequestRemove={() => setRemoveTarget(conn)}
              />
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-muted/20 px-4 py-8 text-center">
            <p className="text-sm font-medium text-foreground">
              No connections yet
            </p>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              Connect an eBay account or Shopify store for live sync, or add a
              CSV export channel from the directory below.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => setConnectModal("ebay")}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                Connect eBay
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setConnectModal("shopify")}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                Connect Shopify
              </Button>
            </div>
          </div>
        )}
      </section>

      {/* 2. Channel Directory */}
      <section className="space-y-2.5 pt-1">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h3 className="text-sm font-semibold">Channel Directory</h3>
            <p className="text-xs text-muted-foreground">
              Connect a live OAuth storefront or enable a channel-ready CSV
              export.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-52">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={channelSearch}
                onChange={(e) => setChannelSearch(e.target.value)}
                placeholder="Search channels..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "direct", label: "Direct Sync" },
                  { id: "storefronts", label: "Stores" },
                  { id: "marketplaces", label: "Marketplaces" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setChannelCategory(opt.id)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors",
                    channelCategory === opt.id
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {visibleChannels.length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visibleChannels.map((def) => (
              <DirectoryChannelCard
                key={def.provider}
                definition={def}
                connections={connections.filter(
                  (c) => c.provider === def.provider
                )}
                busy={busyId === def.provider}
                onAction={() => {
                  if (def.provider === "ebay") {
                    setConnectModal("ebay");
                  } else if (def.provider === "shopify") {
                    setConnectModal("shopify");
                  } else if (def.provider === "square") {
                    setConnectModal("square");
                  } else if (def.provider === "whatnot") {
                    setConnectModal("whatnot");
                  } else if (def.provider === "wix") {
                    setConnectModal("wix");
                  } else if (def.provider === "woocommerce") {
                    setConnectModal("woocommerce");
                  } else {
                    void handleEnableAdapter(def);
                  }
                }}
                onManageExisting={(conn) => setManagingConnectionId(conn.id)}
              />
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed bg-muted/20 px-4 py-8 text-center">
            <p className="text-sm font-medium text-foreground">No channels match</p>
            <p className="max-w-md text-xs text-muted-foreground">
              No channels match &ldquo;{channelSearch}&rdquo;. Clear the search
              or pick another category.
            </p>
            {channelSearch.trim() !== "" && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setChannelSearch("")}
              >
                Clear search
              </Button>
            )}
          </div>
        )}
      </section>

      {/* Connect eBay Dialog */}
      <ConnectionDiagnosticsDialog
        connectionId={diagnosticsTarget?.id ?? null}
        connectionName={
          diagnosticsTarget
            ? getConnectionDisplayName(
                diagnosticsTarget,
                registryByProvider.get(diagnosticsTarget.provider)?.name ??
                  diagnosticsTarget.provider
              )
            : ""
        }
        open={Boolean(diagnosticsTarget)}
        onOpenChange={(open) => {
          if (!open) setDiagnosticsTarget(null);
        }}
        onRepaired={() => {
          void refreshConnections();
        }}
      />

      <Dialog
        open={connectModal === "ebay"}
        onOpenChange={(open) => !open && setConnectModal(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <MarketplaceIcon provider="ebay" size="md" />
              <div>
                <DialogTitle className="flex items-center gap-2 text-base">
                  Connect eBay Account
                  <Badge variant="outline" className="text-[10px] uppercase">
                    {ebayEnvironment}
                  </Badge>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Authorize via eBay OAuth 2.0 to sync policies, profiles,
                  inventory, and orders.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {!ebayOAuthReady ? (
            <Alert>
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle className="text-xs">
                eBay OAuth credentials needed
              </AlertTitle>
              <AlertDescription className="text-[11px]">
                Add <code className="font-mono">EBAY_CLIENT_ID</code>,{" "}
                <code className="font-mono">EBAY_CLIENT_SECRET</code>,{" "}
                <code className="font-mono">EBAY_RU_NAME</code>, and{" "}
                <code className="font-mono">MARKETPLACE_ENCRYPTION_KEY</code> to
                your environment variables.
              </AlertDescription>
            </Alert>
          ) : (
            <div className="space-y-2 py-1">
              <Label className="text-xs">Primary eBay Marketplace</Label>
              <Select
                items={ebayRegionItems}
                value={selectedEbayRegion}
                onValueChange={(v) => v && setSelectedEbayRegion(v)}
              >
                <SelectTrigger className="h-9 w-full text-xs">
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
              <p className="text-[11px] text-muted-foreground">
                You can enable additional regional marketplaces after
                connecting.
              </p>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setConnectModal(null)}
            >
              Cancel
            </Button>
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
                Continue to eBay
              </Button>
            ) : (
              <Button type="button" size="sm" disabled>
                Continue to eBay
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Connect Shopify Dialog */}
      <Dialog
        open={connectModal === "shopify"}
        onOpenChange={(open) => !open && setConnectModal(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <MarketplaceIcon provider="shopify" size="md" />
              <div>
                <DialogTitle className="text-base">
                  Connect Shopify Store
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Authorize via Shopify OAuth to publish TCG singles, sync
                  stock, and import orders.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {!shopifyOAuthReady ? (
            <Alert>
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle className="text-xs">
                Shopify credentials needed
              </AlertTitle>
              <AlertDescription className="space-y-1 text-[11px]">
                <p>
                  Set <code className="font-mono">SHOPIFY_CLIENT_ID</code> and{" "}
                  <code className="font-mono">SHOPIFY_CLIENT_SECRET</code> and
                  add this redirect URI:
                </p>
                <p className="break-all font-mono text-[10px]">
                  {shopifyRedirectUri}
                </p>
              </AlertDescription>
            </Alert>
          ) : (
            <form
              id="connect-shopify-form"
              action="/api/marketplaces/shopify/oauth/start"
              method="GET"
              className="space-y-2 py-1"
              onSubmit={(e) => {
                if (!shopifyDomainInput.trim()) {
                  e.preventDefault();
                  setError(
                    "Enter your Shopify store domain (e.g. your-store.myshopify.com)."
                  );
                }
              }}
            >
              <Label htmlFor="shopify-domain-input" className="text-xs">
                Shopify Store Domain
              </Label>
              <Input
                id="shopify-domain-input"
                name="shop"
                value={shopifyDomainInput}
                onChange={(e) => setShopifyDomainInput(e.target.value)}
                placeholder="your-store.myshopify.com"
                className="h-9 text-xs"
                autoFocus
              />
              <p className="text-[11px] text-muted-foreground">
                Use your store&apos;s{" "}
                <code className="font-mono">.myshopify.com</code> domain.
              </p>
            </form>
          )}

          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setConnectModal(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="connect-shopify-form"
              size="sm"
              disabled={!shopifyOAuthReady || !shopifyDomainInput.trim()}
            >
              <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
              Continue to Shopify
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Connect Square Dialog */}
      <Dialog
        open={connectModal === "square"}
        onOpenChange={(open) => {
          if (!open) {
            setConnectModal(null);
            setSquareTokenInput("");
            setSquareModalError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <MarketplaceIcon provider="square" size="md" />
              <div>
                <DialogTitle className="flex items-center gap-2 text-base">
                  Connect Square Account
                  <Badge variant="outline" className="text-[10px] uppercase">
                    {squareEnvironment}
                  </Badge>
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Authorize via Square OAuth 2.0 or connect directly with your
                  Square Access Token.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {squareModalError && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription className="text-xs break-words">
                {squareModalError}
              </AlertDescription>
            </Alert>
          )}

          <div className="space-y-3 py-1">
            {/* Primary: OAuth 2.0 Flow (for all DeckLedger merchants) */}
            {!squareOAuthReady ? (
              <Alert>
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle className="text-xs">
                  Square OAuth credentials needed
                </AlertTitle>
                <AlertDescription className="text-[11px]">
                  Set <code className="font-mono">SQUARE_APP_ID</code> and{" "}
                  <code className="font-mono">SQUARE_APP_SECRET</code> in your
                  environment variables. Set{" "}
                  <code className="font-mono">NEXT_PUBLIC_APP_URL</code> to your
                  public HTTPS URL, then register the callback URL below in the
                  Square Developer Dashboard.
                </AlertDescription>
              </Alert>
            ) : (
              <div className="space-y-2.5 rounded-lg border bg-muted/20 p-3.5">
                <p className="text-xs text-muted-foreground">
                  Sign in with your Square account to authorize DeckLedger to
                  publish cards to your Square Item Library, sync stock per
                  location, and import orders.
                </p>
                <Button
                  type="button"
                  size="sm"
                  className="w-full"
                  onClick={() => {
                    router.push("/api/marketplaces/square/oauth/start");
                  }}
                >
                  <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                  Continue to Square
                </Button>
              </div>
            )}

            {/* Secondary: Direct Access Token (Sandbox / Developer fallback) */}
            <details className="rounded-lg border p-3 text-xs">
              <summary className="cursor-pointer select-none font-medium text-muted-foreground hover:text-foreground">
                Advanced: Connect with a{" "}
                {squareEnvironment === "sandbox" ? "Sandbox" : "Personal"}{" "}
                Access Token
              </summary>
              <form
                id="connect-square-token-form"
                className="mt-2.5 space-y-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!squareTokenInput.trim()) return;
                  setSquareConnectingToken(true);
                  setSquareModalError(null);
                  setError(null);
                  setInfo(null);
                  try {
                    const res = await fetch(
                      "/api/marketplaces/square/connect-token",
                      {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          accessToken: squareTokenInput.trim(),
                        }),
                      }
                    );
                    const json = await res.json().catch(() => ({}));
                    if (!res.ok) {
                      setSquareModalError(
                        json.error ||
                          `Could not connect Square token (HTTP ${res.status}).`
                      );
                      return;
                    }
                    setConnectModal(null);
                    setSquareTokenInput("");
                    setSquareModalError(null);
                    setInfo(
                      `Connected ${json.merchantName || "Square"} (${json.locationsCount ?? 0} location(s) synced).`
                    );
                    await refreshConnections();
                    if (json.connectionId) {
                      setManagingConnectionId(json.connectionId);
                    }
                  } catch {
                    setSquareModalError(
                      "Network error while connecting Square."
                    );
                  } finally {
                    setSquareConnectingToken(false);
                  }
                }}
              >
                <div className="flex gap-2">
                  <Input
                    id="square-token-input"
                    type="password"
                    value={squareTokenInput}
                    onChange={(e) => setSquareTokenInput(e.target.value)}
                    placeholder="EAAAl..."
                    className="h-8 flex-1 font-mono text-xs"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    variant="outline"
                    className="h-8"
                    disabled={squareConnectingToken || !squareTokenInput.trim()}
                  >
                    {squareConnectingToken && (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    )}
                    Connect
                  </Button>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  OAuth Redirect URI:{" "}
                  <code className="break-all font-mono text-[10px]">
                    {squareRedirectUri}
                  </code>
                </p>
              </form>
            </details>
          </div>

          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setConnectModal(null);
                setSquareTokenInput("");
              }}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Connect Whatnot Dialog */}
      <Dialog
        open={connectModal === "whatnot"}
        onOpenChange={(open) => {
          if (!open) {
            setConnectModal(null);
            setWhatnotTokenInput("");
            setWhatnotLabelInput("");
            setWhatnotModalError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <MarketplaceIcon provider="whatnot" size="md" />
              <div>
                <DialogTitle className="text-base">
                  Connect Whatnot Seller API
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Connect your approved Whatnot Seller account via Personal
                  Access Token (REST v2).
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {whatnotModalError && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription className="text-xs break-words">
                {whatnotModalError}
              </AlertDescription>
            </Alert>
          )}

          <form
            id="connect-whatnot-form"
            className="space-y-3 py-1"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!whatnotTokenInput.trim()) return;
              setWhatnotConnecting(true);
              setWhatnotModalError(null);
              setError(null);
              setInfo(null);
              try {
                const res = await fetch("/api/marketplaces/whatnot/connect", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    accessToken: whatnotTokenInput.trim(),
                    accountLabel: whatnotLabelInput.trim() || undefined,
                  }),
                });
                const json = await res.json().catch(() => ({}));
                if (!res.ok) {
                  setWhatnotModalError(
                    json.error ||
                      `Could not connect Whatnot (HTTP ${res.status}).`
                  );
                  return;
                }
                setConnectModal(null);
                setWhatnotTokenInput("");
                setWhatnotLabelInput("");
                setWhatnotModalError(null);
                setInfo(
                  `Connected Whatnot (${json.accountLabel || "Whatnot Seller"}).`
                );
                await refreshConnections();
                if (json.connectionId) {
                  setManagingConnectionId(json.connectionId);
                }
              } catch {
                setWhatnotModalError(
                  "Network error while connecting Whatnot."
                );
              } finally {
                setWhatnotConnecting(false);
              }
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="whatnot-modal-label" className="text-xs">
                Seller Handle / Store Label (optional)
              </Label>
              <Input
                id="whatnot-modal-label"
                value={whatnotLabelInput}
                onChange={(e) => setWhatnotLabelInput(e.target.value)}
                placeholder="e.g. @lighthousetcg"
                className="h-9 text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="whatnot-modal-token" className="text-xs">
                Personal Access Token
              </Label>
              <Input
                id="whatnot-modal-token"
                type="password"
                value={whatnotTokenInput}
                onChange={(e) => setWhatnotTokenInput(e.target.value)}
                placeholder="wn_pat_tk_..."
                className="h-9 font-mono text-xs"
                autoFocus
              />
              <p className="text-[11px] text-muted-foreground">
                Generate one in{" "}
                <strong className="text-foreground">
                  Whatnot Seller Hub → Seller API → Personal access tokens
                </strong>
                .
              </p>
            </div>
          </form>

          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setConnectModal(null);
                setWhatnotTokenInput("");
                setWhatnotLabelInput("");
                setWhatnotModalError(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="connect-whatnot-form"
              size="sm"
              disabled={whatnotConnecting || !whatnotTokenInput.trim()}
            >
              {whatnotConnecting && (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              )}
              Verify &amp; Connect
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Connect Wix Dialog */}
      <Dialog
        open={connectModal === "wix"}
        onOpenChange={(open) => {
          if (!open) {
            setConnectModal(null);
            setWixApiKeyInput("");
            setWixSiteIdInput("");
            setWixLabelInput("");
            setWixModalError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <MarketplaceIcon provider="wix" size="md" />
              <div>
                <DialogTitle className="text-base">
                  Connect Wix Store
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Connect via Wix API Key + Site ID to publish products, sync
                  inventory, and import orders.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {wixModalError && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription className="text-xs break-words">
                {wixModalError}
              </AlertDescription>
            </Alert>
          )}

          <div className="space-y-3 py-1">
            {/* Primary: Wix OAuth 2.0 (1-click install for all DeckLedger users) */}
            {!wixOAuthReady ? (
              <Alert>
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle className="text-xs">
                  Wix OAuth credentials needed
                </AlertTitle>
                <AlertDescription className="text-[11px]">
                  Set <code className="font-mono">WIX_APP_ID</code> and{" "}
                  <code className="font-mono">WIX_APP_SECRET</code> in your
                  environment variables.
                </AlertDescription>
              </Alert>
            ) : (
              <div className="space-y-2.5 rounded-lg border bg-muted/20 p-3.5">
                <p className="text-xs text-muted-foreground">
                  Sign in with your Wix account and choose your site to
                  authorize DeckLedger to publish products, sync stock, and
                  import orders.
                </p>
                <Button
                  type="button"
                  size="sm"
                  className="w-full"
                  onClick={() => {
                    router.push("/api/marketplaces/wix/oauth/start");
                  }}
                >
                  <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                  Continue to Wix
                </Button>
              </div>
            )}

            {/* Secondary: API Key + Site ID fallback */}
            <details className="rounded-lg border p-3 text-xs">
              <summary className="cursor-pointer select-none font-medium text-muted-foreground hover:text-foreground">
                Advanced: Connect with Wix API Key + Site ID
              </summary>
              <form
                id="connect-wix-form"
                className="mt-2.5 space-y-2.5"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!wixApiKeyInput.trim() || !wixSiteIdInput.trim()) return;
                  setWixConnecting(true);
                  setWixModalError(null);
                  setError(null);
                  setInfo(null);
                  try {
                    const res = await fetch("/api/marketplaces/wix/connect", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        apiKey: wixApiKeyInput.trim(),
                        siteId: wixSiteIdInput.trim(),
                        storeLabel: wixLabelInput.trim() || undefined,
                        currency: wixCurrencyInput.trim().toUpperCase() || "USD",
                      }),
                    });
                    const json = await res.json().catch(() => ({}));
                    if (!res.ok) {
                      setWixModalError(
                        json.error ||
                          `Could not connect Wix (HTTP ${res.status}).`
                      );
                      return;
                    }
                    setConnectModal(null);
                    setWixApiKeyInput("");
                    setWixSiteIdInput("");
                    setWixLabelInput("");
                    setWixModalError(null);
                    setInfo(
                      `Connected ${json.storeLabel || "Wix Store"} (${json.totalProducts ?? 0} product(s) found).`
                    );
                    await refreshConnections();
                    if (json.connectionId) {
                      setManagingConnectionId(json.connectionId);
                    }
                  } catch {
                    setWixModalError("Network error while connecting Wix.");
                  } finally {
                    setWixConnecting(false);
                  }
                }}
              >
                <div className="grid gap-2 sm:grid-cols-3">
                  <div className="space-y-1 sm:col-span-2">
                    <Label htmlFor="wix-modal-label" className="text-xs">
                      Store Name (optional)
                    </Label>
                    <Input
                      id="wix-modal-label"
                      value={wixLabelInput}
                      onChange={(e) => setWixLabelInput(e.target.value)}
                      placeholder="e.g. Lighthouse TCG Wix"
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="wix-modal-currency" className="text-xs">
                      Currency
                    </Label>
                    <Input
                      id="wix-modal-currency"
                      maxLength={3}
                      value={wixCurrencyInput}
                      onChange={(e) =>
                        setWixCurrencyInput(e.target.value.toUpperCase())
                      }
                      placeholder="CAD"
                      className="h-8 font-mono text-xs uppercase"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="wix-modal-site-id" className="text-xs">
                    Wix Site ID
                  </Label>
                  <Input
                    id="wix-modal-site-id"
                    value={wixSiteIdInput}
                    onChange={(e) => setWixSiteIdInput(e.target.value)}
                    placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                    className="h-8 font-mono text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="wix-modal-api-key" className="text-xs">
                    Wix API Key
                  </Label>
                  <Input
                    id="wix-modal-api-key"
                    type="password"
                    value={wixApiKeyInput}
                    onChange={(e) => setWixApiKeyInput(e.target.value)}
                    placeholder="IST.eyJ..."
                    className="h-8 font-mono text-xs"
                  />
                </div>

                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  className="w-full"
                  disabled={
                    wixConnecting ||
                    !wixApiKeyInput.trim() ||
                    !wixSiteIdInput.trim()
                  }
                >
                  {wixConnecting && (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  )}
                  Verify &amp; Connect with API Key
                </Button>

                <p className="text-[11px] text-muted-foreground">
                  OAuth Redirect URI:{" "}
                  <code className="break-all font-mono text-[10px]">
                    {wixRedirectUri}
                  </code>
                </p>
              </form>
            </details>
          </div>

          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setConnectModal(null);
                setWixApiKeyInput("");
                setWixSiteIdInput("");
                setWixLabelInput("");
                setWixModalError(null);
              }}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Connect WooCommerce Dialog */}
      <Dialog
        open={connectModal === "woocommerce"}
        onOpenChange={(open) => {
          if (!open) {
            setConnectModal(null);
            setWooStoreUrlInput("");
            setWooCkInput("");
            setWooCsInput("");
            setWooModalError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <MarketplaceIcon provider="woocommerce" size="md" />
              <div>
                <DialogTitle className="text-base">
                  Connect WooCommerce Store
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Authorize DeckLedger in 1 click via WooCommerce, or connect
                  with manual REST API keys.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {wooModalError && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription className="text-xs break-words">
                {wooModalError}
              </AlertDescription>
            </Alert>
          )}

          <div className="space-y-3 py-1">
            {/* Primary: 1-Click WooCommerce Approve Flow */}
            <form
              action="/api/marketplaces/woocommerce/oauth/start"
              method="GET"
              className="space-y-2.5 rounded-lg border bg-muted/20 p-3.5"
              onSubmit={(e) => {
                if (!wooStoreUrlInput.trim()) {
                  e.preventDefault();
                  setWooModalError(
                    "Enter your WooCommerce store URL (e.g. https://yourstore.com)."
                  );
                }
              }}
            >
              <Label htmlFor="woo-modal-url" className="text-xs font-medium">
                WooCommerce Store URL
              </Label>
              <Input
                id="woo-modal-url"
                name="storeUrl"
                value={wooStoreUrlInput}
                onChange={(e) => setWooStoreUrlInput(e.target.value)}
                placeholder="https://yourstore.com"
                className="h-9 text-xs"
                autoFocus
              />
              <Button
                type="submit"
                size="sm"
                className="w-full"
                disabled={!wooStoreUrlInput.trim()}
              >
                <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                Continue to WooCommerce
              </Button>
              <p className="text-[11px] text-muted-foreground">
                Redirects to your WordPress admin to approve Read/Write access —
                no manual key copying needed.
              </p>
            </form>

            {/* Secondary: Manual REST API Keys */}
            <details className="rounded-lg border p-3 text-xs">
              <summary className="cursor-pointer select-none font-medium text-muted-foreground hover:text-foreground">
                Advanced: Connect with Consumer Key &amp; Secret
              </summary>
              <form
                className="mt-2.5 space-y-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (
                    !wooStoreUrlInput.trim() ||
                    !wooCkInput.trim() ||
                    !wooCsInput.trim()
                  ) {
                    setWooModalError(
                      "Enter your Store URL above plus Consumer Key and Consumer Secret."
                    );
                    return;
                  }
                  setWooConnecting(true);
                  setWooModalError(null);
                  setError(null);
                  setInfo(null);
                  try {
                    const res = await fetch(
                      "/api/marketplaces/woocommerce/connect",
                      {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          storeUrl: wooStoreUrlInput.trim(),
                          consumerKey: wooCkInput.trim(),
                          consumerSecret: wooCsInput.trim(),
                          currency:
                            wooCurrencyInput.trim().toUpperCase() || "USD",
                        }),
                      }
                    );
                    const json = await res.json().catch(() => ({}));
                    if (!res.ok) {
                      setWooModalError(
                        json.error ||
                          `Could not connect WooCommerce (HTTP ${res.status}).`
                      );
                      return;
                    }
                    setConnectModal(null);
                    setWooStoreUrlInput("");
                    setWooCkInput("");
                    setWooCsInput("");
                    setWooModalError(null);
                    setInfo(
                      `Connected ${json.storeLabel || "WooCommerce Store"}.`
                    );
                    await refreshConnections();
                    if (json.connectionId) {
                      setManagingConnectionId(json.connectionId);
                    }
                  } catch {
                    setWooModalError(
                      "Network error while connecting WooCommerce."
                    );
                  } finally {
                    setWooConnecting(false);
                  }
                }}
              >
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    type="password"
                    value={wooCkInput}
                    onChange={(e) => setWooCkInput(e.target.value)}
                    placeholder="Consumer Key (ck_...)"
                    className="h-8 font-mono text-xs"
                  />
                  <Input
                    type="password"
                    value={wooCsInput}
                    onChange={(e) => setWooCsInput(e.target.value)}
                    placeholder="Consumer Secret (cs_...)"
                    className="h-8 font-mono text-xs"
                  />
                </div>
                <div className="flex gap-2">
                  <Input
                    maxLength={3}
                    value={wooCurrencyInput}
                    onChange={(e) =>
                      setWooCurrencyInput(e.target.value.toUpperCase())
                    }
                    placeholder="CAD"
                    className="h-8 w-20 font-mono text-xs uppercase"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    variant="outline"
                    className="h-8 flex-1"
                    disabled={
                      wooConnecting ||
                      !wooStoreUrlInput.trim() ||
                      !wooCkInput.trim() ||
                      !wooCsInput.trim()
                    }
                  >
                    {wooConnecting && (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    )}
                    Verify &amp; Connect Keys
                  </Button>
                </div>
              </form>
            </details>
          </div>

          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setConnectModal(null);
                setWooStoreUrlInput("");
                setWooCkInput("");
                setWooCsInput("");
                setWooModalError(null);
              }}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Remove Connection Confirmation Dialog */}
      <RemoveConnectionDialog
        connection={removeTarget}
        providerName={
          removeTarget
            ? registryByProvider.get(removeTarget.provider)?.name
            : undefined
        }
        open={Boolean(removeTarget)}
        busy={removing}
        onOpenChange={(open) => {
          if (!open && !removing) setRemoveTarget(null);
        }}
        onConfirm={handleConfirmRemove}
      />
    </div>
  );
}
