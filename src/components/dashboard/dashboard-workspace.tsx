"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import {
  Calendar,
  ChevronDown,
  DollarSign,
  Loader2,
  Plus,
  RefreshCw,
  ScanLine,
  ShoppingCart,
  Store,
  Tag,
  Upload,
} from "lucide-react";
import type {
  DashboardDatePreset,
  DashboardMarketplaceHealthItem,
  DashboardOverviewData,
} from "@/lib/dashboard/overview";
import { MetricCard } from "@/components/shared/metric-card";
import { MarketplaceHealthSection } from "@/components/dashboard/marketplace-health-section";
import { ActionCenterSection } from "@/components/dashboard/action-center-section";
import { RecentActivitySection } from "@/components/dashboard/recent-activity-section";
import { PerformanceSection } from "@/components/dashboard/performance-section";
import { ConnectionDiagnosticsDialog } from "@/components/marketplaces/connection-diagnostics-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { formatWorkspaceMoney } from "@/lib/pricing/currency";
import { cn } from "@/lib/utils";

interface DashboardWorkspaceProps {
  initialData: DashboardOverviewData;
}

const DATE_PRESETS: Array<{ id: DashboardDatePreset; label: string }> = [
  { id: "today", label: "Today" },
  { id: "7d", label: "7 Days" },
  { id: "30d", label: "30 Days" },
  { id: "90d", label: "90 Days" },
  { id: "custom", label: "Custom" },
];

export function DashboardWorkspace({ initialData }: DashboardWorkspaceProps) {
  const [data, setData] = useState<DashboardOverviewData>(initialData);
  const [preset, setPreset] = useState<DashboardDatePreset>(
    initialData.range.preset
  );
  const [customFrom, setCustomFrom] = useState(() =>
    initialData.range.fromIso.slice(0, 10)
  );
  const [customTo, setCustomTo] = useState(() =>
    initialData.range.toIso.slice(0, 10)
  );
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [diagnosticsAccount, setDiagnosticsAccount] =
    useState<DashboardMarketplaceHealthItem | null>(null);

  const fetchOverview = useCallback(
    async (
      nextPreset: DashboardDatePreset,
      from?: string,
      to?: string
    ) => {
      setLoading(true);
      setFetchError(null);
      try {
        const sp = new URLSearchParams({ range: nextPreset });
        if (nextPreset === "custom" && from && to) {
          sp.set("from", from);
          sp.set("to", to);
        }
        const res = await fetch(`/api/dashboard/overview?${sp.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.overview) {
          throw new Error(json.error || "Could not refresh dashboard.");
        }
        const overview = json.overview as DashboardOverviewData;
        setData(overview);
        setPreset(overview.range.preset);
      } catch (err) {
        setFetchError(
          err instanceof Error ? err.message : "Could not refresh dashboard."
        );
      } finally {
        setLoading(false);
      }
    },
    []
  );

  function handlePresetClick(next: DashboardDatePreset) {
    setPreset(next);
    if (next !== "custom") {
      void fetchOverview(next);
    }
  }

  function handleApplyCustomRange() {
    if (!customFrom || !customTo) return;
    void fetchOverview("custom", customFrom, customTo);
  }

  const { kpis, marketplaceHealth, actionCenter, recentActivity, range, performance } = data;
  const currency = kpis.currency;
  const money = (value: number | null) =>
    formatWorkspaceMoney(value, { workspaceCurrency: currency }).text;

  const inventoryValueSubtext =
    kpis.inventoryValue === null
      ? "Add market values in Inventory"
      : kpis.costBasis !== null
        ? `Est. market value (${currency}) · Cost ${money(kpis.costBasis)}`
        : `Est. market value (${currency}) · ${kpis.valuedUnits.toLocaleString()} priced`;

  return (
    <div className="space-y-4">
      {/* Header: page title + page actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-0.5">
          <h1 className="text-xl font-semibold tracking-tight sm:text-[1.4rem]">
            Dashboard
          </h1>
          <p className="break-words text-xs leading-relaxed text-muted-foreground sm:text-sm">
            Inventory value, listings, open orders, revenue, and priority actions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            size="sm"
            className="h-9 gap-1.5"
            nativeButton={false}
            render={<Link href="/scanning" />}
          >
            <ScanLine className="h-3.5 w-3.5" />
            Start Scanning
          </Button>

          <Button
            size="sm"
            variant="outline"
            className="h-9 gap-1.5"
            nativeButton={false}
            render={<Link href="/listings/create" />}
          >
            <Plus className="h-3.5 w-3.5" />
            Create Listings
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="More quick actions"
              className="inline-flex h-9 items-center gap-1 rounded-lg border border-input bg-background px-2.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground"
            >
              More
              <ChevronDown className="h-3.5 w-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem render={<Link href="/inventory" />}>
                <Upload className="h-3.5 w-3.5" />
                Import Inventory
              </DropdownMenuItem>
              <DropdownMenuItem render={<Link href="/scanning" />}>
                <ScanLine className="h-3.5 w-3.5" />
                Review Scans
              </DropdownMenuItem>
              <DropdownMenuItem render={<Link href="/marketplaces" />}>
                <Store className="h-3.5 w-3.5" />
                Manage Marketplaces
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {fetchError && (
        <Alert variant="destructive">
          <AlertTitle>Refresh failed</AlertTitle>
          <AlertDescription className="text-xs">{fetchError}</AlertDescription>
        </Alert>
      )}

      {/* Current snapshot: live totals that do not depend on the date range */}
      <section aria-label="Current snapshot" className="space-y-2">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Current snapshot
          </h3>
          <span className="text-[11px] text-muted-foreground">
            Live totals for right now, not filtered by date.
          </span>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <MetricCard
            compact
            label="Inventory Value"
            value={money(kpis.inventoryValue)}
            subtext={inventoryValueSubtext}
            icon={<DollarSign className="h-3.5 w-3.5" />}
            href="/inventory"
            tone="accent"
          />
          <MetricCard
            compact
            label="Active Listings"
            value={kpis.activeListings.toLocaleString()}
            subtext={`${kpis.connectedAccounts} connected account${kpis.connectedAccounts === 1 ? "" : "s"}`}
            icon={<Tag className="h-3.5 w-3.5" />}
            href="/listings"
            tone="success"
          />
          <MetricCard
            compact
            label="Open Orders"
            value={kpis.openOrders.toLocaleString()}
            subtext={`${kpis.ordersAwaitingFulfillment} awaiting fulfillment`}
            icon={<ShoppingCart className="h-3.5 w-3.5" />}
            href="/orders"
            tone={kpis.openOrders > 0 ? "warning" : "default"}
          />
        </div>
      </section>

      {/* Revenue and activity: filtered by the selected date range */}
      <section aria-label="Revenue and activity" className="space-y-2.5">
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">Revenue &amp; activity</h3>
            <p className="text-[11px] text-muted-foreground">
              Shown for {range.label} in {currency}.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
            <div
              role="group"
              aria-label="Date range"
              className="inline-flex flex-wrap items-center gap-0.5 rounded-xl bg-muted/70 p-1"
            >
              {DATE_PRESETS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={preset === opt.id}
                  onClick={() => handlePresetClick(opt.id)}
                  className={cn(
                    "rounded-lg px-2.5 py-1.5 text-xs font-medium transition-all duration-150 ease-out",
                    preset === opt.id
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {preset === "custom" && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  aria-label="Start date"
                  className="h-7 w-34 text-xs"
                />
                <span className="text-xs text-muted-foreground">to</span>
                <Input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  aria-label="End date"
                  className="h-7 w-34 text-xs"
                />
                <Button
                  type="button"
                  size="xs"
                  onClick={handleApplyCustomRange}
                  disabled={loading}
                >
                  Apply
                </Button>
              </div>
            )}

            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => void fetchOverview(preset, customFrom, customTo)}
              disabled={loading}
              className="text-muted-foreground hover:text-foreground"
            >
              {loading ? (
                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="mr-1 h-3 w-3" />
              )}
              Refresh
            </Button>
          </div>
        </div>

        <div className="grid gap-3 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-8">
            <PerformanceSection
              performance={performance}
              currency={currency}
              rangeLabel={range.label}
              loading={loading}
            />
          </div>
          <div className="min-w-0 lg:col-span-4">
            <RecentActivitySection events={recentActivity.slice(0, 3)} />
          </div>
        </div>
      </section>

      {/* Actions and marketplace status */}
      <div className="grid gap-3 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7">
          <ActionCenterSection actionCenter={actionCenter} />
        </div>
        <div className="min-w-0 lg:col-span-5">
          <MarketplaceHealthSection
            accounts={marketplaceHealth}
            onRunDiagnostics={(acct) => setDiagnosticsAccount(acct)}
          />
        </div>
      </div>

      {/* Inline Marketplace Diagnostics Modal */}
      <ConnectionDiagnosticsDialog
        key={diagnosticsAccount?.connectionId ?? "closed"}
        connectionId={diagnosticsAccount?.connectionId ?? null}
        connectionName={diagnosticsAccount?.accountLabel ?? ""}
        open={Boolean(diagnosticsAccount)}
        onOpenChange={(open) => {
          if (!open) setDiagnosticsAccount(null);
        }}
        onRepaired={() => {
          void fetchOverview(preset, customFrom, customTo);
        }}
      />
    </div>
  );
}
