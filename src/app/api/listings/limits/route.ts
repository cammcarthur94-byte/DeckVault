import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { getListingLimitStatuses } from "@/lib/marketplaces/listing-limits";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

export async function GET(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const { searchParams } = new URL(request.url);
  const connectionId = searchParams.get("connectionId");

  let query = supabase
    .from("marketplace_connections")
    .select("id, provider, region, settings, account_identifier, shop_domain")
    .eq("business_id", tenant.activeBusiness.id)
    .order("provider", { ascending: true });

  if (connectionId) {
    query = query.eq("id", connectionId);
  }

  const { data: connections, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const statuses = await getListingLimitStatuses(
    supabase,
    tenant.activeBusiness.id,
    (connections ?? []) as Array<
      Pick<
        MarketplaceConnectionRecord,
        "id" | "provider" | "region" | "settings" | "account_identifier" | "shop_domain"
      >
    >
  );

  return NextResponse.json({ statuses });
}
