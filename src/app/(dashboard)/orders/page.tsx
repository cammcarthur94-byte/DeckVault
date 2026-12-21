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
  const [{ data: orders }, { data: invItems }] = supabase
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
    : [{ data: [] }, { data: [] }];

  return (
    <OrdersWorkspace
      initialOrders={(orders as never) ?? []}
      inventoryItems={invItems ?? []}
      businessName={tenant.activeBusiness.name}
      baseCurrency={tenant.activeBusiness.base_currency || "USD"}
    />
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
