"use client";

import Link from "next/link";
import { ArrowRight, Plus, Stethoscope, Store } from "lucide-react";
import type { DashboardMarketplaceHealthItem } from "@/lib/dashboard/overview";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import {
  formatRelativeSync,
  MarketplaceHealthBadge,
} from "@/components/marketplaces/connection-status-badge";
import { asProvider, getProviderDisplayName } from "@/components/listings/listing-types";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface MarketplaceHealthSectionProps {
  accounts: DashboardMarketplaceHealthItem[];
  onRunDiagnostics: (account: DashboardMarketplaceHealthItem) => void;
}

export function MarketplaceHealthSection({
  accounts,
  onRunDiagnostics,
}: MarketplaceHealthSectionProps) {
  return (
    <Card className="shadow-xs gap-2.5 py-3">
      <CardHeader className="flex flex-row items-center justify-between gap-2 px-3 pb-0">
        <div>
          <CardTitle className="text-sm font-semibold">
            Marketplace Health
          </CardTitle>
          <CardDescription className="text-xs">
            Connected accounts, active listings, and sync health.
          </CardDescription>
        </div>
        <Link
          href="/marketplaces"
          className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
        >
          Manage
          <ArrowRight className="h-3 w-3" />
        </Link>
      </CardHeader>

      <CardContent className="px-3 pt-0">
        {accounts.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed bg-muted/15 px-4 py-8 text-center">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted">
              <Store className="h-4 w-4 text-muted-foreground" />
            </div>
            <p className="mt-2 text-xs font-medium">
              No marketplaces connected
            </p>
            <p className="mt-0.5 max-w-xs text-[11px] text-muted-foreground">
              Connect Shopify, eBay, or another channel to publish and sync
              inventory automatically.
            </p>
            <Button
              size="xs"
              variant="outline"
              className="mt-3"
              nativeButton={false}
              render={<Link href="/marketplaces" />}
            >
              <Plus className="mr-1 h-3 w-3" />
              Connect Marketplace
            </Button>
          </div>
        ) : (
          <div className="divide-y">
            {accounts.map((acct) => (
              <div
                key={acct.connectionId}
                className="flex items-center justify-between gap-2.5 py-2 first:pt-0 last:pb-0"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <MarketplaceIcon
                    provider={asProvider(acct.provider)}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link
                        href="/marketplaces"
                        className="truncate text-xs font-semibold hover:text-primary"
                      >
                        {getProviderDisplayName(acct.provider)}
                      </Link>
                      <MarketplaceHealthBadge healthStatus={acct.healthStatus} />
                    </div>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {acct.accountLabel} · {formatRelativeSync(acct.lastSyncedAt)}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <div className="text-right">
                    <p className="text-xs font-semibold tabular-nums">
                      {acct.activeListings.toLocaleString()}
                      <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                        listings
                      </span>
                    </p>
                    {acct.errorCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => onRunDiagnostics(acct)}
                        className="text-[10px] font-medium text-destructive underline decoration-dotted underline-offset-2 hover:text-destructive/80"
                        title="Open diagnostics for these errors"
                      >
                        {acct.errorCount} error{acct.errorCount === 1 ? "" : "s"}
                      </button>
                    ) : (
                      <p className="text-[10px] text-muted-foreground">
                        No errors
                      </p>
                    )}
                  </div>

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
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
