import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { DuplicateManagementView } from "@/components/inventory/duplicate-management-view";
import { RecentCombinesPanel } from "@/components/inventory/recent-combines-panel";
import { PageHeader } from "@/components/shared/page-header";
import { PageLoadingSkeleton } from "@/components/shared/loading-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Find Duplicates" };

async function FindDuplicatesContent() {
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
          to manage duplicate inventory.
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
    <div className="space-y-4">
      <PageHeader
        title="Find Duplicates"
        description={`${tenant.activeBusiness.name} · Review compatible duplicate groups, choose location handling, and combine records safely.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Inventory", href: "/inventory" },
          { label: "Find Duplicates" },
        ]}
      />
      <DuplicateManagementView locations={locations ?? []} standalone />
      <RecentCombinesPanel />
    </div>
  );
}

export default function FindDuplicatesPage() {
  return (
    <Suspense fallback={<PageLoadingSkeleton cards={3} />}>
      <FindDuplicatesContent />
    </Suspense>
  );
}
