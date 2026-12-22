import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { loadDashboardOverview } from "@/lib/dashboard/overview";
import { CreateFirstBusinessCard } from "@/components/dashboard/create-first-business-card";
import { DashboardWorkspace } from "@/components/dashboard/dashboard-workspace";
import { PageHeader } from "@/components/shared/page-header";
import { PageLoadingSkeleton } from "@/components/shared/loading-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = {
  title: "Dashboard",
};

async function DashboardContent({
  preset,
  from,
  to,
}: {
  preset?: string;
  from?: string;
  to?: string;
}) {
  const tenant = await getTenantContext();

  if (tenant.status === "no_business") {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Welcome to DeckLedger"
          description="Create your business workspace to start scanning cards, organizing inventory, and publishing listings."
        />
        {tenant.errorMessage && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Workspace Setup Notice</AlertTitle>
            <AlertDescription className="text-xs">
              {tenant.errorMessage}
            </AlertDescription>
          </Alert>
        )}
        <CreateFirstBusinessCard />
      </div>
    );
  }

  if (tenant.status === "unconfigured" || !tenant.activeBusiness) {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Operations Overview"
          description="Live inventory value, active listings, open orders, and tasks needing attention."
        />
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Workspace Connection Required</AlertTitle>
          <AlertDescription className="text-xs">
            Configure your Supabase environment variables to activate live
            business data and sign-in. Review connection readiness in{" "}
            <Link href="/settings" className="font-medium underline">
              Workspace Settings
            </Link>
            .
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const currency = tenant.activeBusiness.base_currency || "USD";
  const result = await loadDashboardOverview({
    businessId: tenant.activeBusiness.id,
    businessName: tenant.activeBusiness.name,
    currency,
    preset: preset || "30d",
    from: from || null,
    to: to || null,
  });

  if (result.error || !result.data) {
    return (
      <div className="space-y-5">
        <PageHeader
          title={tenant.activeBusiness.name}
          description="Business performance, marketplace health, and prioritized actions."
        />
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Could not load dashboard</AlertTitle>
          <AlertDescription className="text-xs">
            {result.error || "An unexpected error occurred loading workspace data."}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <DashboardWorkspace
      initialData={result.data}
      businessName={tenant.activeBusiness.name}
    />
  );
}

async function DashboardPageContent({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; from?: string; to?: string }>;
}) {
  const params = await searchParams;
  return (
    <DashboardContent
      preset={params?.range}
      from={params?.from}
      to={params?.to}
    />
  );
}

export default function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; from?: string; to?: string }>;
}) {
  return (
    <Suspense fallback={<PageLoadingSkeleton cards={5} />}>
      <DashboardPageContent searchParams={searchParams} />
    </Suspense>
  );
}
