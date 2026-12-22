import { Suspense } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Boxes,
  CheckCircle2,
  Copy,
  DollarSign,
  Filter,
  Layers,
  PackageOpen,
  ScanLine,
  ShoppingCart,
  Store,
  Tag,
  TrendingUp,
} from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { getDashboardActivity, getDashboardMetrics } from "@/lib/dashboard/metrics";
import { CreateFirstBusinessCard } from "@/components/dashboard/create-first-business-card";
import { PageHeader } from "@/components/shared/page-header";
import { MetricCard } from "@/components/shared/metric-card";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { PageLoadingSkeleton } from "@/components/shared/loading-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export const metadata = {
  title: "Dashboard",
};

function formatCurrency(value: number | null, currency: string): string {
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

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function SectionLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
    >
      {label}
      <ArrowRight className="h-3 w-3" />
    </Link>
  );
}

async function DashboardContent() {
  const tenant = await getTenantContext();

  if (tenant.status === "no_business") {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Welcome to DeckLedger"
          description="Create your business workspace to start scanning cards, organizing inventory, and publishing listings."
        />
        {tenant.errorMessage && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Workspace Setup Notice</AlertTitle>
            <AlertDescription className="text-xs">
              {tenant.errorMessage}
            </AlertDescription>
          </Alert>
        )}
        <CreateFirstBusinessCard />
      </div>
    );
  }

  const hasWorkspace = tenant.status === "ready" && Boolean(tenant.activeBusiness);
  const currency = tenant.activeBusiness?.base_currency || "USD";

  const [metricsResult, activityResult] = hasWorkspace
    ? await Promise.all([
        getDashboardMetrics(tenant.activeBusiness!.id, currency),
        getDashboardActivity(tenant.activeBusiness!.id, currency),
      ])
    : [null, null];

  const m = metricsResult?.metrics;
  const health = metricsResult?.inventoryHealth ?? [];
  const activity = activityResult?.activity;
  const pendingActionsCount = m
    ? m.cardsRequiringReview + m.failedListings + m.ordersAwaitingFulfillment
    : 0;
  const connectedChannels = m?.connectedMarketplaces ?? 0;
  const totalGameUnits =
    activity?.inventoryByGame.reduce((sum, g) => sum + g.units, 0) ?? 0;
  const maxGameUnits = Math.max(
    1,
    ...(activity?.inventoryByGame.map((g) => g.units) ?? [1])
  );
  const salesRows = activity?.salesByMarketplace ?? [];
  const maxMarketplaceRevenue = Math.max(
    1,
    ...salesRows.map((row) => row.revenue)
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={tenant.activeBusiness ? tenant.activeBusiness.name : "Operations Overview"}
        description="Live inventory value, active listings, open orders, and tasks needing attention."
        breadcrumbs={[
          { label: "Dashboard" },
        ]}
        actions={
          <Button
            size="sm"
            variant="outline"
            className="h-9"
            nativeButton={false}
            render={<Link href="/sift" />}
          >
            <Filter className="mr-1.5 h-3.5 w-3.5" />
            Scan &amp; Sift
          </Button>
        }
      />

      {tenant.status === "unconfigured" && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Workspace Connection Required</AlertTitle>
          <AlertDescription className="text-xs">
            Configure your Supabase environment variables to activate live business data and sign-in.
            Review connection readiness in{" "}
            <Link href="/settings" className="font-medium underline">
              Workspace Settings
            </Link>
            .
          </AlertDescription>
        </Alert>
      )}

      {(metricsResult?.error || activityResult?.error) && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Data Sync Notice</AlertTitle>
          <AlertDescription className="text-xs">
            {metricsResult?.error || activityResult?.error}
          </AlertDescription>
        </Alert>
      )}

      {/* Top metrics */}
      <section aria-label="Key business metrics" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Inventory Value"
          value={m ? formatCurrency(m.estimatedInventoryValue, currency) : "—"}
          subtext={
            m && m.estimatedInventoryValue === null
              ? "Add cost basis in Inventory"
              : `Cost basis (${currency})`
          }
          icon={<DollarSign className="h-4 w-4" />}
          href="/inventory"
          tone="accent"
        />
        <MetricCard
          label="Total Cards"
          value={m ? m.totalInventoryQuantity.toLocaleString() : "—"}
          subtext="Units in stock"
          icon={<Boxes className="h-4 w-4" />}
          href="/inventory"
        />
        <MetricCard
          label="Active Listings"
          value={m ? m.activeListings.toLocaleString() : "—"}
          subtext={`${connectedChannels} channel(s) connected`}
          icon={<Tag className="h-4 w-4" />}
          href="/listings"
          tone="success"
        />
        <MetricCard
          label="Open Orders"
          value={m ? m.openOrders.toLocaleString() : "—"}
          subtext={`${m?.ordersAwaitingFulfillment ?? 0} awaiting fulfillment`}
          icon={<ShoppingCart className="h-4 w-4" />}
          href="/orders"
        />
      </section>

      {/* Secondary metrics */}
      <section aria-label="Secondary business metrics" className="grid gap-2.5 grid-cols-2 xl:grid-cols-4">
        <MetricCard
          compact
          label="Estimated Revenue"
          value={m ? formatCurrency(m.salesRevenue, currency) : "—"}
          subtext={
            m && m.salesRevenue === null ? "No completed sales yet" : "Excludes canceled orders"
          }
          icon={<TrendingUp className="h-3.5 w-3.5" />}
          href="/reports"
          tone="success"
        />
        <MetricCard
          compact
          label="Pending Actions"
          value={m ? pendingActionsCount.toLocaleString() : "—"}
          subtext="Review, fulfillment, listing errors"
          icon={<AlertTriangle className="h-3.5 w-3.5" />}
          href="/scanning"
          tone={pendingActionsCount > 0 ? "warning" : "default"}
        />
        <MetricCard
          compact
          label="Cards Awaiting Review"
          value={m ? m.cardsRequiringReview.toLocaleString() : "—"}
          subtext="Scans with uncertain matches"
          icon={<Activity className="h-3.5 w-3.5" />}
          href="/scanning"
          tone={m && m.cardsRequiringReview > 0 ? "warning" : "default"}
        />
        <MetricCard
          compact
          label="Marketplace Status"
          value={connectedChannels > 0 ? `${connectedChannels} connected` : "Not connected"}
          subtext={
            m && m.failedListings > 0
              ? `${m.failedListings} listing error(s)`
              : "Channels ready for listings"
          }
          icon={<Store className="h-3.5 w-3.5" />}
          href="/marketplaces"
          tone={connectedChannels > 0 ? "success" : "default"}
        />
      </section>

      {m && (
        <Link
          href="/inventory?duplicates=1"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3 shadow-xs transition-colors hover:bg-muted/40"
        >
          <div className="flex items-center gap-2.5">
            <Copy className="h-4 w-4 text-primary" />
            <div>
              <p className="text-sm font-medium">
                Potential duplicates: {m.potentialDuplicateGroups.toLocaleString()} group
                {m.potentialDuplicateGroups === 1 ? "" : "s"}
              </p>
              <p className="text-xs text-muted-foreground">
                Review duplicate records before combining. Nothing is merged automatically.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
            Review
            <ArrowRight className="h-3 w-3" />
          </span>
        </Link>
      )}

      {health.length > 0 && (
        <Card className="shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <div>
              <CardTitle className="text-sm font-semibold">Inventory Health</CardTitle>
              <CardDescription className="text-xs">
                Inventory issues grouped for cleanup. Each metric opens the affected records.
              </CardDescription>
            </div>
            <SectionLink href="/inventory/cleanup" label="Open Cleanup" />
          </CardHeader>
          <CardContent className="grid gap-2 pt-0 sm:grid-cols-2 xl:grid-cols-4">
            {health.map((metric) => {
              const Icon = healthIcon(metric.id);
              return (
                <Link
                  key={metric.id}
                  href={metric.href}
                  className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs transition-colors hover:border-primary/35 hover:bg-accent/50"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon
                      className={`h-3.5 w-3.5 shrink-0 ${
                        metric.tone === "danger"
                          ? "text-destructive"
                          : metric.tone === "warning"
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-muted-foreground"
                      }`}
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{metric.label}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {metric.description}
                      </span>
                    </span>
                  </span>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                      metric.tone === "danger"
                        ? "bg-destructive/10 text-destructive"
                        : metric.tone === "warning"
                          ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                          : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {metric.count.toLocaleString()}
                  </span>
                </Link>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Action Center + Recent Scanning + Recent Orders */}
      <div className="grid gap-4 lg:grid-cols-12">
        <Card className="shadow-xs lg:col-span-5">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <div>
              <CardTitle className="text-sm font-semibold">Action Center</CardTitle>
              <CardDescription className="text-xs">
                Tasks that need attention now.
              </CardDescription>
            </div>
            <BadgeCount count={pendingActionsCount} />
          </CardHeader>
          <CardContent className="space-y-2 pt-0">
            {pendingActionsCount === 0 && (m?.failedListings ?? 0) === 0 ? (
              <EmptyState
                compact
                icon={<CheckCircle2 className="h-4 w-4 text-emerald-600" />}
                title="All caught up"
                description="No scans need review, no orders await fulfillment, and no listings have errors."
              />
            ) : (
              <>
                <ActionRow
                  href="/scanning"
                  icon={<ScanLine className="h-4 w-4 text-primary" />}
                  label="Unidentified or low-confidence scans"
                  count={m?.cardsRequiringReview ?? 0}
                  tone={m && m.cardsRequiringReview > 0 ? "warning" : "default"}
                />
                <ActionRow
                  href="/orders"
                  icon={<PackageOpen className="h-4 w-4 text-primary" />}
                  label="Orders awaiting fulfillment"
                  count={m?.ordersAwaitingFulfillment ?? 0}
                  tone={m && m.ordersAwaitingFulfillment > 0 ? "warning" : "default"}
                />
                <ActionRow
                  href="/listings"
                  icon={<AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />}
                  label="Listings with sync errors"
                  count={m?.failedListings ?? 0}
                  tone={m && m.failedListings > 0 ? "danger" : "default"}
                />
              </>
            )}
          </CardContent>
        </Card>

        <Card className="shadow-xs lg:col-span-4">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <div>
              <CardTitle className="text-sm font-semibold">Recent Scanning Activity</CardTitle>
              <CardDescription className="text-xs">
                Scan sessions with pending actions and unimported cards.
              </CardDescription>
            </div>
            <SectionLink href="/scanning" label="Open scanner" />
          </CardHeader>
          <CardContent className="pt-0">
            {activity && activity.recentScanSessions.length > 0 ? (
              <div className="divide-y">
                {activity.recentScanSessions.slice(0, 5).map((sess) => (
                  <Link
                    key={sess.sessionId}
                    href={`/scanning?session=${encodeURIComponent(sess.sessionId)}`}
                    className="flex items-start justify-between gap-2 py-2.5 first:pt-0 last:pb-0 rounded-md transition-colors hover:bg-accent/40 -mx-1.5 px-1.5"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-xs font-semibold">
                          {sess.name}
                        </p>
                        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                          #{sess.shortId}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="text-muted-foreground tabular-nums">
                          {sess.totalCards} card{sess.totalCards === 1 ? "" : "s"}
                        </span>
                        {sess.needsActionCount > 0 && (
                          <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300 tabular-nums">
                            {sess.needsActionCount} need action
                          </span>
                        )}
                        {sess.notInInventoryCount > 0 ? (
                          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary tabular-nums">
                            {sess.notInInventoryCount} not in inventory
                          </span>
                        ) : sess.totalCards > 0 ? (
                          <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                            All in inventory
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <StatusBadge status={sess.status} />
                      <span className="text-[10px] text-muted-foreground">
                        {formatDateTime(sess.updatedAt)}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <EmptyState
                compact
                icon={<ScanLine className="h-4 w-4" />}
                title="No scan sessions yet"
                description="Start a session, upload images, or pair a phone with the mobile QR code."
                action={
                  <Button size="xs" nativeButton={false} render={<Link href="/scanning" />}>
                    Start Scanning
                  </Button>
                }
              />
            )}
          </CardContent>
        </Card>

        <Card className="shadow-xs lg:col-span-3">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <div>
              <CardTitle className="text-sm font-semibold">Recent Orders</CardTitle>
              <CardDescription className="text-xs">
                Latest marketplace orders.
              </CardDescription>
            </div>
            <SectionLink href="/orders" label="All" />
          </CardHeader>
          <CardContent className="pt-0">
            {activity && activity.recentOrders.length > 0 ? (
              <div className="divide-y">
                {activity.recentOrders.slice(0, 5).map((order) => (
                  <div key={order.id} className="flex items-start justify-between gap-2 py-2 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium uppercase">
                        {order.marketplace}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        #{order.externalOrderId} · {formatDate(order.orderDate)}
                      </p>
                      <StatusBadge status={order.orderStatus} className="mt-1" />
                    </div>
                    <p className="shrink-0 text-xs font-semibold tabular-nums">
                      {formatCurrency(order.totalValue, order.currency)}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                compact
                icon={<ShoppingCart className="h-4 w-4" />}
                title="No orders yet"
                description="Orders from connected channels will appear here."
              />
            )}
          </CardContent>
        </Card>
      </div>

      {/* Inventory Overview + Sales Performance */}
      <div className="grid gap-4 lg:grid-cols-12">
        <Card className="shadow-xs lg:col-span-5">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <div>
              <CardTitle className="text-sm font-semibold">Inventory Overview</CardTitle>
              <CardDescription className="text-xs">
                {m ? `${totalGameUnits.toLocaleString()} unit(s) across ${activity?.inventoryByGame.length ?? 0} game(s)` : "Stock by game."}
              </CardDescription>
            </div>
            <SectionLink href="/inventory" label="Inventory" />
          </CardHeader>
          <CardContent className="pt-0">
            {activity && activity.inventoryByGame.length > 0 ? (
              <div className="space-y-2.5">
                {activity.inventoryByGame.slice(0, 5).map((game) => (
                  <div key={game.gameSlug} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium">{game.gameSlug}</span>
                      <span className="text-muted-foreground tabular-nums">
                        {game.units.toLocaleString()} units · {formatCurrency(game.value, currency)}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all duration-300"
                        style={{ width: `${Math.max(3, Math.round((game.units / maxGameUnits) * 100))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                compact
                icon={<Boxes className="h-4 w-4" />}
                title="Your inventory is ready"
                description="Import a CSV, scan cards, or add your first item manually."
                action={
                  <Button size="xs" nativeButton={false} render={<Link href="/inventory" />}>
                    Open Inventory
                  </Button>
                }
              />
            )}
          </CardContent>
        </Card>

        <Card className="shadow-xs lg:col-span-7">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <div>
              <CardTitle className="text-sm font-semibold">Sales Performance</CardTitle>
              <CardDescription className="text-xs">
                Revenue excludes canceled orders. Workspace currency: {currency}.
              </CardDescription>
            </div>
            <SectionLink href="/reports" label="Analytics" />
          </CardHeader>
          <CardContent className="space-y-4 pt-0">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-md border p-2.5">
                <p className="text-[11px] text-muted-foreground">Estimated Revenue</p>
                <p className="mt-0.5 text-base font-semibold tabular-nums">
                  {m ? formatCurrency(m.salesRevenue, currency) : "—"}
                </p>
              </div>
              <div className="rounded-md border p-2.5">
                <p className="text-[11px] text-muted-foreground">Awaiting Fulfillment</p>
                <p className="mt-0.5 text-base font-semibold tabular-nums">
                  {m ? m.ordersAwaitingFulfillment : "—"}
                </p>
              </div>
              <div className="rounded-md border p-2.5">
                <p className="text-[11px] text-muted-foreground">Active Listings</p>
                <p className="mt-0.5 text-base font-semibold tabular-nums">
                  {m ? m.activeListings : "—"}
                </p>
              </div>
              <div className="rounded-md border p-2.5">
                <p className="text-[11px] text-muted-foreground">Connected Channels</p>
                <p className="mt-0.5 text-base font-semibold tabular-nums">
                  {connectedChannels}
                </p>
              </div>
            </div>
            {salesRows.length > 0 ? (
              <div className="space-y-2">
                {salesRows.slice(0, 5).map((row) => (
                  <div key={row.marketplace} className="flex items-center gap-2.5">
                    <span className="w-24 shrink-0 truncate text-xs font-medium uppercase">
                      {row.marketplace}
                    </span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-emerald-500/80 transition-all duration-300"
                        style={{ width: `${Math.max(4, Math.round((row.revenue / maxMarketplaceRevenue) * 100))}%` }}
                      />
                    </div>
                    <span className="w-28 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                      {formatCurrency(row.revenue, currency)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                No completed sales in {currency} yet. Sales by marketplace will appear after orders sync.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function healthIcon(id: string) {
  switch (id) {
    case "potential_duplicates":
      return Copy;
    case "missing_card_details":
      return AlertTriangle;
    case "unassigned_locations":
      return Boxes;
    case "marketplace_sync_errors":
      return Store;
    case "oversell_risks":
      return TrendingUp;
    case "duplicate_marketplace_listings":
      return Layers;
    case "missing_acquisition_costs":
      return DollarSign;
    default:
      return Activity;
  }
}

function BadgeCount({ count }: { count: number }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
        count > 0
          ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
          : "bg-muted text-muted-foreground"
      }`}
    >
      {count} pending
    </span>
  );
}

function ActionRow({
  href,
  icon,
  label,
  count,
  tone = "default",
}: {
  href: string;
  icon: React.ReactNode;
  label: string;
  count: number;
  tone?: "default" | "warning" | "danger";
}) {
  return (
    <Link
      href={href}
      className="flex items-center justify-between rounded-md border px-3 py-2 text-xs transition-all duration-150 hover:border-primary/35 hover:bg-accent/50"
    >
      <span className="flex items-center gap-2.5 font-medium">
        {icon}
        {label}
      </span>
      <span className="flex items-center gap-2">
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
            tone === "danger"
              ? "bg-destructive/10 text-destructive"
              : tone === "warning"
                ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                : "bg-muted text-muted-foreground"
          }`}
        >
          {count}
        </span>
        <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
      </span>
    </Link>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<PageLoadingSkeleton cards={4} />}>
      <DashboardContent />
    </Suspense>
  );
}
