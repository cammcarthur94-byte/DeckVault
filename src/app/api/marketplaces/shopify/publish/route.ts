import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { publishInventoryItemToShopify } from "@/lib/marketplaces/shopify-workflows";
import {
  getConnectionListingLimitStatus,
  getListingLimitBlockMessage,
} from "@/lib/marketplaces/listing-limits";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";
import { recordMarketplaceApiFailure } from "@/lib/monitoring/logger";

const publishSchema = z.object({
  connectionId: z.string().uuid(),
  inventoryItemIds: z.array(z.string().uuid()).min(1).max(50),
  status: z.enum(["ACTIVE", "DRAFT"]).optional(),
  locationId: z.string().nullable().optional(),
  overridePrice: z.number().min(0).nullable().optional(),
  allowAdditionalListing: z.boolean().optional(),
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
  const parsed = publishSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid Shopify publish request." },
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

  const {
    connectionId,
    inventoryItemIds,
    status,
    locationId,
    overridePrice,
    allowAdditionalListing,
  } = parsed.data;
  const businessId = tenant.activeBusiness.id;
  const rate = await enforceRateLimit(request, supabase, {
    scope: "publish",
    businessId,
    userId: tenant.user?.id ?? null,
  });
  if (rate.blocked) return rate.blocked;

  // Enforce listing limits for this Shopify connection
  const { data: connection } = await supabase
    .from("marketplace_connections")
    .select("id, provider, region, settings, account_identifier, shop_domain")
    .eq("id", connectionId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (connection) {
    const limitStatus = await getConnectionListingLimitStatus(
      supabase,
      businessId,
      connection as Pick<
        MarketplaceConnectionRecord,
        "id" | "provider" | "region" | "settings" | "account_identifier" | "shop_domain"
      >
    );
    if (
      limitStatus.effectiveRemaining !== null &&
      inventoryItemIds.length > limitStatus.effectiveRemaining
    ) {
      const baseMsg =
        limitStatus.effectiveRemaining <= 0
          ? getListingLimitBlockMessage(limitStatus, "Shopify")
          : `Cannot publish ${inventoryItemIds.length} products to Shopify: only ${limitStatus.effectiveRemaining} listing${limitStatus.effectiveRemaining === 1 ? "" : "s"} remaining in the current limit period.`;
      return NextResponse.json(
        {
          ok: false,
          error: `${baseMsg} Modify your listing limits to continue.`,
          limitExceeded: true,
          limitStatus,
        },
        { status: 429 }
      );
    }
  }

  const results: Array<{
    inventoryItemId: string;
    ok: boolean;
    action?: "created" | "updated";
    listingId?: string;
    shopifyProductId?: string;
    publishedToCatalogs?: boolean;
    publishWarning?: string | null;
    error?: string;
  }> = [];

  for (const itemId of inventoryItemIds) {
    const res = await publishInventoryItemToShopify(
      supabase,
      businessId,
      connectionId,
      itemId,
      {
        status,
        locationId,
        overridePrice: inventoryItemIds.length === 1 ? overridePrice : undefined,
        allowAdditionalListing: allowAdditionalListing === true,
      }
    );
    if (!res.ok && res.error) {
      await recordMarketplaceApiFailure(
        {
          provider: "shopify",
          event: "publish_failed",
          message: res.error,
          businessId,
          connectionId,
          requestId: rate.requestId,
          metadata: { inventoryItemId: itemId },
        },
        supabase
      );
    }
    results.push({
      inventoryItemId: itemId,
      ok: res.ok,
      action: res.action,
      listingId: res.listingId,
      shopifyProductId: res.shopifyProductId,
      publishedToCatalogs: res.publishedToCatalogs,
      publishWarning: res.publishWarning ?? null,
      error: res.error,
    });
  }

  const succeeded = results.filter((r) => r.ok).length;
  const failed = results.length - succeeded;

  if (succeeded > 0 && connection) {
    const nowIso = new Date().toISOString();
    await supabase.from("marketplace_sync_logs").insert({
      business_id: businessId,
      connection_id: connectionId,
      provider: "shopify",
      sync_type: "listings",
      status: "completed",
      items_processed: succeeded,
      items_failed: failed,
      details: { kind: "shopify_publish", succeeded, failed },
      completed_at: nowIso,
    });
  }

  return NextResponse.json(
    {
      ok: failed === 0,
      succeeded,
      failed,
      results,
      requestId: rate.requestId,
    },
    { headers: rate.headers }
  );
}
