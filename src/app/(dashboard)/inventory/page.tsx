import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { InventoryWorkspace } from "@/components/inventory/inventory-workspace";
import { DEFAULT_USER_PREFERENCES } from "@/lib/settings/preferences";
import { PageLoadingSkeleton } from "@/components/shared/loading-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Inventory" };

async function InventoryContent() {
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
          to manage inventory.
        </AlertDescription>
      </Alert>
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data: locations } = supabase
    ? await supabase
        .from("inventory_locations")
        .select("id, code, path")
        .eq("business_id", tenant.activeBusiness.id)
        .eq("is_archived", false)
        .order("path", { ascending: true })
    : { data: [] };

  return (
    <InventoryWorkspace
      locations={locations ?? []}
      businessName={tenant.activeBusiness.name}
      baseCurrency={tenant.activeBusiness.base_currency || "USD"}
      preferences={tenant.user?.preferences ?? DEFAULT_USER_PREFERENCES}
    />
  );
}

export default function InventoryPage() {
  return (
    <Suspense fallback={<PageLoadingSkeleton cards={4} />}>
      <InventoryContent />
    </Suspense>
  );
}
