import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ListingsWorkspace } from "@/components/listings/listings-workspace";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Listings" };

const INITIAL_TAB_BY_STATUS: Record<string, "all" | "active" | "draft" | "sold_out" | "syncing" | "needs_attention"> = {
  error: "needs_attention",
  failed: "needs_attention",
  needs_attention: "needs_attention",
  active: "active",
  draft: "draft",
  sold_out: "sold_out",
  syncing: "syncing",
};

async function ListingsContent({ initialTab }: { initialTab: "all" | "active" | "draft" | "sold_out" | "syncing" | "needs_attention" }) {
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
          to manage marketplace listings.
        </AlertDescription>
      </Alert>
    );
  }

  const supabase = await createSupabaseServerClient();
  const businessId = tenant.activeBusiness.id;
  const [listingsRes, connectionsRes, invRes, jobsRes, conflictsRes] = supabase
    ? await Promise.all([
        supabase
          .from("marketplace_listings")
          .select(
            "*, connection:marketplace_connections(id, provider, region, status, account_identifier, shop_domain, settings, policies), inventory_item:inventory_items(*, card_catalog:card_catalog(image_url))"
          )
          .eq("business_id", businessId)
          .neq("status", "ended")
          .order("created_at", { ascending: false })
          .limit(500),
        supabase
          .from("marketplace_connections")
          .select("id, provider, region, status, account_identifier, shop_domain, settings, policies")
          .eq("business_id", businessId),
        // Select * so the page works before migration 0005 adds sold_quantity.
        supabase
          .from("inventory_items")
          .select("*, card_catalog:card_catalog(image_url)")
          .eq("business_id", businessId)
          .order("created_at", { ascending: false })
          .limit(500),
        supabase
          .from("inventory_sync_queue")
          .select("*")
          .eq("business_id", businessId)
          .in("status", ["pending", "processing", "failed"])
          .order("updated_at", { ascending: false })
          .limit(300),
        supabase
          .from("inventory_conflicts")
          .select("*")
          .eq("business_id", businessId)
          .eq("status", "open")
          .order("created_at", { ascending: false })
          .limit(200),
      ])
    : [
        { data: [] },
        { data: [] },
        { data: [] },
        { data: [] },
        { data: [] },
      ];

  if (listingsRes.error) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Could not load listings</AlertTitle>
        <AlertDescription className="text-xs">
          {listingsRes.error.message || "The listings query failed."} Reload the page to try again.
        </AlertDescription>
      </Alert>
    );
  }

  // New sync tables may not exist until migration 0005 is applied.
  const listings = listingsRes.data ?? [];
  const connections = connectionsRes.error ? [] : connectionsRes.data ?? [];
  const invItems = (invRes.error ? [] : invRes.data ?? []).filter(
    (item) =>
      !(item as { archived_at?: string | null }).archived_at &&
      !(item as { merged_into_item_id?: string | null }).merged_into_item_id
  );
  const syncJobs = jobsRes.error ? [] : jobsRes.data ?? [];
  const conflicts = conflictsRes.error ? [] : conflictsRes.data ?? [];
  const warnings = [
    connectionsRes.error ? `Marketplace connections could not be loaded: ${connectionsRes.error.message}` : null,
    invRes.error ? `Inventory items could not be loaded: ${invRes.error.message}` : null,
    jobsRes.error ? `Sync jobs could not be loaded: ${jobsRes.error.message}` : null,
    conflictsRes.error ? `Conflicts could not be loaded: ${conflictsRes.error.message}` : null,
  ].filter((value): value is string => Boolean(value));

  return (
    <div className="space-y-3">
      {warnings.length > 0 ? (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Some listing data could not be loaded</AlertTitle>
          <AlertDescription className="text-xs">
            {warnings.join(" ")}
          </AlertDescription>
        </Alert>
      ) : null}
      <ListingsWorkspace
        initialListings={(listings as never) ?? []}
        connections={(connections as never) ?? []}
        inventoryItems={(invItems as never) ?? []}
        initialSyncJobs={(syncJobs as never) ?? []}
        initialConflicts={(conflicts as never) ?? []}
        businessName={tenant.activeBusiness.name}
        initialTab={initialTab}
      />
    </div>
  );
}

async function ListingsPageContent({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const params = await searchParams;
  const status = (params?.status || "").trim().toLowerCase();
  const initialTab = INITIAL_TAB_BY_STATUS[status] ?? "all";
  return <ListingsContent initialTab={initialTab} />;
}

export default function ListingsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-sm text-muted-foreground">
          Loading listings...
        </div>
      }
    >
      <ListingsPageContent searchParams={searchParams} />
    </Suspense>
  );
}
