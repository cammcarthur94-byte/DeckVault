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
  const [{ data: inv }, { data: orders }, { data: scans }] = supabase
    ? await Promise.all([
        supabase
          .from("inventory_items")
          .select(
            "game_slug, rarity, quantity, estimated_market_value, acquisition_cost, currency, location:inventory_locations(path)"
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
      ])
    : [{ data: [] }, { data: [] }, { data: [] }];

  const inventory: AnalyticsInventoryRow[] = (inv ?? []).map((row) => {
    const loc = Array.isArray(row.location) ? row.location[0] : row.location;
    return {
      game_slug: row.game_slug,
      rarity: row.rarity,
      quantity: Number(row.quantity ?? 0),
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
