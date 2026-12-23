import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { processInventorySyncQueue } from "@/lib/inventory/sync-worker";
import {
  finishMarketplaceSyncJob,
  recordMarketplaceSyncOutcome,
  startMarketplaceSyncJob,
} from "@/lib/marketplaces/sync-jobs";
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
  sinceDays: z.number().int().min(1).max(90).optional(),
});

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const businessId = tenant.activeBusiness.id;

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

  const jobStart = await startMarketplaceSyncJob(supabase, {
    businessId: tenant.activeBusiness.id,
    connectionId: conn.id,
    provider: "ebay",
    jobType: parsed.data.syncType,
  });
  if (!jobStart.ok || !jobStart.jobId) {
    if (jobStart.inProgress) {
      return NextResponse.json(
        {
          ok: false,
          error: jobStart.error || "An eBay sync is already running for this connection.",
          syncInProgress: true,
          activeJob: jobStart.activeJob ?? null,
          staleRecovered: jobStart.staleRecovered ?? 0,
        },
        { status: 409 }
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error: jobStart.error || "Could not create the eBay sync job.",
      },
      {
        status: String(jobStart.error || "").includes("migration 0014")
          ? 503
          : 500,
      }
    );
  }
  const jobId = jobStart.jobId;
  const finishJob = async (
    overallOk: boolean,
    summary: Record<string, unknown>,
    errorMessage?: string | null
  ) => {
    const finished = await finishMarketplaceSyncJob(supabase, {
      businessId,
      jobId,
      status: overallOk ? "completed" : "failed",
      summary,
      errorMessage: errorMessage ?? null,
    });
    await recordMarketplaceSyncOutcome(supabase, {
      businessId,
      connectionId: conn.id,
      ok: overallOk,
    });
    return finished;
  };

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
    const jobFinish = await finishJob(
      res.ok,
      { syncType: "policies", syncedCount: res.syncedCount, errors: res.errors },
      res.ok ? null : res.errors.join("; ") || "eBay policy sync failed."
    );
    return NextResponse.json({
      ...res,
      jobId,
      jobPersisted: jobFinish.ok,
      ...(jobFinish.ok ? {} : { jobPersistError: jobFinish.error }),
    });
  }

  if (parsed.data.syncType === "locations") {
    const tokenRes = await getValidEbayAccessToken(
      supabase,
      tenant.activeBusiness.id,
      conn.id
    );
    if (!tokenRes.ok || !tokenRes.accessToken) {
      const error = tokenRes.error || "Invalid eBay OAuth token.";
      await finishJob(false, { syncType: "locations" }, error);
      return NextResponse.json({ error }, { status: 401 });
    }

    const locRes = await fetchEbayInventoryLocations(tokenRes.accessToken);
    if (!locRes.ok || !locRes.data) {
      const error = locRes.error?.message || "Could not load eBay locations.";
      await finishJob(false, { syncType: "locations" }, error);
      return NextResponse.json({ error }, { status: 502 });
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

    const jobFinish = await finishJob(true, {
      syncType: "locations",
      locations: locRes.data.locations.length,
      revalidation,
    });
    return NextResponse.json({
      ok: true,
      locations: locRes.data.locations,
      revalidation,
      jobId,
      jobPersisted: jobFinish.ok,
      ...(jobFinish.ok ? {} : { jobPersistError: jobFinish.error }),
    });
  }

  // Orders synchronization: use the stored order cursor by default. An
  // explicit sinceDays request is an additional recovery window and never
  // narrows an older stored cursor inside syncEbayOrdersToDb.
  const sinceIso = parsed.data.sinceDays
    ? new Date(
        Date.now() - parsed.data.sinceDays * 24 * 60 * 60 * 1000
      ).toISOString()
    : undefined;

  const orderRes = await syncEbayOrdersToDb(supabase, {
    businessId: tenant.activeBusiness.id,
    connection: conn as MarketplaceConnectionRecord,
    ...(sinceIso ? { sinceIso } : {}),
  });

  if (!orderRes.ok) {
    const error = orderRes.error || "eBay order sync failed.";
    await finishJob(false, { syncType: "orders" }, error);
    return NextResponse.json({ error }, { status: 502 });
  }

  const syncSupabase = createSupabaseAdminClient() ?? supabase;
  const inventorySync = await processInventorySyncQueue(syncSupabase, {
    businessId: tenant.activeBusiness.id,
    limit: 25,
  });
  const jobFinish = await finishJob(true, {
    syncType: "orders",
    inventorySync,
  });

  return NextResponse.json({
    ...orderRes,
    inventorySync,
    jobId,
    jobPersisted: jobFinish.ok,
    ...(jobFinish.ok ? {} : { jobPersistError: jobFinish.error }),
  });
}
