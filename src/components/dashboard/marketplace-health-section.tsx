"use client";

import Link from "next/link";
import { ArrowRight, Plus, Stethoscope, Store } from "lucide-react";
import type { DashboardMarketplaceHealthItem } from "@/lib/dashboard/overview";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import { formatRelativeSync } from "@/components/marketplaces/connection-status-badge";
import { asProvider, getProviderDisplayName } from "@/components/listings/listing-types";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface MarketplaceHealthSectionProps {
  accounts: DashboardMarketplaceHealthItem[];
  onRunDiagnostics: (account: DashboardMarketplaceHealthItem) => void;
}

function simpleStatus(health: DashboardMarketplaceHealthItem["healthStatus"]): {
  label: string;
  dot: string;
  text: string;
} {
  switch (health) {
    case "connected":
      return { label: "Connected", dot: "bg-emerald-500", text: "text-emerald-700 dark:text-emerald-300" };
    case "configuration_required":
      return { label: "Needs setup", dot: "bg-amber-500", text: "text-amber-700 dark:text-amber-300" };
    case "needs_attention":
      return { label: "Sync issue", dot: "bg-destructive", text: "text-destructive" };
    case "syncing":
      return { label: "Syncing", dot: "bg-sky-500", text: "text-sky-700 dark:text-sky-300" };
    default:
      return { label: "Disconnected", dot: "bg-muted-foreground/50", text: "text-muted-foreground" };
  }
}

export function MarketplaceHealthSection({ accounts, onRunDiagnostics }: MarketplaceHealthSectionProps) {
  return (
    <Card className="shadow-xs gap-2.5 py-3 h-full">
      <CardHeader className="flex flex-row items-center justify-between gap-2 px-4 pb-0">
        <div>
          <CardTitle className="text-sm font-semibold">Marketplace Status</CardTitle>
          <CardDescription className="text-xs">
            Account connection and latest data sync.
          </CardDescription>
        </div>
        <Link href="/marketplaces" className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline">
          Manage
          <ArrowRight className="h-3 w-3" />
        </Link>
      </CardHeader>

      <CardContent className="px-4 pt-0">
        {accounts.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl bg-muted/30 px-4 py-6 text-center">
            <Store className="h-4 w-4 text-muted-foreground" />
            <p className="mt-2 text-xs font-medium">No marketplaces connected</p>
            <Button size="xs" variant="outline" className="mt-3" nativeButton={false} render={<Link href="/marketplaces" />}>
              <Plus className="mr-1 h-3 w-3" />
              Connect Marketplace
            </Button>
          </div>
        ) : (
          <div>
            {accounts.map((acct) => {
              const status = simpleStatus(acct.healthStatus);
              const neverSynced = !acct.lastSyncedAt;
              const syncText = neverSynced ? "Not synced yet" : formatRelativeSync(acct.lastSyncedAt);
              return (
                <div
                  key={acct.connectionId}
                  className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border-b border-border/60 px-1 py-2.5 transition-colors duration-150 first:pt-1 last:border-b-0 last:pb-1 hover:bg-muted/30"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <MarketplaceIcon provider={asProvider(acct.provider)} size="sm" />
                    <div className="min-w-0">
                      <p className="break-words text-xs font-semibold leading-snug">
                        {getProviderDisplayName(acct.provider)}
                        <span className="ml-1.5 font-normal text-muted-foreground">
                          {acct.accountLabel}
                        </span>
                      </p>
                      <p
                        className={cn(
                          "break-words text-[11px]",
                          neverSynced &&
                            acct.healthStatus === "connected"
                            ? "text-amber-700 dark:text-amber-400"
                            : "text-muted-foreground"
                        )}
                      >
                        {neverSynced ? "Sync: " : ""}
                        {syncText}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 text-[11px] font-medium",
                        status.text
                      )}
                      title="Connection status: shows whether the account sign-in is valid"
                    >
                      <span className={cn("h-1.5 w-1.5 rounded-full", status.dot)} />
                      {status.label}
                    </span>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => onRunDiagnostics(acct)}
                      aria-label={`Run diagnostics for ${acct.accountLabel}`}
                      title="Run diagnostics"
                      className="h-6 gap-1 px-2 text-[10px]"
                    >
                      <Stethoscope className="h-3 w-3" />
                      Diagnose
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
