import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ListingsWorkspace } from "@/components/listings/listings-workspace";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Listings" };

async function ListingsContent() {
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
  const [{ data: listings }, { data: connections }, { data: invItems }] =
    supabase
      ? await Promise.all([
          supabase
            .from("marketplace_listings")
            .select(
              "*, connection:marketplace_connections(id, provider, region, status, account_identifier, shop_domain, settings, policies), inventory_item:inventory_items(id, card_name, game_slug, set_name, card_number, condition, acquisition_cost, image_url, card_catalog:card_catalog(image_url))"
            )
            .eq("business_id", tenant.activeBusiness.id)
            .order("created_at", { ascending: false })
            .limit(200),
          supabase
            .from("marketplace_connections")
            .select("id, provider, region, status, account_identifier, shop_domain, settings, policies")
            .eq("business_id", tenant.activeBusiness.id),
          supabase
            .from("inventory_items")
            .select(
              "id, sku, card_name, game_slug, set_name, card_number, condition, quantity, reserved_quantity, listing_price, estimated_market_value, image_url, card_catalog:card_catalog(image_url)"
            )
            .eq("business_id", tenant.activeBusiness.id)
            .gt("quantity", 0)
            .order("created_at", { ascending: false })
            .limit(100),
        ])
      : [{ data: [] }, { data: [] }, { data: [] }];

  return (
    <ListingsWorkspace
      initialListings={(listings as never) ?? []}
      connections={connections ?? []}
      inventoryItems={invItems ?? []}
      businessName={tenant.activeBusiness.name}
    />
  );
}

export default function ListingsPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-sm text-muted-foreground">
          Loading listings...
        </div>
      }
    >
      <ListingsContent />
    </Suspense>
  );
}
