"use client";

import Link from "next/link";
import { AlertTriangle, Check, Plus, Store } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import { asProvider } from "@/components/listings/listing-types";
import {
  createProviderLabel,
  getConnectionAccountLabel,
  validateMarketplaceConnectionForPublish,
} from "@/lib/listings/create-workflow";
import type { StudioMarketplaceConnection } from "@/lib/listings/readiness";
import { cn } from "@/lib/utils";

interface MarketplaceSelectorProps {
  connections: StudioMarketplaceConnection[];
  selectedConnectionIds: string[];
  onToggleConnection: (connectionId: string) => void;
  onSelectAll: () => void;
  onClearAll: () => void;
}

export function isSelectableConnection(
  conn: StudioMarketplaceConnection
): boolean {
  return conn.status === "connected" || conn.status === "csv_only";
}

function connectionStatusLabel(status: string): string {
  if (status === "connected") return "Connected";
  if (status === "csv_only") return "CSV / Drafts";
  if (status === "error" || status === "expired") return "Needs reconnect";
  return "Not connected";
}

export function MarketplaceSelector({
  connections,
  selectedConnectionIds,
  onToggleConnection,
  onSelectAll,
  onClearAll,
}: MarketplaceSelectorProps) {
  const selectable = connections.filter(isSelectableConnection);
  const disconnected = connections.filter((c) => !isSelectableConnection(c));
  const allSelected =
    selectable.length > 0 &&
    selectable.every((c) => selectedConnectionIds.includes(c.id));

  return (
    <section
      aria-labelledby="step-marketplaces-heading"
      className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
            1
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3
                id="step-marketplaces-heading"
                className="text-sm font-semibold tracking-tight"
              >
                Choose Marketplaces
              </h3>
              <Badge variant="secondary" className="h-5 px-1.5 text-[11px] tabular-nums">
                {selectedConnectionIds.length} of {selectable.length} selected
              </Badge>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Select the connected marketplace accounts where your chosen cards will be listed.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {selectable.length > 1 && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={allSelected ? onClearAll : onSelectAll}
              >
                {allSelected ? "Deselect all" : "Select all"}
              </Button>
            </>
          )}
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2.5 text-xs"
            render={<Link href="/marketplaces" />}
            nativeButton={false}
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Manage accounts</span>
            <span className="sm:hidden">Manage</span>
          </Button>
        </div>
      </div>

      {connections.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 px-4 py-7 text-center sm:flex-row sm:justify-between sm:text-left">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted">
              <Store className="h-4 w-4 text-muted-foreground" />
            </div>
            <div>
              <p className="text-sm font-medium">No marketplaces connected</p>
              <p className="text-xs text-muted-foreground">
                Connect at least one marketplace account to publish listings.
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            render={<Link href="/marketplaces" />}
            nativeButton={false}
          >
            Connect Account
          </Button>
        </div>
      ) : (
        <div className="p-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {selectable.map((conn) => {
              const selected = selectedConnectionIds.includes(conn.id);
              const providerName = createProviderLabel(conn.provider);
              const account = getConnectionAccountLabel(conn);
              const policyCheck = validateMarketplaceConnectionForPublish(
                conn,
                "publish",
                connections
              );
              const hasPolicyIssue = !policyCheck.valid;

              return (
                <button
                  key={conn.id}
                  type="button"
                  role="checkbox"
                  aria-checked={selected}
                  onClick={() => onToggleConnection(conn.id)}
                  className={cn(
                    "group flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all duration-200 ease-out outline-none hover:border-primary/30 hover:shadow-xs focus-visible:ring-3 focus-visible:ring-ring/50",
                    selected
                      ? "border-primary bg-primary/[0.06] ring-1 ring-primary/25"
                      : "border-border bg-background hover:border-primary/40 hover:bg-muted/40"
                  )}
                >
                  <MarketplaceIcon
                    provider={asProvider(conn.provider)}
                    size="sm"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold leading-tight">
                        {providerName}
                      </span>
                      {conn.region && (
                        <span className="shrink-0 rounded bg-muted px-1 py-0.2 text-[9px] font-medium text-muted-foreground">
                          {conn.region}
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {account ||
                        (conn.status === "csv_only"
                          ? "CSV export & drafts"
                          : "Default account")}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none",
                          conn.status === "connected"
                            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : "bg-muted text-muted-foreground"
                        )}
                      >
                        <span
                          className={cn(
                            "h-1.5 w-1.5 rounded-full",
                            conn.status === "connected"
                              ? "bg-emerald-500"
                              : "bg-muted-foreground/60"
                          )}
                        />
                        {connectionStatusLabel(conn.status)}
                      </span>
                      {hasPolicyIssue && (
                        <span
                          title={policyCheck.blocker?.message}
                          className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium leading-none text-amber-700 dark:text-amber-300"
                        >
                          <AlertTriangle className="h-2.5 w-2.5" />
                          Setup needed
                        </span>
                      )}
                    </div>
                  </div>

                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded border-2 transition-colors",
                      selected
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-muted-foreground/35 bg-background text-transparent group-hover:border-primary/60"
                    )}
                  >
                    <Check className="h-3 w-3" />
                  </span>
                </button>
              );
            })}

            {disconnected.map((conn) => {
              const providerName = createProviderLabel(conn.provider);
              const account = getConnectionAccountLabel(conn);
              return (
                <div
                  key={conn.id}
                  className="flex items-center gap-2.5 rounded-xl border border-dashed bg-muted/20 px-3 py-2.5"
                >
                  <MarketplaceIcon
                    provider={asProvider(conn.provider)}
                    size="sm"
                    className="opacity-60"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-muted-foreground">
                      {providerName}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground/80">
                      {account || connectionStatusLabel(conn.status)}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 shrink-0 px-2 text-[11px]"
                    render={<Link href="/marketplaces" />}
                    nativeButton={false}
                  >
                    Connect
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
