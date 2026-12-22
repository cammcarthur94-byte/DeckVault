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

  const baseCurrency = tenant.activeBusiness.base_currency || "USD";
  const supabase = await createSupabaseServerClient();
  const [{ data: inv }, { data: orders }, { data: scans }, { data: listings }] =
    supabase
      ? await Promise.all([
          supabase
            .from("inventory_items")
            .select(
              "game_slug, rarity, set_name, condition, finish, quantity, reserved_quantity, estimated_market_value, acquisition_cost, currency, archived_at, merged_into_item_id, location:inventory_locations(path)"
            )
            .eq("business_id", tenant.activeBusiness.id),
          supabase
            .from("orders")
            .select("marketplace, order_status, total_value, order_date, currency")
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
        ])
      : [{ data: [] }, { data: [] }, { data: [] }, { data: [] }];

  // Only active inventory records count. Archived and merged rows are excluded
  // so Analytics matches Dashboard stock definitions.
  const inventory: AnalyticsInventoryRow[] = (inv ?? [])
    .filter((row) => !row.archived_at && !row.merged_into_item_id)
    .map((row) => {
      const loc = Array.isArray(row.location) ? row.location[0] : row.location;
      return {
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
      };
    });

  // Active listings use the same dedupe rule as the Dashboard: one listing per
  // account + external listing ID, so duplicate DB rows do not inflate counts.
  const activeListingKeys = new Set<string>();
  (listings ?? []).forEach((row, index) => {
    const ext = (row.external_listing_id || row.external_product_id || "").trim();
    activeListingKeys.add(`${row.connection_id}::${ext || `row:${index}`}`);
  });

  const orderRows: AnalyticsOrderRow[] = (orders ?? []).map((o) => ({
    marketplace: o.marketplace,
    order_status: o.order_status,
    total_value: Number(o.total_value ?? 0),
    order_date: o.order_date,
    currency: o.currency || baseCurrency,
  }));

  const scanRows: AnalyticsScanRow[] = (scans ?? []).map((s) => ({
    status: s.status,
    created_at: s.created_at,
  }));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Analytics"
        description={`${tenant.activeBusiness.name} · Revenue trends, inventory valuation, recognition, and marketplace performance.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Analytics" },
        ]}
      />
      <AnalyticsWorkspace
        inventory={inventory}
        orders={orderRows}
        scans={scanRows}
        activeListings={activeListingKeys.size}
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
