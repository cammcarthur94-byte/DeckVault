"use client";

import {
  ArrowLeft,
  Download,
  ExternalLink,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  Trash2,
  Unplug,
} from "lucide-react";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import {
  ConnectionStatusBadge,
  formatFullDateTime,
  formatRelativeSync,
} from "@/components/marketplaces/connection-status-badge";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface ConnectionHeaderProps {
  connection: MarketplaceConnectionRecord;
  title: string;
  subtitle: string;
  badges?: Array<{
    label: string;
    variant?: "outline" | "secondary";
    uppercase?: boolean;
  }>;
  exportCsvHref?: string;
  externalHref?: { href: string; label: string };
  reconnectHref?: string;
  onBack: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  busy?: boolean;
  onDisconnect?: () => void;
  onRemove: () => void;
}

export function ConnectionHeader({
  connection,
  title,
  subtitle,
  badges,
  exportCsvHref,
  externalHref,
  reconnectHref,
  onBack,
  onRefresh,
  refreshing = false,
  busy = false,
  onDisconnect,
  onRemove,
}: ConnectionHeaderProps) {
  const needsReconnect =
    (connection.status === "disconnected" || connection.status === "error") &&
    Boolean(reconnectHref);
  const canDisconnect =
    Boolean(onDisconnect) && connection.status === "connected";

  return (
    <div className="rounded-xl border bg-card p-4 shadow-xs">
      <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onBack}
            aria-label="Back to Marketplaces"
            title="Back to Marketplaces"
            className="mt-0.5 shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <MarketplaceIcon provider={connection.provider} size="lg" />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-semibold tracking-tight sm:text-lg">
                {title}
              </h2>
              <ConnectionStatusBadge status={connection.status} />
              {badges?.map((b) => (
                <Badge
                  key={b.label}
                  variant={b.variant ?? "outline"}
                  className={
                    b.uppercase
                      ? "text-[10px] uppercase tracking-wide"
                      : "text-[10px]"
                  }
                >
                  {b.label}
                </Badge>
              ))}
            </div>
            <p
              className="truncate text-xs text-muted-foreground"
              title={`Last synced: ${formatFullDateTime(connection.last_synced_at)}`}
            >
              {subtitle} · {formatRelativeSync(connection.last_synced_at)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pl-10 lg:pl-0">
          {needsReconnect && reconnectHref && (
            <Button
              size="sm"
              nativeButton={false}
              render={<a href={reconnectHref} />}
            >
              <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
              Reconnect
            </Button>
          )}

          {onRefresh && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={onRefresh}
            >
              {refreshing ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              )}
              Refresh
            </Button>
          )}

          {exportCsvHref && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              nativeButton={false}
              render={<a href={exportCsvHref} download />}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              Export CSV
            </Button>
          )}

          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={busy}
              aria-label="Connection actions"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-input bg-background text-muted-foreground shadow-2xs transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              <MoreHorizontal className="h-4 w-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {reconnectHref && !needsReconnect && (
                <DropdownMenuItem render={<a href={reconnectHref} />}>
                  <ExternalLink className="h-3.5 w-3.5" />
                  Reconnect OAuth
                </DropdownMenuItem>
              )}
              {externalHref && (
                <DropdownMenuItem
                  render={
                    <a
                      href={externalHref.href}
                      target="_blank"
                      rel="noopener noreferrer"
                    />
                  }
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {externalHref.label}
                </DropdownMenuItem>
              )}
              {(reconnectHref && !needsReconnect) || externalHref ? (
                <DropdownMenuSeparator />
              ) : null}
              {canDisconnect && onDisconnect && (
                <DropdownMenuItem onClick={onDisconnect}>
                  <Unplug className="h-3.5 w-3.5" />
                  Disconnect
                </DropdownMenuItem>
              )}
              <DropdownMenuItem variant="destructive" onClick={onRemove}>
                <Trash2 className="h-3.5 w-3.5" />
                Remove connection
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </div>
  );
}
