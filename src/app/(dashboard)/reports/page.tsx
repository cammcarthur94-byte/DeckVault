import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  AnalyticsInventoryRow,
  AnalyticsOrderRow,
  AnalyticsScanRow,
} from "@/lib/analytics/reports";
import { AnalyticsWorkspace } from "@/components/analytics/analytics-workspace";
import { PageHeader } from "@/components/shared/page-header";
import { PageLoadingSkeleton } from "@/components/shared/loading-skeleton";
import { extractConnectionFeeOverride } from "@/lib/marketplaces/fee-schedules";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Reports & Analytics" };

async function ReportsContent() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return (
      <Alert>
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Business Workspace Required</AlertTitle>
        <AlertDescription className="text-xs">
          Sign in and select a business workspace on the{" "}
          <Link href="/dashboard" className="font-medium underline">
            Dashboard
          </Link>{" "}
          to view analytics and reports.
        </AlertDescription>
      </Alert>
    );
  }

  const baseCurrency = (tenant.activeBusiness.base_currency || "USD").toUpperCase();
  const supabase = await createSupabaseServerClient();
  const [invRes, ordersRes, scansRes, listingsRes, connRes] = supabase
    ? await Promise.all([
        supabase
          .from("inventory_items")
          .select(
            "id, sku, card_name, card_number, game_slug, rarity, set_name, condition, finish, quantity, reserved_quantity, estimated_market_value, acquisition_cost, currency, archived_at, merged_into_item_id, created_at, location:inventory_locations(path)"
          )
          .eq("business_id", tenant.activeBusiness.id),
        supabase
          .from("orders")
          .select(
            "id, connection_id, marketplace, order_status, total_value, order_date, currency, items:order_items(inventory_item_id, quantity, unit_price)"
          )
          .eq("business_id", tenant.activeBusiness.id),
        supabase
          .from("scan_items")
          .select("status, created_at")
          .eq("business_id", tenant.activeBusiness.id),
        supabase
          .from("marketplace_listings")
          .select("connection_id, external_listing_id, external_product_id")
          .eq("business_id", tenant.activeBusiness.id)
          .eq("status", "active"),
        supabase
          .from("marketplace_connections")
          .select(
            "id, provider, region, settings, account_identifier, shop_domain, status, last_synced_at"
          )
          .eq("business_id", tenant.activeBusiness.id),
      ])
    : [
        { data: [] },
        { data: [] },
        { data: [] },
        { data: [] },
        { data: [] },
      ];

  const loadErrors = [
    invRes.error ? `Inventory: ${invRes.error.message}` : null,
    ordersRes.error ? `Orders: ${ordersRes.error.message}` : null,
    scansRes.error ? `Scans: ${scansRes.error.message}` : null,
    listingsRes.error ? `Listings: ${listingsRes.error.message}` : null,
    connRes.error ? `Marketplace connections: ${connRes.error.message}` : null,
  ].filter((value): value is string => Boolean(value));

  const rawInventory = invRes.data ?? [];
  const costByItemId = new Map<string, number | null>();
  const cardInfoById = new Map<
    string,
    { card_name: string | null; game_slug: string | null; condition: string | null }
  >();
  for (const row of rawInventory) {
    costByItemId.set(
      String(row.id),
      row.acquisition_cost !== null && row.acquisition_cost !== undefined
        ? Number(row.acquisition_cost)
        : null
    );
    cardInfoById.set(String(row.id), {
      card_name: row.card_name ?? null,
      game_slug: row.game_slug ?? null,
      condition: row.condition ?? null,
    });
  }

  // Only active inventory records count. Archived and merged rows are excluded
  // so Analytics matches Dashboard stock definitions.
  const inventory: AnalyticsInventoryRow[] = rawInventory
    .filter((row) => !row.archived_at && !row.merged_into_item_id)
    .map((row) => {
      const loc = Array.isArray(row.location) ? row.location[0] : row.location;
      return {
        id: String(row.id),
        sku: row.sku ?? null,
        card_name: row.card_name ?? null,
        card_number: row.card_number ?? null,
        game_slug: row.game_slug,
        rarity: row.rarity,
        set_name: row.set_name ?? null,
        condition: row.condition ?? null,
        finish: row.finish ?? null,
        quantity: Number(row.quantity ?? 0),
        reserved_quantity: Number(row.reserved_quantity ?? 0),
        estimated_market_value:
          row.estimated_market_value !== null
            ? Number(row.estimated_market_value)
            : null,
        acquisition_cost:
          row.acquisition_cost !== null ? Number(row.acquisition_cost) : null,
        location_path: loc?.path ?? null,
        currency: row.currency || baseCurrency,
        created_at: row.created_at ?? null,
      };
    });

  const connectionRows = connRes.data ?? [];
  const regionByConnection = new Map<string, string>();
  const feeOverrideByConnection = new Map<
    string,
    ReturnType<typeof extractConnectionFeeOverride>
  >();
  const currencyRegionFallback: Record<string, string> = {
    CAD: "CA",
    GBP: "GB",
    AUD: "AU",
  };
  for (const conn of connectionRows) {
    const id = String(conn.id ?? "");
    const region = String(conn.region ?? "").trim().toUpperCase();
    if (region) regionByConnection.set(id, region);
    feeOverrideByConnection.set(
      id,
      extractConnectionFeeOverride(
        (conn.settings ?? null) as Record<string, unknown> | null
      )
    );
  }

  // Active listings use the same dedupe rule as the Dashboard: one listing per
  // account + external listing ID, so duplicate DB rows do not inflate counts.
  const activeListingKeys = new Set<string>();
  const activeByConnection = new Map<string, number>();
  (listingsRes.data ?? []).forEach((row, index) => {
    const ext = (row.external_listing_id || row.external_product_id || "").trim();
    const key = `${row.connection_id}::${ext || `row:${index}`}`;
    if (activeListingKeys.has(key)) return;
    activeListingKeys.add(key);
    const connId = String(row.connection_id ?? "");
    activeByConnection.set(connId, (activeByConnection.get(connId) ?? 0) + 1);
  });

  const orderRows: AnalyticsOrderRow[] = (ordersRes.data ?? []).map((o) => {
    const rawItems = Array.isArray(o.items) ? o.items : o.items ? [o.items] : [];
    const items = rawItems.map((item) => {
      const record = item as {
        inventory_item_id?: string | null;
        quantity?: number | null;
        unit_price?: number | null;
      };
      const info = record.inventory_item_id
        ? cardInfoById.get(String(record.inventory_item_id))
        : null;
      return {
        quantity: Number(record.quantity ?? 1),
        unit_price: Number(record.unit_price ?? 0),
        acquisition_cost: record.inventory_item_id
          ? costByItemId.get(String(record.inventory_item_id)) ?? null
          : null,
        card_name: info?.card_name ?? null,
        game_slug: info?.game_slug ?? null,
        condition: info?.condition ?? null,
        inventory_item_id: record.inventory_item_id
          ? String(record.inventory_item_id)
          : null,
      };
    });
    const connectionId = String(o.connection_id ?? "");
    const orderCurrency = (o.currency || baseCurrency).trim().toUpperCase();
    const region =
      regionByConnection.get(connectionId) ||
      currencyRegionFallback[orderCurrency] ||
      "US";
    return {
      id: o.id ? String(o.id) : null,
      marketplace: o.marketplace,
      order_status: o.order_status,
      total_value: Number(o.total_value ?? 0),
      order_date: o.order_date,
      currency: orderCurrency,
      region,
      connection_fee_override: feeOverrideByConnection.get(connectionId) ?? null,
      items,
    };
  });

  const scanRows: AnalyticsScanRow[] = (scansRes.data ?? []).map((s) => ({
    status: s.status,
    created_at: s.created_at,
  }));

  const marketplaces = connectionRows.map((conn) => {
    const rawName = String(
      conn.shop_domain || conn.account_identifier || "Connected account"
    );
    return {
      id: String(conn.id),
      provider: String(conn.provider),
      accountLabel: rawName.replace(/^https?:\/\//, ""),
      status: String(conn.status || "disconnected"),
      activeListings: activeByConnection.get(String(conn.id)) ?? 0,
      lastSyncedAt: conn.last_synced_at ? String(conn.last_synced_at) : null,
    };
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Analytics"
        description={`${tenant.activeBusiness.name} · Sales, profit, inventory, marketplaces, and scanning.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Analytics" },
        ]}
      />
      {loadErrors.length > 0 ? (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Some analytics data could not be loaded</AlertTitle>
          <AlertDescription className="text-xs">
            {loadErrors.join(" ")} Charts and totals may be incomplete until the failed queries succeed.
          </AlertDescription>
        </Alert>
      ) : null}
      <AnalyticsWorkspace
        inventory={inventory}
        orders={orderRows}
        scans={scanRows}
        activeListings={activeListingKeys.size}
        marketplaces={marketplaces}
        baseCurrency={baseCurrency}
        businessName={tenant.activeBusiness.name}
      />
    </div>
  );
}

export default function ReportsPage() {
  return (
    <Suspense fallback={<PageLoadingSkeleton cards={4} />}>
      <ReportsContent />
    </Suspense>
  );
}
