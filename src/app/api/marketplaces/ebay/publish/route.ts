import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { getEbayMarketplaceInfo } from "@/lib/marketplaces/ebay";
import { evaluateEbayReadiness, getEbayDeploymentReadiness } from "@/lib/marketplaces/ebay-readiness";
import {
  publishValidatedEbayListings,
  validateEbayListingBatch,
  type InventoryItemForPublish,
} from "@/lib/marketplaces/ebay-workflows";
import type {
  EbayBusinessPolicyRecord,
  EbaySellingProfileRecord,
  MarketplaceConnectionRecord,
} from "@/lib/marketplaces/types";
import {
  getConnectionListingLimitStatus,
  getListingLimitBlockMessage,
} from "@/lib/marketplaces/listing-limits";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";
import { recordMarketplaceApiFailure } from "@/lib/monitoring/logger";

const publishSchema = z.object({
  connectionId: z.string().uuid(),
  profileId: z.string().uuid().nullable().optional(),
  marketplaceId: z.string().trim().min(2).max(24).optional(),
  merchantLocationKey: z.string().trim().max(80).nullable().optional(),
  inventoryItemIds: z.array(z.string().uuid()).min(1).max(100),
  previewOnly: z.boolean().default(true),
  mode: z
    .enum(["publish", "stage_offer", "seller_hub_draft"])
    .default("publish"),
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
      { error: "Invalid publish payload.", issues: parsed.error.flatten() },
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

  const rate = await enforceRateLimit(request, supabase, {
    scope: "publish",
    businessId: tenant.activeBusiness.id,
    userId: tenant.user?.id ?? null,
  });
  if (rate.blocked && !parsed.data.previewOnly) return rate.blocked;

  const [
    { data: connection },
    { data: cred },
    { data: profile },
    { data: cachedPolicies },
    { data: invItems },
  ] = await Promise.all([
    supabase
      .from("marketplace_connections")
      .select("*")
      .eq("id", parsed.data.connectionId)
      .eq("business_id", tenant.activeBusiness.id)
      .eq("provider", "ebay")
      .maybeSingle(),
    supabase
      .from("marketplace_credentials")
      .select("id")
      .eq("connection_id", parsed.data.connectionId)
      .eq("business_id", tenant.activeBusiness.id)
      .maybeSingle(),
    parsed.data.profileId
      ? supabase
          .from("ebay_selling_profiles")
          .select("*")
          .eq("id", parsed.data.profileId)
          .eq("business_id", tenant.activeBusiness.id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabase
      .from("ebay_business_policies")
      .select("*")
      .eq("connection_id", parsed.data.connectionId)
      .eq("business_id", tenant.activeBusiness.id),
    supabase
      .from("inventory_items")
      .select("*, catalog:card_catalog(image_url)")
      .eq("business_id", tenant.activeBusiness.id)
      .in("id", parsed.data.inventoryItemIds),
  ]);

  if (!connection) {
    return NextResponse.json(
      { error: "eBay connection not found." },
      { status: 404 }
    );
  }

  const limitStatus = await getConnectionListingLimitStatus(
    supabase,
    tenant.activeBusiness.id,
    connection as Pick<
      MarketplaceConnectionRecord,
      "id" | "provider" | "region" | "settings" | "account_identifier" | "shop_domain"
    >
  );

  const resolvedMp = getEbayMarketplaceInfo(
    parsed.data.marketplaceId ||
      (profile as EbaySellingProfileRecord | null)?.marketplace_id ||
      connection.region
  ).marketplaceId;

  const itemsForPublish: InventoryItemForPublish[] = (invItems ?? []).map(
    (row) => ({
      id: row.id,
      sku: row.sku,
      card_name: row.card_name,
      game_slug: row.game_slug,
      set_name: row.set_name,
      card_number: row.card_number,
      rarity: row.rarity,
      finish: row.finish,
      condition: row.condition,
      language: row.language,
      quantity: row.quantity,
      reserved_quantity: row.reserved_quantity,
      listing_price: row.listing_price,
      estimated_market_value: row.estimated_market_value,
      currency: row.currency,
      image_url:
        row.image_url ??
        (row.catalog as { image_url?: string | null } | null)?.image_url ??
        null,
    })
  );

  const validations = validateEbayListingBatch({
    connection: connection as MarketplaceConnectionRecord,
    hasValidCredentials: Boolean(cred?.id),
    profile: (profile as EbaySellingProfileRecord | null) ?? null,
    marketplaceId: resolvedMp,
    cachedPolicies: (cachedPolicies ?? []) as EbayBusinessPolicyRecord[],
    items: itemsForPublish,
    overrideMerchantLocationKey: parsed.data.merchantLocationKey ?? null,
    mode: parsed.data.mode,
  });

  const validCount = validations.filter((v) => v.valid).length;
  const invalidCount = validations.length - validCount;
  const readiness = evaluateEbayReadiness({
    deployment: getEbayDeploymentReadiness(),
    connection: connection as MarketplaceConnectionRecord,
    cachedPolicies: (cachedPolicies ?? []) as EbayBusinessPolicyRecord[],
    profile: (profile as EbaySellingProfileRecord | null) ?? null,
    hasValidCredentials: Boolean(cred?.id),
  });

  if (parsed.data.previewOnly) {
    return NextResponse.json({
      previewOnly: true,
      mode: parsed.data.mode,
      marketplaceId: resolvedMp,
      validCount,
      invalidCount,
      items: validations,
      limitStatus,
      readiness,
      publishableCount:
        limitStatus.effectiveRemaining === null
          ? validCount
          : Math.min(validCount, limitStatus.effectiveRemaining),
    });
  }

  if (!readiness.readyForPublishing) {
    return NextResponse.json(
      {
        error: `eBay publishing is disabled until configuration is valid: ${readiness.blockers.join(" ")}`,
        readiness,
      },
      { status: 409 }
    );
  }

  if (validCount === 0) {
    return NextResponse.json(
      {
        error:
          "Cannot publish: none of the selected items passed eBay listing validation.",
        validCount,
        invalidCount,
        items: validations,
        limitStatus,
      },
      { status: 400 }
    );
  }

  let validationsForPublish = validations;
  let limitBlockedCount = 0;
  const maxAllowed = limitStatus.effectiveRemaining;

  if (maxAllowed !== null) {
    if (maxAllowed <= 0) {
      return NextResponse.json(
        {
          error: getListingLimitBlockMessage(limitStatus, "eBay"),
          limitStatus,
          validCount,
          invalidCount,
          items: validations,
        },
        { status: 429 }
      );
    }
    if (validCount > maxAllowed) {
      let acceptedValid = 0;
      const blockedMessage = getListingLimitBlockMessage(limitStatus, "eBay");
      validationsForPublish = validations.map((item) => {
        if (!item.valid) return item;
        if (acceptedValid >= maxAllowed) {
          limitBlockedCount += 1;
          return {
            ...item,
            valid: false,
            missingRequirements: [...item.missingRequirements, blockedMessage],
          };
        }
        acceptedValid += 1;
        return item;
      });
    }
  }

  const imageUrlByItemId: Record<string, string | null> = {};
  for (const it of itemsForPublish) {
    imageUrlByItemId[it.id] = it.image_url ?? null;
  }

  const publishResult = await publishValidatedEbayListings(supabase, {
    businessId: tenant.activeBusiness.id,
    connection: connection as MarketplaceConnectionRecord,
    profileId: parsed.data.profileId ?? null,
    validations: validationsForPublish,
    imageUrlByItemId,
    mode: parsed.data.mode,
  });

  for (const result of publishResult.results) {
    if (result.status === "error" && result.error) {
      await recordMarketplaceApiFailure(
        {
          provider: "ebay",
          event: "publish_failed",
          message: result.error,
          businessId: tenant.activeBusiness.id,
          connectionId: connection.id,
          requestId: rate.requestId,
          metadata: { inventoryItemId: result.inventoryItemId, sku: result.sku },
        },
        supabase
      );
    }
  }

  return NextResponse.json(
    {
      previewOnly: false,
      marketplaceId: resolvedMp,
      limitBlockedCount,
      limitStatus,
      ...publishResult,
      requestId: rate.requestId,
    },
    { headers: rate.headers }
  );
}
