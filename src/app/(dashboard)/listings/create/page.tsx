import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { CreateListingsWorkspace } from "@/components/listings/create-listings-workspace";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Create Listings" };

function firstParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

async function CreateListingsContent({
  presetConnectionId,
  presetInventoryItemId,
}: {
  presetConnectionId?: string;
  presetInventoryItemId?: string;
}) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return (
      <Alert>
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Business Workspace Required</AlertTitle>
        <AlertDescription className="text-xs">
          Sign in and select a business workspace on the{" "}
          <Link href="/dashboard" className="font-medium underline">
            Dashboard
          </Link>{" "}
          to create marketplace listings.
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <CreateListingsWorkspace
      businessId={tenant.activeBusiness.id}
      businessName={tenant.activeBusiness.name}
      baseCurrency={tenant.activeBusiness.base_currency || "USD"}
      presetConnectionId={presetConnectionId}
      presetInventoryItemId={presetInventoryItemId}
    />
  );
}

async function CreateListingsPageContent({
  searchParams,
}: {
  searchParams: Promise<{
    connectionId?: string | string[];
    inventoryItemId?: string | string[];
  }>;
}) {
  const params = await searchParams;
  return (
    <CreateListingsContent
      presetConnectionId={firstParam(params?.connectionId)}
      presetInventoryItemId={firstParam(params?.inventoryItemId)}
    />
  );
}

export default function CreateListingsPage({
  searchParams,
}: {
  searchParams: Promise<{
    connectionId?: string | string[];
    inventoryItemId?: string | string[];
  }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-sm text-muted-foreground">
          Loading create listing workspace...
        </div>
      }
    >
      <CreateListingsPageContent searchParams={searchParams} />
    </Suspense>
  );
}
