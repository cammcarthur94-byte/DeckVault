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
import {
  publishLinkedProductsToShopifyCatalogs,
  repairShopifyListingMappings,
  syncShopifyInventoryLevels,
  syncShopifyOrdersToDb,
  syncShopifyStoreAndLocations,
} from "@/lib/marketplaces/shopify-workflows";

const syncActionSchema = z.object({
  connectionId: z.string().uuid(),
  action: z.enum([
    "health",
    "locations",
    "inventory",
    "orders",
    "publish_catalogs",
    "repair_mappings",
    "full",
    "update_settings",
  ]),
  settings: z
    .object({
      defaultLocationId: z.string().nullable().optional(),
      defaultProductStatus: z.enum(["ACTIVE", "DRAFT"]).optional(),
      autoSyncInventory: z.boolean().optional(),
      selectedPublicationIds: z.array(z.string()).optional(),
      listingTemplate: z
        .object({
          templateId: z
            .enum([
              "shopify_tcg_standard",
              "shopify_tcg_collector",
              "ebay_tcg_seo",
              "minimal_catalog",
            ])
            .optional(),
          customTitlePattern: z.string().max(240).nullable().optional(),
          shippingNote: z.string().max(400).nullable().optional(),
          vendorOverride: z.string().max(120).nullable().optional(),
          useStructuredTags: z.boolean().optional(),
        })
        .optional(),
    })
    .optional(),
});

export async function GET(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const connectionId = searchParams.get("connectionId");
  if (!connectionId) {
    return NextResponse.json(
      { error: "connectionId query parameter is required." },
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

  const [connectionRes, listingsRes, jobsRes] =
    await Promise.all([
      supabase
        .from("marketplace_connections")
        .select("*")
        .eq("id", connectionId)
        .eq("business_id", tenant.activeBusiness.id)
        .eq("provider", "shopify")
        .maybeSingle(),
      supabase
        .from("marketplace_listings")
        .select(
          "id, inventory_item_id, external_listing_id, external_product_id, external_variant_id, sku, title, listing_price, currency, quantity, status, last_synced_at, last_error, metadata"
        )
        .eq("business_id", tenant.activeBusiness.id)
        .eq("connection_id", connectionId)
        .order("updated_at", { ascending: false })
        .limit(100),
      supabase
        .from("marketplace_sync_jobs")
        .select("*")
        .eq("business_id", tenant.activeBusiness.id)
        .eq("connection_id", connectionId)
        .order("created_at", { ascending: false })
        .limit(20),
    ]);
  const connection = connectionRes.data;
  const listings = listingsRes.data;
  const jobs = jobsRes.data;

  if (!connection) {
    return NextResponse.json(
      { error: "Shopify connection not found." },
      { status: 404 }
    );
  }

  return NextResponse.json({
    connection,
    listings: listings ?? [],
    jobs: jobs ?? [],
    ...(jobsRes.error ? { jobsWarning: jobsRes.error.message } : {}),
  });
}

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = syncActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid Shopify sync payload." },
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

  const businessId = tenant.activeBusiness.id;
  const { connectionId, action, settings } = parsed.data;

  if (action === "update_settings" && settings) {
    const { data: conn } = await supabase
      .from("marketplace_connections")
      .select("id, settings")
      .eq("id", connectionId)
      .eq("business_id", businessId)
      .maybeSingle();

    if (!conn) {
      return NextResponse.json(
        { error: "Shopify connection not found." },
        { status: 404 }
      );
    }

    const merged = {
      ...((conn.settings as Record<string, unknown>) ?? {}),
      ...settings,
    };

    await supabase
      .from("marketplace_connections")
      .update({ settings: merged })
      .eq("id", connectionId)
      .eq("business_id", businessId);

    return NextResponse.json({ ok: true, settings: merged });
  }

  // Recover stale jobs, reject parallel runs, and persist a running job.
  const jobStart = await startMarketplaceSyncJob(supabase, {
    businessId,
    connectionId,
    provider: "shopify",
    jobType: action,
  });
  if (!jobStart.ok || !jobStart.jobId) {
    if (jobStart.inProgress) {
      return NextResponse.json(
        {
          ok: false,
          error:
            jobStart.error ||
            "A Shopify sync is already running for this store. Wait a moment and try again.",
          syncInProgress: true,
          activeJob: jobStart.activeJob ?? null,
          staleRecovered: jobStart.staleRecovered ?? 0,
        },
        { status: 409 }
      );
    }
    const status = String(jobStart.error || "").includes("migration 0014")
      ? 503
      : 500;
    return NextResponse.json(
      {
        ok: false,
        error: jobStart.error || "Could not create the Shopify sync job.",
        staleRecovered: jobStart.staleRecovered ?? 0,
      },
      { status }
    );
  }
  const jobId = jobStart.jobId;

  const summary: Record<string, unknown> = {};
  let overallOk = true;
  let errorMessage: string | null = null;

  try {
  if (action === "health" || action === "locations" || action === "full") {
    const storeRes = await syncShopifyStoreAndLocations(
      supabase,
      businessId,
      connectionId
    );
    summary.store = storeRes;
    if (!storeRes.ok) {
      overallOk = false;
      errorMessage = storeRes.error || "Store health check failed.";
    }
  }

  if (action === "repair_mappings" && overallOk) {
    const repairRes = await repairShopifyListingMappings(
      supabase,
      businessId,
      connectionId
    );
    summary.repair = repairRes;
    if (!repairRes.ok) {
      overallOk = false;
      errorMessage =
        repairRes.errors.join("; ") || "Failed to repair Shopify mappings.";
    }
  }

  if ((action === "inventory" || action === "full") && overallOk) {
    const invRes = await syncShopifyInventoryLevels(
      supabase,
      businessId,
      connectionId
    );
    summary.inventory = invRes;
    if (!invRes.ok) {
      overallOk = false;
      errorMessage = invRes.errors.join("; ") || "Inventory sync had errors.";
    }
  }

  if (action === "publish_catalogs" && overallOk) {
    const pubRes = await publishLinkedProductsToShopifyCatalogs(
      supabase,
      businessId,
      connectionId
    );
    summary.catalogs = pubRes;
    if (!pubRes.ok) {
      overallOk = false;
      errorMessage =
        pubRes.errors.join("; ") || "Failed to publish products to catalogs.";
    }
  }

  if ((action === "orders" || action === "full") && overallOk) {
    const ordRes = await syncShopifyOrdersToDb(
      supabase,
      businessId,
      connectionId
    );
    summary.orders = ordRes;
    if (!ordRes.ok) {
      overallOk = false;
      errorMessage = ordRes.error || "Order sync failed.";
    } else {
      const syncSupabase = createSupabaseAdminClient() ?? supabase;
      summary.inventorySync = await processInventorySyncQueue(syncSupabase, {
        businessId,
        limit: 25,
      });
    }
  }

  } catch (error) {
    overallOk = false;
    const msg =
      error instanceof Error ? error.message : "Unexpected Shopify sync error.";
    errorMessage = errorMessage || msg;
    summary.unexpectedError = msg;
  }

  const jobFinish = await finishMarketplaceSyncJob(supabase, {
    businessId,
    jobId,
    status: overallOk ? "completed" : "failed",
    summary,
    errorMessage,
  });
  if (!jobFinish.ok) {
    overallOk = false;
    errorMessage =
      errorMessage || jobFinish.error || "Could not save the sync job result.";
    summary.jobPersistError = jobFinish.error;
  }
  const outcome = await recordMarketplaceSyncOutcome(supabase, {
    businessId,
    connectionId,
    ok: overallOk,
  });
  if (!outcome.ok) summary.syncOutcomeWarning = outcome.error;

  return NextResponse.json(
    {
      ok: overallOk,
      summary,
      error: errorMessage,
      jobId,
      staleRecovered: jobStart.staleRecovered ?? 0,
      jobPersisted: jobFinish.ok,
    },
    { status: overallOk ? 200 : 422 }
  );
}
