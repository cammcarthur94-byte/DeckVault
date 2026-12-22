import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import { getValidEbayAccessToken } from "@/lib/marketplaces/credentials";
import {
  createEbayInventoryLocation,
  fetchEbayInventoryLocations,
} from "@/lib/marketplaces/ebay-api";
import { revalidateEbayConnectionListings } from "@/lib/marketplaces/ebay-workflows";

const createLocationSchema = z.object({
  connectionId: z.string().uuid(),
  merchantLocationKey: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(120),
  addressLine1: z.string().trim().min(1).max(180),
  city: z.string().trim().min(1).max(100),
  stateOrProvince: z.string().trim().min(1).max(100),
  postalCode: z.string().trim().min(1).max(24),
  country: z.string().trim().min(2).max(2),
});

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required to configure eBay locations." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = createLocationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          "Enter a location key, location name, street address, city, state/province, postal code, and 2-letter country code.",
        issues: parsed.error.flatten(),
      },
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
    .select("*")
    .eq("id", parsed.data.connectionId)
    .eq("business_id", tenant.activeBusiness.id)
    .eq("provider", "ebay")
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

  const created = await createEbayInventoryLocation({
    accessToken: tokenRes.accessToken,
    ...parsed.data,
  });
  if (!created.ok) {
    return NextResponse.json(
      {
        error:
          created.error?.message ||
          "eBay rejected the inventory location. Check the address and location key.",
      },
      { status: created.status >= 400 && created.status < 600 ? created.status : 502 }
    );
  }

  const locRes = await fetchEbayInventoryLocations(tokenRes.accessToken);
  const locations = locRes.ok && locRes.data ? locRes.data.locations : [];
  const nowIso = new Date().toISOString();
  const prevPolicies =
    (conn.policies as Record<string, unknown> | null) ?? {};
  const nextPolicies = {
    ...prevPolicies,
    merchantLocationKey: parsed.data.merchantLocationKey,
  };
  const prevSettings =
    (conn.settings as Record<string, unknown> | null) ?? {};
  const { error: updErr } = await supabase
    .from("marketplace_connections")
    .update({
      policies: nextPolicies,
      settings: { ...prevSettings, ebayInventoryLocations: locations },
      last_synced_at: nowIso,
      last_error: null,
    })
    .eq("id", conn.id)
    .eq("business_id", tenant.activeBusiness.id);
  if (updErr) {
    return NextResponse.json({ error: updErr.message }, { status: 500 });
  }

  await supabase
    .from("ebay_selling_profiles")
    .update({ merchant_location_key: parsed.data.merchantLocationKey })
    .eq("connection_id", conn.id)
    .eq("business_id", tenant.activeBusiness.id)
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

  await supabase.from("marketplace_sync_logs").insert({
    business_id: tenant.activeBusiness.id,
    connection_id: conn.id,
    provider: "ebay",
    sync_type: "locations",
    status: "completed",
    items_processed: 1,
    details: {
      kind: "create_location",
      merchantLocationKey: parsed.data.merchantLocationKey,
    },
    completed_at: nowIso,
  });

  return NextResponse.json({
    ok: true,
    merchantLocationKey: parsed.data.merchantLocationKey,
    locations,
    revalidation,
  });
}
