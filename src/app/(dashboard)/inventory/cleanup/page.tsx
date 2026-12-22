import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadInventoryCleanupReport } from "@/lib/inventory/cleanup-server";
import type { InventoryCleanupReport } from "@/lib/inventory/cleanup";
import { InventoryCleanupView } from "@/components/inventory/inventory-cleanup-view";
import { PageHeader } from "@/components/shared/page-header";
import { PageLoadingSkeleton } from "@/components/shared/loading-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Inventory Cleanup" };

async function CleanupContent({ category }: { category?: string }) {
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
          to review inventory cleanup items.
        </AlertDescription>
      </Alert>
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return (
      <Alert>
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Workspace Connection Required</AlertTitle>
        <AlertDescription className="text-xs">
          Configure Supabase to load inventory cleanup items.
        </AlertDescription>
      </Alert>
    );
  }

  let report: InventoryCleanupReport;
  try {
    report = await loadInventoryCleanupReport(
      supabase,
      tenant.activeBusiness.id
    );
  } catch (error) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Could not load inventory cleanup</AlertTitle>
        <AlertDescription className="text-xs">
          {error instanceof Error
            ? error.message
            : "Unexpected error while loading inventory cleanup."}
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inventory Cleanup"
        description={`${tenant.activeBusiness.name} · Work through duplicates, missing details, unassigned locations, marketplace conflicts, and missing costs.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Inventory", href: "/inventory" },
          { label: "Cleanup" },
        ]}
      />
      <InventoryCleanupView report={report} initialCategory={category ?? null} />
    </div>
  );
}

async function CleanupPageContent({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const params = await searchParams;
  return <CleanupContent category={params?.category} />;
}

export default function InventoryCleanupPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  return (
    <Suspense fallback={<PageLoadingSkeleton cards={3} />}>
      <CleanupPageContent searchParams={searchParams} />
    </Suspense>
  );
}
