import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { PickListsWorkspace } from "@/components/orders/pick-lists-workspace";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Pick Lists" };

async function PickListsContent() {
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
          to manage pick lists.
        </AlertDescription>
      </Alert>
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data } = supabase
    ? await supabase
        .from("pick_lists")
        .select(
          `
          *,
          items:pick_list_items(
            id,
            location_path,
            quantity_required,
            quantity_picked,
            is_picked,
            picked_at,
            order:orders(external_order_id, marketplace),
            order_item:order_items(sku, card_name, card_number)
          )
        `
        )
        .eq("business_id", tenant.activeBusiness.id)
        .order("created_at", { ascending: false })
        .limit(50)
    : { data: [] };

  return (
    <PickListsWorkspace
      initialPickLists={(data as never) ?? []}
      businessName={tenant.activeBusiness.name}
    />
  );
}

export default function PickListsPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-sm text-muted-foreground">
          Loading pick lists...
        </div>
      }
    >
      <PickListsContent />
    </Suspense>
  );
}
