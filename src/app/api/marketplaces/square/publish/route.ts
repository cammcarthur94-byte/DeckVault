import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { publishInventoryItemsToSquare } from "@/lib/marketplaces/square-workflows";
import type { DeckLedgerCardForSquare } from "@/lib/marketplaces/square";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import {
  getConnectionListingLimitStatus,
  getListingLimitBlockMessage,
} from "@/lib/marketplaces/listing-limits";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";

const publishSchema = z.object({
  connectionId: z.string().uuid(),
  inventoryItemIds: z.array(z.string().uuid()).min(1).max(100),
  locationId: z.string().trim().max(120).nullable().optional(),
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
      { error: "Invalid Square publish payload.", issues: parsed.error.flatten() },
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
  if (rate.blocked) return rate.blocked;

  const [{ data: connection }, { data: invItems }] = await Promise.all([
    supabase
      .from("marketplace_connections")
      .select("*")
      .eq("id", parsed.data.connectionId)
      .eq("business_id", tenant.activeBusiness.id)
      .eq("provider", "square")
      .maybeSingle(),
    supabase
      .from("inventory_items")
      .select("*, catalog:card_catalog(image_url)")
      .eq("business_id", tenant.activeBusiness.id)
      .in("id", parsed.data.inventoryItemIds),
  ]);

  if (!connection) {
    return NextResponse.json(
      { error: "Square connection not found." },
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

  if (
    limitStatus.effectiveRemaining !== null &&
    limitStatus.effectiveRemaining <= 0
  ) {
    return NextResponse.json(
      {
        error: getListingLimitBlockMessage(limitStatus, "Square"),
        limitStatus,
      },
      { status: 429 }
    );
  }

  const cards: DeckLedgerCardForSquare[] = (invItems ?? []).map((row) => ({
    id: row.id,
    sku: row.sku,
    card_name: row.card_name,
    game_slug: row.game_slug,
    set_name: row.set_name,
    set_code: row.set_code,
    card_number: row.card_number,
    rarity: row.rarity,
    finish: row.finish,
    printing: row.printing,
    edition: row.edition,
    language: row.language,
    condition: row.condition,
    quantity: row.quantity,
    reserved_quantity: row.reserved_quantity,
    listing_price: row.listing_price,
    estimated_market_value: row.estimated_market_value,
    currency: row.currency,
    image_url:
      row.image_url ??
      (row.catalog as { image_url?: string | null } | null)?.image_url ??
      null,
  }));

  const capped =
    limitStatus.effectiveRemaining !== null
      ? cards.slice(0, limitStatus.effectiveRemaining)
      : cards;

  const result = await publishInventoryItemsToSquare(supabase, {
    businessId: tenant.activeBusiness.id,
    connection: connection as MarketplaceConnectionRecord,
    items: capped,
    locationId: parsed.data.locationId ?? null,
  });

  return NextResponse.json({
    ...result,
    limitStatus,
  });
}
