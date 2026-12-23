import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { getEbayDeploymentReadiness, evaluateEbayReadiness } from "@/lib/marketplaces/ebay-readiness";
import type {
  EbayBusinessPolicyRecord,
  EbaySellingProfileRecord,
  MarketplaceConnectionRecord,
} from "@/lib/marketplaces/types";

/**
 * Returns eBay setup readiness for the active workspace. It never returns
 * secrets and never creates or changes connections.
 */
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

  const businessId = tenant.activeBusiness.id;
  const connectionId = new URL(request.url).searchParams.get("connectionId");

  let connection: MarketplaceConnectionRecord | null = null;
  if (connectionId) {
    const { data } = await supabase
      .from("marketplace_connections")
      .select("*")
      .eq("id", connectionId)
      .eq("business_id", businessId)
      .eq("provider", "ebay")
      .maybeSingle();
    connection = (data as MarketplaceConnectionRecord | null) ?? null;
    if (!connection) {
      return NextResponse.json(
        { error: "eBay connection not found." },
        { status: 404 }
      );
    }
  }

  let policies: EbayBusinessPolicyRecord[] = [];
  let profile: EbaySellingProfileRecord | null = null;
  let hasValidCredentials = false;

  if (connection) {
    const [credsRes, policiesRes, profileRes] = await Promise.all([
      supabase
        .from("marketplace_credentials")
        .select("id")
        .eq("connection_id", connection.id)
        .eq("business_id", businessId)
        .maybeSingle(),
      supabase
        .from("ebay_business_policies")
        .select("*")
        .eq("connection_id", connection.id)
        .eq("business_id", businessId),
      supabase
        .from("ebay_selling_profiles")
        .select("*")
        .eq("connection_id", connection.id)
        .eq("business_id", businessId)
        .eq("is_default", true)
        .maybeSingle(),
    ]);
    hasValidCredentials = Boolean(credsRes.data?.id);
    policies = (policiesRes.data ?? []) as EbayBusinessPolicyRecord[];
    profile = (profileRes.data as EbaySellingProfileRecord | null) ?? null;
  }

  const deployment = getEbayDeploymentReadiness();
  const readiness = evaluateEbayReadiness({
    deployment,
    connection,
    cachedPolicies: policies,
    profile,
    hasValidCredentials,
  });

  return NextResponse.json(
    { readiness },
    { headers: { "Cache-Control": "no-store" } }
  );
}
