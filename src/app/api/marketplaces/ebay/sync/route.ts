import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { processInventorySyncQueue } from "@/lib/inventory/sync-worker";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { getValidEbayAccessToken } from "@/lib/marketplaces/credentials";
import { fetchEbayInventoryLocations } from "@/lib/marketplaces/ebay-api";
import {
  revalidateEbayConnectionListings,
  syncEbayOrdersToDb,
  syncEbayPoliciesToDb,
} from "@/lib/marketplaces/ebay-workflows";
import { getEbayMarketplaceInfo } from "@/lib/marketplaces/ebay";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

const syncSchema = z.object({
  connectionId: z.string().uuid(),
  syncType: z.enum(["policies", "orders", "locations"]),
  marketplaceIds: z.array(z.string().min(2)).optional(),
  sinceDays: z.number().int().min(1).max(90).default(14),
});

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = syncSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid sync request." }, { status: 400 });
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

  if (parsed.data.syncType === "policies") {
    const targets =
      parsed.data.marketplaceIds && parsed.data.marketplaceIds.length > 0
        ? parsed.data.marketplaceIds
        : (conn.enabled_marketplaces?.length ?? 0) > 0
          ? conn.enabled_marketplaces
          : [getEbayMarketplaceInfo(conn.region).marketplaceId];

    const res = await syncEbayPoliciesToDb(supabase, {
      businessId: tenant.activeBusiness.id,
      connectionId: conn.id,
      marketplaceIds: targets,
    });
    return NextResponse.json(res);
  }

  if (parsed.data.syncType === "locations") {
    const tokenRes = await getValidEbayAccessToken(
      supabase,
      tenant.activeBusiness.id,
      conn.id
    );
    if (!tokenRes.ok || !tokenRes.accessToken) {
      return NextResponse.json(
        { error: tokenRes.error || "Invalid eBay OAuth token." },
        { status: 401 }
      );
    }

    const locRes = await fetchEbayInventoryLocations(tokenRes.accessToken);
    if (!locRes.ok || !locRes.data) {
      return NextResponse.json(
        { error: locRes.error?.message || "Could not load eBay locations." },
        { status: 502 }
      );
    }

    const nowIso = new Date().toISOString();
    const prevPolicies = (conn.policies as Record<string, unknown> | null) ?? {};
    const existingKey =
      typeof prevPolicies.merchantLocationKey === "string"
        ? prevPolicies.merchantLocationKey
        : "";
    const chosenLocation =
      locRes.data.locations.find(
        (loc) =>
          (loc.merchantLocationStatus || "").toUpperCase() === "ACTIVE"
      ) ?? locRes.data.locations[0];
    const nextPolicies =
      !existingKey && chosenLocation?.merchantLocationKey
        ? { ...prevPolicies, merchantLocationKey: chosenLocation.merchantLocationKey }
        : prevPolicies;
    await supabase
      .from("marketplace_connections")
      .update({
        ...(nextPolicies !== prevPolicies ? { policies: nextPolicies } : {}),
        settings: {
          ...(conn.settings ?? {}),
          ebayInventoryLocations: locRes.data.locations,
        },
        last_synced_at: nowIso,
      })
      .eq("id", conn.id);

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
      items_processed: locRes.data.locations.length,
      completed_at: nowIso,
    });

    return NextResponse.json({
      ok: true,
      locations: locRes.data.locations,
      revalidation,
    });
  }

  // Orders synchronization
  const sinceIso = new Date(
    Date.now() - parsed.data.sinceDays * 24 * 60 * 60 * 1000
  ).toISOString();

  const orderRes = await syncEbayOrdersToDb(supabase, {
    businessId: tenant.activeBusiness.id,
    connection: conn as MarketplaceConnectionRecord,
    sinceIso,
  });

  if (!orderRes.ok) {
    return NextResponse.json(
      { error: orderRes.error || "eBay order sync failed." },
      { status: 502 }
    );
  }

  const syncSupabase = createSupabaseAdminClient() ?? supabase;
  const inventorySync = await processInventorySyncQueue(syncSupabase, {
    businessId: tenant.activeBusiness.id,
    limit: 25,
  });

  return NextResponse.json({ ...orderRes, inventorySync });
}
