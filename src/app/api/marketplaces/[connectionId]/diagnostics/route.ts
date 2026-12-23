import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  evaluateConnectionDiagnostics,
  type DiagnosticListingInput,
} from "@/lib/marketplaces/diagnostics";
import {
  repairShopifyListingMappings,
  syncShopifyInventoryLevels,
  syncShopifyStoreAndLocations,
} from "@/lib/marketplaces/shopify-workflows";
import { reconcileDuplicateDatabaseListings } from "@/lib/inventory/duplicate-reconciliation";
import { runListingReconciliation } from "@/lib/marketplaces/listing-reconciliation";
import { syncEbayPoliciesToDb } from "@/lib/marketplaces/ebay-workflows";
import { getEbayMarketplaceInfo } from "@/lib/marketplaces/ebay";
import { getEbayDeploymentReadiness } from "@/lib/marketplaces/ebay-readiness";
import {
  processInventorySyncQueue,
  retryFailedInventorySync,
} from "@/lib/inventory/sync-worker";
import type {
  EbayBusinessPolicyRecord,
  EbaySellingProfileRecord,
  MarketplaceConnectionRecord,
} from "@/lib/marketplaces/types";

const repairActionSchema = z.object({
  action: z.enum([
    "repair_shopify_mappings",
    "reconcile_db_duplicates",
    "scan_listing_reconciliation",
    "sync_inventory",
    "sync_ebay_policies",
    "retry_failed_sync",
    "refresh_locations",
  ]),
});

async function runDiagnosticsForConnection(
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>,
  businessId: string,
  connectionId: string
) {
  const [connRes, credRes, listingsRes, queueRes, policiesRes, profileRes] =
    await Promise.all([
      supabase
        .from("marketplace_connections")
        .select("*")
        .eq("id", connectionId)
        .eq("business_id", businessId)
        .maybeSingle(),
      supabase
        .from("marketplace_credentials")
        .select(
          "encrypted_access_token, encrypted_refresh_token, access_token_expires_at, refresh_token_expires_at, scopes"
        )
        .eq("connection_id", connectionId)
        .eq("business_id", businessId)
        .maybeSingle(),
      supabase
        .from("marketplace_listings")
        .select(
          "id, connection_id, inventory_item_id, sku, title, external_listing_id, external_product_id, external_variant_id, status, quantity, last_synced_at, last_error, metadata, inventory:inventory_items(id, sku, card_name, quantity, reserved_quantity)"
        )
        .eq("business_id", businessId)
        .eq("connection_id", connectionId)
        .neq("status", "ended")
        .limit(500),
      supabase
        .from("inventory_sync_queue")
        .select("id, status")
        .eq("business_id", businessId)
        .eq("connection_id", connectionId)
        .in("status", ["pending", "processing", "failed"]),
      supabase
        .from("ebay_business_policies")
        .select("*")
        .eq("business_id", businessId)
        .eq("connection_id", connectionId),
      supabase
        .from("ebay_selling_profiles")
        .select("*")
        .eq("business_id", businessId)
        .eq("connection_id", connectionId)
        .eq("is_default", true)
        .maybeSingle(),
    ]);

  if (!connRes.data) return null;

  const conn = connRes.data as MarketplaceConnectionRecord;
  const cred = credRes.data as {
    encrypted_access_token?: string | null;
    encrypted_refresh_token?: string | null;
    access_token_expires_at?: string | null;
    refresh_token_expires_at?: string | null;
    scopes?: string[] | null;
  } | null;

  const rawListings = (listingsRes.data ?? []) as Array<Record<string, unknown>>;
  const normalizedListings: DiagnosticListingInput[] = rawListings.map((row) => {
    const invRaw = row.inventory;
    const inv = Array.isArray(invRaw) ? invRaw[0] ?? null : invRaw ?? null;
    return {
      id: String(row.id),
      connection_id: String(row.connection_id),
      inventory_item_id: String(row.inventory_item_id),
      sku: String(row.sku ?? ""),
      title: String(row.title ?? ""),
      external_listing_id: (row.external_listing_id as string | null) ?? null,
      external_product_id: (row.external_product_id as string | null) ?? null,
      external_variant_id: (row.external_variant_id as string | null) ?? null,
      status: (row.status as string | null) ?? null,
      quantity: row.quantity !== null && row.quantity !== undefined ? Number(row.quantity) : null,
      last_synced_at: (row.last_synced_at as string | null) ?? null,
      last_error: (row.last_error as string | null) ?? null,
      metadata:
        row.metadata && typeof row.metadata === "object"
          ? (row.metadata as Record<string, unknown>)
          : null,
      inventory: inv
        ? {
            id: String((inv as Record<string, unknown>).id),
            sku: String((inv as Record<string, unknown>).sku ?? ""),
            card_name: String((inv as Record<string, unknown>).card_name ?? ""),
            quantity: Number((inv as Record<string, unknown>).quantity ?? 0),
            reserved_quantity: Number(
              (inv as Record<string, unknown>).reserved_quantity ?? 0
            ),
          }
        : null,
    };
  });

  const queueRows = queueRes.error ? [] : (queueRes.data ?? []);
  const pendingSyncJobs = queueRows.filter(
    (j) => j.status === "pending" || j.status === "processing"
  ).length;
  const failedSyncJobs = queueRows.filter((j) => j.status === "failed").length;

  return evaluateConnectionDiagnostics({
    connection: conn,
    hasValidCredentials:
      conn.status === "csv_only" || Boolean(cred?.encrypted_access_token),
    tokenExpiresAt: cred?.access_token_expires_at ?? null,
    hasRefreshToken: Boolean(cred?.encrypted_refresh_token),
    refreshTokenExpiresAt: cred?.refresh_token_expires_at ?? null,
    scopes: Array.isArray(cred?.scopes) ? cred.scopes : [],
    listings: normalizedListings,
    pendingSyncJobs,
    failedSyncJobs,
    cachedEbayPolicies: (policiesRes.data ?? []) as EbayBusinessPolicyRecord[],
    defaultEbayProfile: (profileRes.data as EbaySellingProfileRecord | null) ?? null,
    ebayDeploymentReadiness:
      conn.provider === "ebay" ? getEbayDeploymentReadiness() : null,
  });
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ connectionId: string }> }
) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { connectionId } = await context.params;
  const report = await runDiagnosticsForConnection(
    supabase,
    tenant.activeBusiness.id,
    connectionId
  );

  if (!report) {
    return NextResponse.json(
      { error: "Marketplace connection not found." },
      { status: 404 }
    );
  }

  return NextResponse.json({ diagnostics: report });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ connectionId: string }> }
) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = repairActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid diagnostics repair action." },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { connectionId } = await context.params;
  const businessId = tenant.activeBusiness.id;
  const { action } = parsed.data;

  let actionResult: Record<string, unknown> = {};

  if (action === "repair_shopify_mappings") {
    actionResult = (await repairShopifyListingMappings(
      supabase,
      businessId,
      connectionId
    )) as unknown as Record<string, unknown>;
  } else if (action === "reconcile_db_duplicates") {
    actionResult = (await reconcileDuplicateDatabaseListings(
      supabase,
      businessId,
      connectionId
    )) as unknown as Record<string, unknown>;
  } else if (action === "scan_listing_reconciliation") {
    actionResult = (await runListingReconciliation(
      supabase,
      businessId,
      connectionId
    )) as unknown as Record<string, unknown>;
  } else if (action === "refresh_locations") {
    actionResult = (await syncShopifyStoreAndLocations(
      supabase,
      businessId,
      connectionId
    )) as unknown as Record<string, unknown>;
  } else if (action === "sync_inventory") {
    // Repair missing mappings first, then push verified inventory quantities
    const repair = await repairShopifyListingMappings(
      supabase,
      businessId,
      connectionId
    );
    const sync = await syncShopifyInventoryLevels(
      supabase,
      businessId,
      connectionId
    );
    actionResult = { ok: sync.ok, repair, sync };
  } else if (action === "sync_ebay_policies") {
    const { data: conn } = await supabase
      .from("marketplace_connections")
      .select("region, enabled_marketplaces")
      .eq("id", connectionId)
      .eq("business_id", businessId)
      .maybeSingle();
    const targets =
      Array.isArray(conn?.enabled_marketplaces) &&
      conn.enabled_marketplaces.length > 0
        ? (conn.enabled_marketplaces as string[])
        : [getEbayMarketplaceInfo(conn?.region).marketplaceId];
    actionResult = (await syncEbayPoliciesToDb(supabase, {
      businessId,
      connectionId,
      marketplaceIds: targets,
    })) as unknown as Record<string, unknown>;
  } else if (action === "retry_failed_sync") {
    const syncSupabase = createSupabaseAdminClient() ?? supabase;
    const requeued = await retryFailedInventorySync(syncSupabase, {
      businessId,
    });
    const processed = await processInventorySyncQueue(syncSupabase, {
      businessId,
      limit: 25,
    });
    actionResult = { ok: processed.failed === 0, requeued, processed };
  }

  // Re-run diagnostics after the repair action so errors only clear after verification
  const diagnostics = await runDiagnosticsForConnection(
    supabase,
    businessId,
    connectionId
  );

  return NextResponse.json({
    ok: Boolean(actionResult.ok ?? true),
    action,
    result: actionResult,
    diagnostics,
  });
}
