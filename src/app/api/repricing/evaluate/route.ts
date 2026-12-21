import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  evaluateRepricingForItem,
  type RepricingRuleRecord,
  type RepricingTargetItem,
} from "@/lib/repricing/engine";

const approveSchema = z.object({
  logId: z.string().uuid(),
  decision: z.enum(["applied", "rejected"]),
});

async function buildPreview(businessId: string) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return null;

  const [{ data: rules }, { data: invItems }, { data: listings }, { data: logs }] =
    await Promise.all([
      supabase
        .from("repricing_rules")
        .select("*")
        .eq("business_id", businessId)
        .order("created_at", { ascending: true }),
      supabase
        .from("inventory_items")
        .select("*")
        .eq("business_id", businessId)
        .gt("quantity", 0)
        .order("updated_at", { ascending: false })
        .limit(100),
      supabase
        .from("marketplace_listings")
        .select("id, inventory_item_id, status, connection:marketplace_connections(provider)")
        .eq("business_id", businessId)
        .in("status", ["draft", "active"]),
      supabase
        .from("repricing_logs")
        .select("*, inventory_item:inventory_items(sku, card_name)")
        .eq("business_id", businessId)
        .order("created_at", { ascending: false })
        .limit(60),
    ]);

  const catalogIds = Array.from(
    new Set(
      (invItems ?? [])
        .map((i) => i.card_catalog_id)
        .filter((id): id is string => Boolean(id))
    )
  );

  const latestPriceByCatalog = new Map<
    string,
    { market_value: number; price_source: string; retrieved_at: string; currency: string }
  >();

  if (catalogIds.length > 0) {
    const { data: prices } = await supabase
      .from("market_prices")
      .select("card_catalog_id, market_value, price_source, retrieved_at, currency")
      .in("card_catalog_id", catalogIds)
      .order("retrieved_at", { ascending: false });

    for (const p of prices ?? []) {
      if (!latestPriceByCatalog.has(p.card_catalog_id)) {
        latestPriceByCatalog.set(p.card_catalog_id, {
          market_value: Number(p.market_value),
          price_source: p.price_source,
          retrieved_at: p.retrieved_at,
          currency: p.currency,
        });
      }
    }
  }

  const listingCountByItem = new Map<string, number>();
  const providerByItem = new Map<string, string>();
  for (const l of listings ?? []) {
    listingCountByItem.set(
      l.inventory_item_id,
      (listingCountByItem.get(l.inventory_item_id) ?? 0) + 1
    );
    const conn = Array.isArray(l.connection) ? l.connection[0] : l.connection;
    if (conn?.provider && !providerByItem.has(l.inventory_item_id)) {
      providerByItem.set(l.inventory_item_id, conn.provider);
    }
  }

  const typedRules = (rules as RepricingRuleRecord[] | null) ?? [];
  const recommendations = (invItems ?? []).map((inv) => {
    const latestPrice = inv.card_catalog_id
      ? latestPriceByCatalog.get(inv.card_catalog_id)
      : undefined;

    const target: RepricingTargetItem = {
      inventoryItemId: inv.id,
      sku: inv.sku,
      cardName: inv.card_name,
      gameSlug: inv.game_slug,
      cardCatalogId: inv.card_catalog_id,
      currentListingPrice:
        inv.listing_price !== null ? Number(inv.listing_price) : null,
      acquisitionCost:
        inv.acquisition_cost !== null ? Number(inv.acquisition_cost) : null,
      marketValue:
        latestPrice?.market_value ??
        (inv.estimated_market_value !== null
          ? Number(inv.estimated_market_value)
          : null),
      priceSource: latestPrice?.price_source ?? null,
      priceRetrievedAt: latestPrice?.retrieved_at ?? null,
      currency: latestPrice?.currency ?? inv.currency ?? "USD",
      marketplace: providerByItem.get(inv.id) ?? null,
      ambiguousListingMapping: (listingCountByItem.get(inv.id) ?? 0) > 1,
    };

    return {
      item: target,
      recommendation: evaluateRepricingForItem(target, typedRules),
    };
  });

  return { supabase, recommendations, logs: logs ?? [] };
}

export async function GET() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const preview = await buildPreview(tenant.activeBusiness.id);
  if (!preview) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  return NextResponse.json({
    recommendations: preview.recommendations,
    logs: preview.logs,
  });
}

export async function POST() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const preview = await buildPreview(tenant.activeBusiness.id);
  if (!preview) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { supabase, recommendations } = preview;
  let autoApplied = 0;
  let queuedApproval = 0;
  let blockedCount = 0;

  for (const { item, recommendation } of recommendations) {
    if (recommendation.status === "unchanged" || !recommendation.ruleId) {
      continue;
    }

    if (
      recommendation.status === "ready_auto_apply" &&
      recommendation.proposedPrice !== null
    ) {
      await supabase
        .from("inventory_items")
        .update({ listing_price: recommendation.proposedPrice })
        .eq("id", item.inventoryItemId);

      await supabase
        .from("marketplace_listings")
        .update({
          listing_price: recommendation.proposedPrice,
          last_synced_at: new Date().toISOString(),
        })
        .eq("inventory_item_id", item.inventoryItemId)
        .in("status", ["draft", "active"]);

      await supabase.from("repricing_logs").insert({
        business_id: tenant.activeBusiness.id,
        inventory_item_id: item.inventoryItemId,
        rule_id: recommendation.ruleId,
        previous_price: recommendation.previousPrice,
        proposed_price: recommendation.proposedPrice,
        applied_price: recommendation.proposedPrice,
        market_price_snapshot: recommendation.marketValue,
        status: "applied",
        approved_by: tenant.user.id,
      });
      autoApplied += 1;
    } else if (recommendation.status === "pending_approval") {
      await supabase.from("repricing_logs").insert({
        business_id: tenant.activeBusiness.id,
        inventory_item_id: item.inventoryItemId,
        rule_id: recommendation.ruleId,
        previous_price: recommendation.previousPrice,
        proposed_price: recommendation.proposedPrice,
        market_price_snapshot: recommendation.marketValue,
        status: "pending_approval",
      });
      queuedApproval += 1;
    } else if (recommendation.status === "blocked_safeguard") {
      await supabase.from("repricing_logs").insert({
        business_id: tenant.activeBusiness.id,
        inventory_item_id: item.inventoryItemId,
        rule_id: recommendation.ruleId,
        previous_price: recommendation.previousPrice,
        proposed_price: recommendation.proposedPrice,
        market_price_snapshot: recommendation.marketValue,
        status: "blocked_safeguard",
        block_reason: recommendation.blockReason,
      });
      blockedCount += 1;
    }
  }

  return NextResponse.json({
    autoApplied,
    queuedApproval,
    blockedCount,
  });
}

export async function PATCH(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = approveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid approval payload." }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { data: log } = await supabase
    .from("repricing_logs")
    .select("*")
    .eq("id", parsed.data.logId)
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (!log || log.status !== "pending_approval") {
    return NextResponse.json(
      { error: "Pending repricing proposal not found." },
      { status: 404 }
    );
  }

  if (parsed.data.decision === "applied" && log.proposed_price !== null) {
    await supabase
      .from("inventory_items")
      .update({ listing_price: log.proposed_price })
      .eq("id", log.inventory_item_id);

    await supabase
      .from("marketplace_listings")
      .update({
        listing_price: log.proposed_price,
        last_synced_at: new Date().toISOString(),
      })
      .eq("inventory_item_id", log.inventory_item_id)
      .in("status", ["draft", "active"]);
  }

  await supabase
    .from("repricing_logs")
    .update({
      status: parsed.data.decision,
      applied_price:
        parsed.data.decision === "applied" ? log.proposed_price : null,
      approved_by: tenant.user.id,
    })
    .eq("id", log.id);

  return NextResponse.json({ status: parsed.data.decision });
}
