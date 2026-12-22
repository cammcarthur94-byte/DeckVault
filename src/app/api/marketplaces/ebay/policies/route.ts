import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import { getValidEbayAccessToken } from "@/lib/marketplaces/credentials";
import {
  createOrUpdateEbayPolicy,
  fetchEbayInventoryLocations,
} from "@/lib/marketplaces/ebay-api";
import {
  revalidateEbayConnectionListings,
  syncEbayPoliciesToDb,
} from "@/lib/marketplaces/ebay-workflows";
import { getEbayMarketplaceInfo } from "@/lib/marketplaces/ebay";

const syncPoliciesSchema = z.object({
  action: z.literal("sync"),
  connectionId: z.string().uuid(),
  marketplaceIds: z.array(z.string().min(2)).min(1).max(10).optional(),
});

const setDefaultPoliciesSchema = z.object({
  action: z.literal("set_defaults"),
  connectionId: z.string().uuid(),
  marketplaceId: z.string().min(2),
  shippingPolicyId: z.string().trim().min(1),
  returnPolicyId: z.string().trim().min(1),
  paymentPolicyId: z.string().trim().min(1),
  merchantLocationKey: z.string().trim().optional(),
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
      .select("id, region, enabled_marketplaces, policies")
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

    // If the account already has saved policy IDs, recheck stale listing
    // errors against the freshly synced cache. Do not change errors otherwise.
    const revalidation = await revalidateEbayConnectionListings(supabase, {
      businessId: tenant.activeBusiness.id,
      connection: {
        id: conn.id,
        region: conn.region,
        policies: (conn.policies as Record<string, unknown> | null) ?? {},
      },
    });

    return NextResponse.json({
      ...result,
      policies: refreshed ?? [],
      revalidation,
    });
  }

  if (body?.action === "set_defaults") {
    const parsed = setDefaultPoliciesSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "All three eBay policy IDs (shipping, return, payment) are required.",
          issues: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const mpInfo = getEbayMarketplaceInfo(parsed.data.marketplaceId);
    const [{ data: conn }, { data: cached }] = await Promise.all([
      supabase
        .from("marketplace_connections")
        .select("id, region, policies, settings")
        .eq("id", parsed.data.connectionId)
        .eq("business_id", tenant.activeBusiness.id)
        .maybeSingle(),
      supabase
        .from("ebay_business_policies")
        .select("policy_type, policy_id, marketplace_id")
        .eq("connection_id", parsed.data.connectionId)
        .eq("business_id", tenant.activeBusiness.id)
        .eq("marketplace_id", mpInfo.marketplaceId),
    ]);

    if (!conn) {
      return NextResponse.json(
        { error: "eBay connection not found." },
        { status: 404 }
      );
    }

    const mpPolicies = cached ?? [];
    if (mpPolicies.length === 0) {
      return NextResponse.json(
        {
          error: `No ${mpInfo.marketplaceId} policies are cached for this eBay account. Run Sync from eBay first, then select saved policies.`,
          sellerHubPoliciesUrl: mpInfo.sellerHubPoliciesUrl,
        },
        { status: 422 }
      );
    }
    const validShipping = mpPolicies.some(
      (p) =>
        p.policy_type === "fulfillment" &&
        p.policy_id === parsed.data.shippingPolicyId
    );
    const validReturn = mpPolicies.some(
      (p) =>
        p.policy_type === "return" &&
        p.policy_id === parsed.data.returnPolicyId
    );
    const validPayment = mpPolicies.some(
      (p) =>
        p.policy_type === "payment" &&
        p.policy_id === parsed.data.paymentPolicyId
    );
    if (!validShipping || !validReturn || !validPayment) {
      return NextResponse.json(
        {
          error: `One or more selected policies do not belong to ${mpInfo.marketplaceId} for this eBay account. Sync policies first and select valid ${mpInfo.marketplaceId} policies.`,
          sellerHubPoliciesUrl: mpInfo.sellerHubPoliciesUrl,
        },
        { status: 422 }
      );
    }

    const prevPolicies =
      (conn.policies as Record<string, unknown> | null) ?? {};
    const prevSettings =
      (conn.settings as Record<string, unknown> | null) ?? {};
    let merchantLocationKey =
      parsed.data.merchantLocationKey?.trim() ||
      (typeof prevPolicies.merchantLocationKey === "string"
        ? prevPolicies.merchantLocationKey
        : "");
    let syncedLocations: unknown[] | null = null;

    // Account-level setup must include the required eBay merchant location.
    // If none is saved, use the connected account's real eBay locations and
    // persist the first active one instead of asking for a hand-typed key.
    if (!merchantLocationKey) {
      const tokenRes = await getValidEbayAccessToken(
        supabase,
        tenant.activeBusiness.id,
        conn.id
      );
      if (tokenRes.ok && tokenRes.accessToken) {
        const locRes = await fetchEbayInventoryLocations(tokenRes.accessToken);
        if (locRes.ok && locRes.data) {
          syncedLocations = locRes.data.locations;
          const active = locRes.data.locations.find(
            (loc) =>
              (loc.merchantLocationStatus || "").toUpperCase() === "ACTIVE"
          );
          const chosen = active ?? locRes.data.locations[0];
          if (chosen?.merchantLocationKey) {
            merchantLocationKey = chosen.merchantLocationKey;
          }
        }
      }
    }

    if (!merchantLocationKey) {
      return NextResponse.json(
        {
          error:
            "A valid eBay merchant inventory location is required. Sync eBay inventory locations and choose an active default location.",
          sellerHubPoliciesUrl: mpInfo.sellerHubPoliciesUrl,
        },
        { status: 422 }
      );
    }

    const nextPolicies = {
      ...prevPolicies,
      shippingPolicyId: parsed.data.shippingPolicyId,
      returnPolicyId: parsed.data.returnPolicyId,
      paymentPolicyId: parsed.data.paymentPolicyId,
      merchantLocationKey,
    };
    const nextSettings =
      syncedLocations !== null
        ? { ...prevSettings, ebayInventoryLocations: syncedLocations }
        : undefined;

    const { error: updErr } = await supabase
      .from("marketplace_connections")
      .update({
        policies: nextPolicies,
        ...(nextSettings ? { settings: nextSettings } : {}),
        last_error: null,
      })
      .eq("id", conn.id)
      .eq("business_id", tenant.activeBusiness.id);

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 });
    }

    // Keep the default selling profile aligned so a stale preset cannot
    // shadow the new account defaults.
    await supabase
      .from("ebay_selling_profiles")
      .update({
        fulfillment_policy_id: parsed.data.shippingPolicyId,
        return_policy_id: parsed.data.returnPolicyId,
        payment_policy_id: parsed.data.paymentPolicyId,
        merchant_location_key: merchantLocationKey,
      })
      .eq("connection_id", conn.id)
      .eq("business_id", tenant.activeBusiness.id)
      .eq("marketplace_id", mpInfo.marketplaceId)
      .eq("is_default", true)
      .eq("is_archived", false);

    const revalidation = await revalidateEbayConnectionListings(supabase, {
      businessId: tenant.activeBusiness.id,
      connection: {
        id: conn.id,
        region: conn.region,
        policies: nextPolicies,
      },
    });

    return NextResponse.json({
      ok: true,
      marketplaceId: mpInfo.marketplaceId,
      policies: nextPolicies,
      revalidation,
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
