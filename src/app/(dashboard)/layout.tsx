import { Suspense } from "react";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { PageLoadingSkeleton } from "@/components/shared/loading-skeleton";
import { getTenantContext } from "@/lib/tenant/context";

async function DashboardShellLoader({
  children,
}: {
  children: React.ReactNode;
}) {
  const tenant = await getTenantContext();
  return <DashboardShell tenant={tenant}>{children}</DashboardShell>;
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen w-full bg-background p-4 lg:p-6">
          <div className="mx-auto w-full max-w-[1600px]">
            <PageLoadingSkeleton />
          </div>
        </div>
      }
    >
      <DashboardShellLoader>{children}</DashboardShellLoader>
    </Suspense>
  );
}
