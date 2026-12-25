import { Suspense } from "react";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadPickLists } from "@/lib/orders/picking";
import { PickListPrintView } from "@/components/orders/pick-list-print-view";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { SkeletonBar } from "@/components/shared/loading-skeleton";

export const metadata = { title: "Print Pick List" };

async function PrintContent({
  params,
}: {
  params: Promise<{ pickListId: string }>;
}) {
  const { pickListId } = await params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return (
      <div className="mx-auto max-w-lg p-6">
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Business Workspace Required</AlertTitle>
          <AlertDescription className="text-xs">
            Sign in and select a business workspace to print this pick list.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return (
      <div className="mx-auto max-w-lg p-6">
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Supabase not configured</AlertTitle>
          <AlertDescription className="text-xs">
            Could not load the pick list.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const { pickLists, error } = await loadPickLists(
    supabase,
    tenant.activeBusiness.id,
    { pickListId }
  );
  const pickList = pickLists[0];
  if (error || !pickList) {
    return (
      <div className="mx-auto max-w-lg p-6">
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Pick list not found</AlertTitle>
          <AlertDescription className="text-xs">
            {error || "This pick list does not exist or is not available."}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return <PickListPrintView pickList={pickList} />;
}

export default function PickListPrintPage({
  params,
}: {
  params: Promise<{ pickListId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-2xl space-y-4 p-6">
          <SkeletonBar className="h-8 w-56" />
          <SkeletonBar className="h-4 w-40" />
          <div className="space-y-3 rounded-xl bg-card p-4 shadow-xs">
            {Array.from({ length: 6 }).map((_, i) => (
              <SkeletonBar key={i} className="h-8 w-full" />
            ))}
          </div>
        </div>
      }
    >
      <PrintContent params={params} />
    </Suspense>
  );
}
