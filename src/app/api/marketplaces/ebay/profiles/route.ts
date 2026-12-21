import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import { getEbayMarketplaceInfo } from "@/lib/marketplaces/ebay";

const createProfileSchema = z.object({
  connection_id: z.string().uuid(),
  name: z.string().trim().min(2).max(120),
  marketplace_id: z.string().trim().min(2).max(24),
  fulfillment_policy_id: z.string().trim().min(1).max(80),
  return_policy_id: z.string().trim().min(1).max(80),
  payment_policy_id: z.string().trim().min(1).max(80),
  inventory_location_id: z.string().uuid().nullable().optional(),
  merchant_location_key: z.string().trim().max(80).nullable().optional(),
  listing_category_id: z.string().trim().min(1).max(32).default("183454"),
  pricing_strategy: z
    .enum([
      "use_listing_price",
      "match_market",
      "percent_above",
      "percent_below",
      "fixed_above",
      "fixed_below",
    ])
    .default("use_listing_price"),
  pricing_adjustment: z.number().min(-1000).max(10000).default(0),
  floor_price: z.number().min(0).max(1000000).nullable().optional(),
  default_game_slug: z.string().trim().max(64).nullable().optional(),
  default_inventory_category: z.string().trim().max(64).nullable().optional(),
  default_listing_type: z
    .enum(["fixed_price", "auction"])
    .default("fixed_price"),
  is_default: z.boolean().default(false),
  listing_preferences: z.record(z.string(), z.unknown()).optional(),
});

const patchProfileSchema = z.object({
  id: z.string().uuid(),
  action: z
    .enum(["update", "duplicate", "archive", "restore", "set_default"])
    .default("update"),
  name: z.string().trim().min(2).max(120).optional(),
  marketplace_id: z.string().trim().min(2).max(24).optional(),
  fulfillment_policy_id: z.string().trim().min(1).max(80).optional(),
  return_policy_id: z.string().trim().min(1).max(80).optional(),
  payment_policy_id: z.string().trim().min(1).max(80).optional(),
  inventory_location_id: z.string().uuid().nullable().optional(),
  merchant_location_key: z.string().trim().max(80).nullable().optional(),
  listing_category_id: z.string().trim().min(1).max(32).optional(),
  pricing_strategy: z
    .enum([
      "use_listing_price",
      "match_market",
      "percent_above",
      "percent_below",
      "fixed_above",
      "fixed_below",
    ])
    .optional(),
  pricing_adjustment: z.number().min(-1000).max(10000).optional(),
  floor_price: z.number().min(0).max(1000000).nullable().optional(),
  default_game_slug: z.string().trim().max(64).nullable().optional(),
  default_inventory_category: z.string().trim().max(64).nullable().optional(),
  default_listing_type: z.enum(["fixed_price", "auction"]).optional(),
  is_default: z.boolean().optional(),
  listing_preferences: z.record(z.string(), z.unknown()).optional(),
});

async function validatePolicyIdsAgainstCache(
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>,
  params: {
    businessId: string;
    connectionId: string;
    marketplaceId: string;
    fulfillmentPolicyId: string;
    returnPolicyId: string;
    paymentPolicyId: string;
  }
): Promise<string | null> {
  const mp = getEbayMarketplaceInfo(params.marketplaceId).marketplaceId;
  const { data: cached } = await supabase
    .from("ebay_business_policies")
    .select("policy_type, policy_id, marketplace_id")
    .eq("business_id", params.businessId)
    .eq("connection_id", params.connectionId)
    .eq("marketplace_id", mp);

  // If policies have been synced for this marketplace, strictly enforce compatibility
  if (cached && cached.length > 0) {
    const hasFul = cached.some(
      (p) =>
        p.policy_type === "fulfillment" &&
        p.policy_id === params.fulfillmentPolicyId
    );
    const hasRet = cached.some(
      (p) => p.policy_type === "return" && p.policy_id === params.returnPolicyId
    );
    const hasPay = cached.some(
      (p) =>
        p.policy_type === "payment" && p.policy_id === params.paymentPolicyId
    );
    if (!hasFul) {
      return `Fulfillment Policy ID "${params.fulfillmentPolicyId}" does not belong to ${mp} on this connected eBay account.`;
    }
    if (!hasRet) {
      return `Return Policy ID "${params.returnPolicyId}" does not belong to ${mp} on this connected eBay account.`;
    }
    if (!hasPay) {
      return `Payment Policy ID "${params.paymentPolicyId}" does not belong to ${mp} on this connected eBay account.`;
    }
  }
  return null;
}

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
  const includeArchived = searchParams.get("includeArchived") === "true";

  let query = supabase
    .from("ebay_selling_profiles")
    .select("*")
    .eq("business_id", tenant.activeBusiness.id)
    .order("is_archived", { ascending: true })
    .order("is_default", { ascending: false })
    .order("name", { ascending: true });

  if (connectionId) query = query.eq("connection_id", connectionId);
  if (!includeArchived) query = query.eq("is_archived", false);

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ profiles: data ?? [] });
}

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required to create selling profiles." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = createProfileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid selling profile.", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const { data: conn } = await supabase
    .from("marketplace_connections")
    .select("id")
    .eq("id", parsed.data.connection_id)
    .eq("business_id", tenant.activeBusiness.id)
    .eq("provider", "ebay")
    .maybeSingle();

  if (!conn) {
    return NextResponse.json(
      { error: "Connected eBay account not found." },
      { status: 404 }
    );
  }

  const mpId = getEbayMarketplaceInfo(parsed.data.marketplace_id).marketplaceId;
  const policyErr = await validatePolicyIdsAgainstCache(supabase, {
    businessId: tenant.activeBusiness.id,
    connectionId: conn.id,
    marketplaceId: mpId,
    fulfillmentPolicyId: parsed.data.fulfillment_policy_id,
    returnPolicyId: parsed.data.return_policy_id,
    paymentPolicyId: parsed.data.payment_policy_id,
  });
  if (policyErr) {
    return NextResponse.json({ error: policyErr }, { status: 400 });
  }

  if (parsed.data.is_default) {
    await supabase
      .from("ebay_selling_profiles")
      .update({ is_default: false })
      .eq("business_id", tenant.activeBusiness.id)
      .eq("connection_id", conn.id)
      .eq("marketplace_id", mpId);
  }

  const { data, error } = await supabase
    .from("ebay_selling_profiles")
    .insert({
      business_id: tenant.activeBusiness.id,
      connection_id: conn.id,
      name: parsed.data.name,
      marketplace_id: mpId,
      fulfillment_policy_id: parsed.data.fulfillment_policy_id,
      return_policy_id: parsed.data.return_policy_id,
      payment_policy_id: parsed.data.payment_policy_id,
      inventory_location_id: parsed.data.inventory_location_id ?? null,
      merchant_location_key: parsed.data.merchant_location_key ?? null,
      listing_category_id: parsed.data.listing_category_id,
      pricing_strategy: parsed.data.pricing_strategy,
      pricing_adjustment: parsed.data.pricing_adjustment,
      floor_price: parsed.data.floor_price ?? null,
      default_game_slug: parsed.data.default_game_slug || null,
      default_inventory_category: parsed.data.default_inventory_category || null,
      default_listing_type: parsed.data.default_listing_type,
      is_default: parsed.data.is_default,
      listing_preferences: parsed.data.listing_preferences ?? {},
    })
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ profile: data }, { status: 201 });
}

export async function PATCH(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = patchProfileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid profile update.", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const { data: existing } = await supabase
    .from("ebay_selling_profiles")
    .select("*")
    .eq("id", parsed.data.id)
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json(
      { error: "Selling profile not found." },
      { status: 404 }
    );
  }

  if (parsed.data.action === "duplicate") {
    const { data: copy, error } = await supabase
      .from("ebay_selling_profiles")
      .insert({
        business_id: tenant.activeBusiness.id,
        connection_id: existing.connection_id,
        name: `${existing.name} (Copy)`,
        marketplace_id: existing.marketplace_id,
        fulfillment_policy_id: existing.fulfillment_policy_id,
        return_policy_id: existing.return_policy_id,
        payment_policy_id: existing.payment_policy_id,
        inventory_location_id: existing.inventory_location_id,
        merchant_location_key: existing.merchant_location_key,
        listing_category_id: existing.listing_category_id,
        pricing_strategy: existing.pricing_strategy,
        pricing_adjustment: existing.pricing_adjustment,
        floor_price: existing.floor_price,
        default_game_slug: existing.default_game_slug,
        default_inventory_category: existing.default_inventory_category,
        default_listing_type: existing.default_listing_type,
        is_default: false,
        is_archived: false,
        listing_preferences: existing.listing_preferences ?? {},
      })
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ profile: copy }, { status: 201 });
  }

  if (parsed.data.action === "archive" || parsed.data.action === "restore") {
    const isArchived = parsed.data.action === "archive";
    const { data: updated, error } = await supabase
      .from("ebay_selling_profiles")
      .update({
        is_archived: isArchived,
        ...(isArchived ? { is_default: false } : {}),
      })
      .eq("id", existing.id)
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ profile: updated });
  }

  if (parsed.data.action === "set_default") {
    await supabase
      .from("ebay_selling_profiles")
      .update({ is_default: false })
      .eq("business_id", tenant.activeBusiness.id)
      .eq("connection_id", existing.connection_id)
      .eq("marketplace_id", existing.marketplace_id);

    const { data: updated, error } = await supabase
      .from("ebay_selling_profiles")
      .update({ is_default: true, is_archived: false })
      .eq("id", existing.id)
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ profile: updated });
  }

  // Standard edit
  const nextMp = getEbayMarketplaceInfo(
    parsed.data.marketplace_id ?? existing.marketplace_id
  ).marketplaceId;
  const nextFul =
    parsed.data.fulfillment_policy_id ?? existing.fulfillment_policy_id;
  const nextRet = parsed.data.return_policy_id ?? existing.return_policy_id;
  const nextPay = parsed.data.payment_policy_id ?? existing.payment_policy_id;

  const policyErr = await validatePolicyIdsAgainstCache(supabase, {
    businessId: tenant.activeBusiness.id,
    connectionId: existing.connection_id,
    marketplaceId: nextMp,
    fulfillmentPolicyId: nextFul,
    returnPolicyId: nextRet,
    paymentPolicyId: nextPay,
  });
  if (policyErr) {
    return NextResponse.json({ error: policyErr }, { status: 400 });
  }

  if (parsed.data.is_default) {
    await supabase
      .from("ebay_selling_profiles")
      .update({ is_default: false })
      .eq("business_id", tenant.activeBusiness.id)
      .eq("connection_id", existing.connection_id)
      .eq("marketplace_id", nextMp);
  }

  const updates: Record<string, unknown> = {
    marketplace_id: nextMp,
    fulfillment_policy_id: nextFul,
    return_policy_id: nextRet,
    payment_policy_id: nextPay,
  };
  if (parsed.data.name !== undefined) updates.name = parsed.data.name;
  if (parsed.data.inventory_location_id !== undefined) {
    updates.inventory_location_id = parsed.data.inventory_location_id;
  }
  if (parsed.data.merchant_location_key !== undefined) {
    updates.merchant_location_key = parsed.data.merchant_location_key;
  }
  if (parsed.data.listing_category_id !== undefined) {
    updates.listing_category_id = parsed.data.listing_category_id;
  }
  if (parsed.data.pricing_strategy !== undefined) {
    updates.pricing_strategy = parsed.data.pricing_strategy;
  }
  if (parsed.data.pricing_adjustment !== undefined) {
    updates.pricing_adjustment = parsed.data.pricing_adjustment;
  }
  if (parsed.data.floor_price !== undefined) {
    updates.floor_price = parsed.data.floor_price;
  }
  if (parsed.data.default_game_slug !== undefined) {
    updates.default_game_slug = parsed.data.default_game_slug || null;
  }
  if (parsed.data.default_inventory_category !== undefined) {
    updates.default_inventory_category =
      parsed.data.default_inventory_category || null;
  }
  if (parsed.data.default_listing_type !== undefined) {
    updates.default_listing_type = parsed.data.default_listing_type;
  }
  if (parsed.data.is_default !== undefined) {
    updates.is_default = parsed.data.is_default;
  }
  if (parsed.data.listing_preferences !== undefined) {
    updates.listing_preferences = parsed.data.listing_preferences;
  }

  const { data: updated, error } = await supabase
    .from("ebay_selling_profiles")
    .update(updates)
    .eq("id", existing.id)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ profile: updated });
}
