import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { ListingStudio } from "@/components/listings/listing-studio";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Listing Studio" };

async function ListingStudioContent({
  searchParams,
}: {
  searchParams: Promise<{ sessionId?: string; ids?: string }>;
}) {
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
          to open the Listing Studio.
        </AlertDescription>
      </Alert>
    );
  }

  const params = await searchParams;

  return (
    <ListingStudio
      businessName={tenant.activeBusiness.name}
      baseCurrency={tenant.activeBusiness.base_currency || "USD"}
      initialSessionId={params.sessionId || null}
      initialIds={params.ids || null}
    />
  );
}

export default function ListingStudioPage({
  searchParams,
}: {
  searchParams: Promise<{ sessionId?: string; ids?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-sm text-muted-foreground">
          Loading Listing Studio...
        </div>
      }
    >
      <ListingStudioContent searchParams={searchParams} />
    </Suspense>
  );
}
