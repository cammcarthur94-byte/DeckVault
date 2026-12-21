import { Suspense } from "react";
import { DashboardShell } from "@/components/layout/dashboard-shell";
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
        <div className="min-h-screen w-full bg-muted/20 flex items-center justify-center text-sm text-muted-foreground">
          Loading workspace...
        </div>
      }
    >
      <DashboardShellLoader>{children}</DashboardShellLoader>
    </Suspense>
  );
}
