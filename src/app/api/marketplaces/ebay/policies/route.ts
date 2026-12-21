import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import { getValidEbayAccessToken } from "@/lib/marketplaces/credentials";
import { createOrUpdateEbayPolicy } from "@/lib/marketplaces/ebay-api";
import { syncEbayPoliciesToDb } from "@/lib/marketplaces/ebay-workflows";
import { getEbayMarketplaceInfo } from "@/lib/marketplaces/ebay";

const syncPoliciesSchema = z.object({
  action: z.literal("sync"),
  connectionId: z.string().uuid(),
  marketplaceIds: z.array(z.string().min(2)).min(1).max(10).optional(),
});

const mutatePolicySchema = z.object({
  action: z.enum(["create", "update"]),
  connectionId: z.string().uuid(),
  marketplaceId: z.string().min(2),
  policyType: z.enum(["fulfillment", "return", "payment"]),
  policyId: z.string().trim().optional(),
  confirmed: z.boolean().refine((v) => v === true, {
    message: "Explicit confirmation is required before modifying policies on eBay.",
  }),
  payload: z.record(z.string(), z.unknown()),
});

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
  const marketplaceId = searchParams.get("marketplaceId");
  const policyType = searchParams.get("policyType");

  let query = supabase
    .from("ebay_business_policies")
    .select("*")
    .eq("business_id", tenant.activeBusiness.id)
    .order("marketplace_id", { ascending: true })
    .order("policy_type", { ascending: true })
    .order("name", { ascending: true });

  if (connectionId) query = query.eq("connection_id", connectionId);
  if (marketplaceId) {
    query = query.eq(
      "marketplace_id",
      getEbayMarketplaceInfo(marketplaceId).marketplaceId
    );
  }
  if (policyType) query = query.eq("policy_type", policyType);

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ policies: data ?? [] });
}

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required to manage eBay policies." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  if (body?.action === "sync") {
    const parsed = syncPoliciesSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid policy sync request." },
        { status: 400 }
      );
    }

    const { data: conn } = await supabase
      .from("marketplace_connections")
      .select("id, region, enabled_marketplaces")
      .eq("id", parsed.data.connectionId)
      .eq("business_id", tenant.activeBusiness.id)
      .maybeSingle();

    if (!conn) {
      return NextResponse.json(
        { error: "eBay connection not found." },
        { status: 404 }
      );
    }

    const targets =
      parsed.data.marketplaceIds && parsed.data.marketplaceIds.length > 0
        ? parsed.data.marketplaceIds
        : (conn.enabled_marketplaces?.length ?? 0) > 0
          ? conn.enabled_marketplaces
          : [getEbayMarketplaceInfo(conn.region).marketplaceId];

    const result = await syncEbayPoliciesToDb(supabase, {
      businessId: tenant.activeBusiness.id,
      connectionId: conn.id,
      marketplaceIds: targets,
    });

    const { data: refreshed } = await supabase
      .from("ebay_business_policies")
      .select("*")
      .eq("connection_id", conn.id)
      .eq("business_id", tenant.activeBusiness.id)
      .order("marketplace_id", { ascending: true })
      .order("policy_type", { ascending: true })
      .order("name", { ascending: true });

    return NextResponse.json({
      ...result,
      policies: refreshed ?? [],
    });
  }

  // Create or update policy on eBay Account API
  const parsed = mutatePolicySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid policy mutation request.",
        issues: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const { data: conn } = await supabase
    .from("marketplace_connections")
    .select("id")
    .eq("id", parsed.data.connectionId)
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (!conn) {
    return NextResponse.json(
      { error: "eBay connection not found." },
      { status: 404 }
    );
  }

  const tokenRes = await getValidEbayAccessToken(
    supabase,
    tenant.activeBusiness.id,
    conn.id
  );
  if (!tokenRes.ok || !tokenRes.accessToken) {
    return NextResponse.json(
      {
        error: tokenRes.error || "eBay OAuth token unavailable.",
        needsReconnect: Boolean(tokenRes.needsReconnect),
      },
      { status: 401 }
    );
  }

  const apiRes = await createOrUpdateEbayPolicy({
    accessToken: tokenRes.accessToken,
    policyType: parsed.data.policyType,
    policyId: parsed.data.action === "update" ? parsed.data.policyId : null,
    marketplaceId: parsed.data.marketplaceId,
    payload: parsed.data.payload,
  });

  if (!apiRes.ok || !apiRes.data) {
    const mpInfo = getEbayMarketplaceInfo(parsed.data.marketplaceId);
    return NextResponse.json(
      {
        error: apiRes.error?.message || "eBay rejected the policy change.",
        notOptedIn: Boolean(apiRes.error?.isBusinessPolicyNotOptedIn),
        sellerHubPoliciesUrl: mpInfo.sellerHubPoliciesUrl,
      },
      { status: apiRes.status >= 400 && apiRes.status < 600 ? apiRes.status : 502 }
    );
  }

  const p = apiRes.data;
  const nowIso = new Date().toISOString();
  const { data: cached } = await supabase
    .from("ebay_business_policies")
    .upsert(
      {
        business_id: tenant.activeBusiness.id,
        connection_id: conn.id,
        marketplace_id: p.marketplaceId,
        policy_type: p.policyType,
        policy_id: p.policyId,
        name: p.name,
        description: p.description,
        category_types: p.categoryTypes,
        policy_details: p.policyDetails,
        raw_payload: p.rawPayload,
        synced_at: nowIso,
      },
      { onConflict: "connection_id,marketplace_id,policy_type,policy_id" }
    )
    .select("*")
    .single();

  return NextResponse.json({ policy: cached }, { status: 201 });
}
