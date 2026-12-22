"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import {
  Boxes,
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
  TrendingUp,
  Upload,
} from "lucide-react";
import type {
  DashboardDatePreset,
  DashboardMarketplaceHealthItem,
  DashboardOverviewData,
} from "@/lib/dashboard/overview";
import { MetricCard } from "@/components/shared/metric-card";
import { PerformanceSection } from "@/components/dashboard/performance-section";
import { MarketplaceHealthSection } from "@/components/dashboard/marketplace-health-section";
import { ActionCenterSection } from "@/components/dashboard/action-center-section";
import { RecentActivitySection } from "@/components/dashboard/recent-activity-section";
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
import { cn } from "@/lib/utils";

interface DashboardWorkspaceProps {
  initialData: DashboardOverviewData;
  businessName: string;
}

const DATE_PRESETS: Array<{ id: DashboardDatePreset; label: string }> = [
  { id: "today", label: "Today" },
  { id: "7d", label: "7 Days" },
  { id: "30d", label: "30 Days" },
  { id: "90d", label: "90 Days" },
  { id: "custom", label: "Custom" },
];

function formatMoney(value: number | null, currency: string): string {
  if (value === null) return "—";
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

export function DashboardWorkspace({
  initialData,
  businessName,
}: DashboardWorkspaceProps) {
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

  const { kpis, performance, marketplaceHealth, actionCenter, recentActivity, range } =
    data;
  const currency = kpis.currency;

  const inventoryValueSubtext =
    kpis.inventoryValue === null
      ? "Add market values in Inventory"
      : kpis.costBasis !== null
        ? `Est. market value · Cost ${formatMoney(kpis.costBasis, currency)}`
        : `Est. market value (${kpis.valuedUnits.toLocaleString()} priced)`;

  return (
    <div className="space-y-3.5">
      {/* Header: Business name + Quick actions + Date range selector */}
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 space-y-0.5">
            <h2 className="truncate text-lg font-semibold tracking-tight sm:text-xl">
              {businessName}
            </h2>
            <p className="text-xs text-muted-foreground">
              Business performance, marketplace health, and prioritized actions.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              size="sm"
              className="h-8 gap-1.5"
              nativeButton={false}
              render={<Link href="/scanning" />}
            >
              <ScanLine className="h-3.5 w-3.5" />
              Start Scanning
            </Button>

            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5"
              nativeButton={false}
              render={<Link href="/listings/create" />}
            >
              <Plus className="h-3.5 w-3.5" />
              Create Listings
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label="More quick actions"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-input bg-background px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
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

        {/* Date range selector bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card/60 px-2.5 py-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
            <div
              role="group"
              aria-label="Date range"
              className="inline-flex flex-wrap items-center gap-1"
            >
              {DATE_PRESETS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={preset === opt.id}
                  onClick={() => handlePresetClick(opt.id)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    preset === opt.id
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {preset === "custom" && (
              <div className="flex flex-wrap items-center gap-1.5 pl-1">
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
          </div>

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

      {fetchError && (
        <Alert variant="destructive">
          <AlertTitle>Refresh failed</AlertTitle>
          <AlertDescription className="text-xs">{fetchError}</AlertDescription>
        </Alert>
      )}

      {/* Row 1: Five Primary Business Overview KPIs */}
      <section
        aria-label="Business overview"
        className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-5"
      >
        <MetricCard
          compact
          label="Inventory Value"
          value={formatMoney(kpis.inventoryValue, currency)}
          subtext={inventoryValueSubtext}
          icon={<DollarSign className="h-3.5 w-3.5" />}
          href="/inventory"
          tone="accent"
        />
        <MetricCard
          compact
          label="Total Inventory"
          value={kpis.totalCards.toLocaleString()}
          subtext={`${kpis.uniqueItems.toLocaleString()} unique item${kpis.uniqueItems === 1 ? "" : "s"}${kpis.otherCurrencyUnits > 0 ? ` · ${kpis.otherCurrencyUnits} other currency` : ""}`}
          icon={<Boxes className="h-3.5 w-3.5" />}
          href="/inventory"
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
          label="Sales Revenue"
          value={
            kpis.salesRevenue !== null
              ? formatMoney(kpis.salesRevenue, currency)
              : formatMoney(0, currency)
          }
          subtext={
            kpis.completedOrders > 0
              ? `${kpis.completedOrders} order${kpis.completedOrders === 1 ? "" : "s"} · ${range.label}`
              : `No sales · ${range.label}`
          }
          icon={<TrendingUp className="h-3.5 w-3.5" />}
          href="/reports"
          tone={kpis.completedOrders > 0 ? "success" : "default"}
        />
        <MetricCard
          compact
          label="Open Orders"
          value={kpis.openOrders.toLocaleString()}
          subtext={`${kpis.ordersAwaitingFulfillment} awaiting fulfillment`}
          icon={<ShoppingCart className="h-3.5 w-3.5" />}
          href="/orders"
          tone={kpis.openOrders > 0 ? "warning" : "default"}
          className="col-span-2 md:col-span-1"
        />
      </section>

      {/* Row 2: Business Performance + Marketplace Health */}
      <div className="grid gap-3 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7">
          <PerformanceSection
            performance={performance}
            currency={currency}
            rangeLabel={range.label}
            loading={loading}
          />
        </div>
        <div className="min-w-0 lg:col-span-5">
          <MarketplaceHealthSection
            accounts={marketplaceHealth}
            onRunDiagnostics={(acct) => setDiagnosticsAccount(acct)}
          />
        </div>
      </div>

      {/* Row 3: Unified Action Center */}
      <ActionCenterSection actionCenter={actionCenter} />

      {/* Row 4: Unified Chronological Recent Activity */}
      <RecentActivitySection events={recentActivity} />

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
