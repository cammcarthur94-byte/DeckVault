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
    <Card className="shadow-xs gap-2.5 py-3">
      <CardHeader className="flex flex-row items-center justify-between gap-2 px-3 pb-0">
        <div>
          <CardTitle className="text-sm font-semibold">Marketplace Status</CardTitle>
          <CardDescription className="text-xs">
            One line per connected account.
          </CardDescription>
        </div>
        <Link href="/marketplaces" className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline">
          Manage
          <ArrowRight className="h-3 w-3" />
        </Link>
      </CardHeader>

      <CardContent className="px-3 pt-0">
        {accounts.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed bg-muted/15 px-4 py-6 text-center">
            <Store className="h-4 w-4 text-muted-foreground" />
            <p className="mt-2 text-xs font-medium">No marketplaces connected</p>
            <Button size="xs" variant="outline" className="mt-3" nativeButton={false} render={<Link href="/marketplaces" />}>
              <Plus className="mr-1 h-3 w-3" />
              Connect Marketplace
            </Button>
          </div>
        ) : (
          <div className="divide-y">
            {accounts.map((acct) => {
              const status = simpleStatus(acct.healthStatus);
              return (
                <div key={acct.connectionId} className="flex items-center justify-between gap-2.5 py-2 first:pt-0 last:pb-0">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <MarketplaceIcon provider={asProvider(acct.provider)} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold">
                        {getProviderDisplayName(acct.provider)}
                        <span className="ml-1.5 font-normal text-muted-foreground">
                          {acct.accountLabel}
                        </span>
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {formatRelativeSync(acct.lastSyncedAt)}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className={cn("inline-flex items-center gap-1.5 text-[11px] font-medium", status.text)}>
                      <span className={cn("h-1.5 w-1.5 rounded-full", status.dot)} />
                      {status.label}
                    </span>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      onClick={() => onRunDiagnostics(acct)}
                      aria-label={`Run diagnostics for ${acct.accountLabel}`}
                      title="Run diagnostics"
                    >
                      <Stethoscope className="h-3.5 w-3.5 text-muted-foreground hover:text-foreground" />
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
