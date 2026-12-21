import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { InventoryLocationRecord } from "@/lib/inventory/helpers";
import { LocationsWorkspace } from "@/components/inventory/locations-workspace";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Inventory Locations" };

async function LocationsContent() {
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
          to manage inventory locations.
        </AlertDescription>
      </Alert>
    );
  }

  const supabase = await createSupabaseServerClient();
  const [{ data: locs }, { data: stock }] = supabase
    ? await Promise.all([
        supabase
          .from("inventory_locations")
          .select("*")
          .eq("business_id", tenant.activeBusiness.id)
          .eq("is_archived", false)
          .order("path", { ascending: true }),
        supabase
          .from("inventory_items")
          .select("location_id, quantity")
          .eq("business_id", tenant.activeBusiness.id)
          .not("location_id", "is", null),
      ])
    : [{ data: [] }, { data: [] }];

  const statsMap = new Map<string, { itemCount: number; totalQty: number }>();
  for (const row of stock ?? []) {
    if (!row.location_id) continue;
    const prev = statsMap.get(row.location_id) ?? { itemCount: 0, totalQty: 0 };
    prev.itemCount += 1;
    prev.totalQty += Number(row.quantity ?? 0);
    statsMap.set(row.location_id, prev);
  }

  const enriched: InventoryLocationRecord[] = (locs ?? []).map((loc) => ({
    ...(loc as InventoryLocationRecord),
    item_count: statsMap.get(loc.id)?.itemCount ?? 0,
    total_quantity: statsMap.get(loc.id)?.totalQty ?? 0,
  }));

  return (
    <LocationsWorkspace
      initialLocations={enriched}
      businessName={tenant.activeBusiness.name}
    />
  );
}

export default function LocationsPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-sm text-muted-foreground">
          Loading locations...
        </div>
      }
    >
      <LocationsContent />
    </Suspense>
  );
}
