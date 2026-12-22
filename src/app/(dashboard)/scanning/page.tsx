import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getConfiguredVisionProvider } from "@/lib/scanning/vision";
import { DEFAULT_USER_PREFERENCES } from "@/lib/settings/preferences";
import { ScanningWorkspace } from "@/components/scanning/scanning-workspace";
import type { ScanSessionRecord } from "@/components/scanning/types";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Scanning" };

async function ScanningContent({
  searchParams,
}: {
  searchParams: Promise<{ session?: string }>;
}) {
  const [tenant, resolvedParams] = await Promise.all([
    getTenantContext(),
    searchParams,
  ]);

  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return (
      <Alert>
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Business Workspace Required</AlertTitle>
        <AlertDescription className="text-xs">
          Sign in and create or select a business workspace on the{" "}
          <Link href="/dashboard" className="underline font-medium">
            Dashboard
          </Link>{" "}
          to start scanning cards.
        </AlertDescription>
      </Alert>
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data: sessions } = supabase
    ? await supabase
        .from("scan_sessions")
        .select("*")
        .eq("business_id", tenant.activeBusiness.id)
        .order("created_at", { ascending: false })
        .limit(50)
    : { data: [] };

  return (
    <ScanningWorkspace
      initialSessions={(sessions as ScanSessionRecord[] | null) ?? []}
      initialSessionId={resolvedParams?.session ?? null}
      visionProvider={getConfiguredVisionProvider()}
      businessName={tenant.activeBusiness.name}
      preferences={tenant.user?.preferences ?? DEFAULT_USER_PREFERENCES}
    />
  );
}

export default function ScanningPage({
  searchParams,
}: {
  searchParams: Promise<{ session?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-sm text-muted-foreground">
          Loading scanning workspace...
        </div>
      }
    >
      <ScanningContent searchParams={searchParams} />
    </Suspense>
  );
}
