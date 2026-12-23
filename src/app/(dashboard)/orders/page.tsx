import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { OrdersWorkspace } from "@/components/orders/orders-workspace";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Orders" };

async function OrdersContent() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return (
      <Alert>
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Business Workspace Required</AlertTitle>
        <AlertDescription className="text-xs">
          Sign in and select a business workspace on the{" "}
          <Link href="/dashboard" className="underline font-medium">
            Dashboard
          </Link>{" "}
          to manage orders.
        </AlertDescription>
      </Alert>
    );
  }

  const supabase = await createSupabaseServerClient();
  const [ordersResult, invResult] = supabase
    ? await Promise.all([
        supabase
          .from("orders")
          .select("*, items:order_items(*)")
          .eq("business_id", tenant.activeBusiness.id)
          .order("order_date", { ascending: false })
          .limit(150),
        supabase
          .from("inventory_items")
          .select(
            "id, sku, card_name, quantity, reserved_quantity, listing_price, estimated_market_value"
          )
          .eq("business_id", tenant.activeBusiness.id)
          .gt("quantity", 0)
          .order("card_name", { ascending: true })
          .limit(150),
      ])
    : [{ data: [], error: null }, { data: [], error: null }];

  if (ordersResult.error) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Could not load orders</AlertTitle>
        <AlertDescription className="text-xs">
          {ordersResult.error.message || "The orders query failed."} Reload the page to try again.
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-3">
      {invResult.error ? (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Inventory picker limited</AlertTitle>
          <AlertDescription className="text-xs">
            Available inventory could not be loaded: {invResult.error.message}
          </AlertDescription>
        </Alert>
      ) : null}
      <OrdersWorkspace
        initialOrders={(ordersResult.data as never) ?? []}
        inventoryItems={invResult.data ?? []}
        businessName={tenant.activeBusiness.name}
        baseCurrency={tenant.activeBusiness.base_currency || "USD"}
      />
    </div>
  );
}

export default function OrdersPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-sm text-muted-foreground">
          Loading orders...
        </div>
      }
    >
      <OrdersContent />
    </Suspense>
  );
}
