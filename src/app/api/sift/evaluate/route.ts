import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  evaluateCardAgainstRules,
  summarizeSiftResults,
} from "@/lib/sift/engine";
import {
  extractRuleSetsFromMetadata,
  normalizeRuleSets,
} from "@/lib/sift/rule-sets";
import type {
  SiftActionType,
  SiftRuleRecord,
  SiftTargetCard,
} from "@/lib/sift/types";
import { getEffectivePrice } from "@/lib/pricing/effective-price";

const evaluateSchema = z.object({
  sessionId: z.string().uuid("Select a valid scanning session"),
  ruleSetId: z.string().trim().max(80).optional(),
});

const overrideSchema = z.object({
  scanItemId: z.string().uuid(),
  overrideAction: z.enum([
    "keep",
    "flag_for_review",
    "mark_as_bulk",
    "assign_location",
    "assign_category",
    "exclude_from_listing",
    "assign_priority",
  ]),
});

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = evaluateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Valid scanning session ID is required." },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const [{ data: rulesData }, { data: scanItemsData, error: itemsErr }] =
    await Promise.all([
      supabase
        .from("sift_rules")
        .select("*")
        .eq("business_id", tenant.activeBusiness.id)
        .order("priority", { ascending: true }),
      supabase
        .from("scan_items")
        .select("*, matched_card:card_catalog(*)")
        .eq("business_id", tenant.activeBusiness.id)
        .eq("session_id", parsed.data.sessionId)
        .order("created_at", { ascending: false }),
    ]);

  if (itemsErr) {
    return NextResponse.json({ error: itemsErr.message }, { status: 500 });
  }

  const items = scanItemsData ?? [];
  const allRules = (rulesData as SiftRuleRecord[] | null) ?? [];
  let rules = allRules.filter((r) => r.is_active);
  if (parsed.data.ruleSetId) {
    const { data: userRes } = await supabase.auth.getUser();
    const rawManifest = extractRuleSetsFromMetadata(
      userRes.user?.user_metadata as Record<string, unknown> | undefined,
      tenant.activeBusiness.id
    );
    if (rawManifest) {
      const manifest = normalizeRuleSets(
        rawManifest,
        allRules.map((r) => r.id)
      );
      const set = manifest.sets.find((s) => s.id === parsed.data.ruleSetId);
      if (set) {
        const ids = new Set(set.ruleIds);
        rules = rules.filter((r) => ids.has(r.id));
      }
    }
  }
  const itemIds = items.map((i) => i.id);

  // Load any existing manual overrides so re-running sifting preserves operator choices
  const overrideMap = new Map<string, SiftActionType>();
  if (itemIds.length > 0) {
    const { data: existingEvals } = await supabase
      .from("sift_evaluations")
      .select("scan_item_id, is_overridden, override_action")
      .eq("business_id", tenant.activeBusiness.id)
      .in("scan_item_id", itemIds)
      .eq("is_overridden", true);

    for (const ev of existingEvals ?? []) {
      if (ev.override_action) {
        overrideMap.set(ev.scan_item_id, ev.override_action as SiftActionType);
      }
    }
  }

  const enrichedResults = items.map((item) => {
    const card = Array.isArray(item.matched_card)
      ? item.matched_card[0]
      : item.matched_card;

    const target: SiftTargetCard = {
      scanItemId: item.id,
      status: item.status,
      matchedCatalogId: item.matched_catalog_id,
      cardName: card?.card_name ?? null,
      gameSlug: card?.game_slug ?? item.game_hint ?? null,
      setName: card?.set_name ?? null,
      rarity: card?.rarity ?? null,
      language: item.language_override ?? card?.language ?? null,
      finish: item.finish_override ?? card?.finish ?? null,
      condition: item.condition_override ?? item.condition_estimate ?? null,
      edition: card?.edition ?? null,
      marketValue: getEffectivePrice({
        manual_price: item.manual_price,
        market_price: item.market_price,
        estimated_market_value: item.estimated_market_value,
        market_price_snapshot: item.market_price_snapshot,
      }),
      confidenceScore:
        item.confidence_score !== null && item.confidence_score !== undefined
          ? Number(item.confidence_score)
          : null,
      inventoryQuantity: null,
    };

    const evaluation = evaluateCardAgainstRules(
      target,
      rules,
      overrideMap.get(item.id) ?? null
    );

    return {
      card: target,
      evaluation,
    };
  });

  // Persist non-overridden evaluations for audit trail
  if (itemIds.length > 0 && canMutateOperationalData(tenant.activeRole)) {
    const nonOverridden = enrichedResults.filter(
      (r) => !r.evaluation.isOverridden
    );
    if (nonOverridden.length > 0) {
      await supabase
        .from("sift_evaluations")
        .delete()
        .eq("business_id", tenant.activeBusiness.id)
        .in(
          "scan_item_id",
          nonOverridden.map((r) => r.card.scanItemId)
        )
        .eq("is_overridden", false);

      await supabase.from("sift_evaluations").insert(
        nonOverridden.map((r) => ({
          business_id: tenant.activeBusiness!.id,
          scan_item_id: r.card.scanItemId,
          rule_id: r.evaluation.matchedRuleId,
          outcome_action: r.evaluation.outcomeAction,
          is_overridden: false,
        }))
      );
    }
  }

  const summary = summarizeSiftResults(
    enrichedResults.map((r) => r.evaluation)
  );

  return NextResponse.json({
    results: enrichedResults,
    summary,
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
  const parsed = overrideSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid override payload" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  await supabase
    .from("sift_evaluations")
    .delete()
    .eq("business_id", tenant.activeBusiness.id)
    .eq("scan_item_id", parsed.data.scanItemId);

  const { error } = await supabase.from("sift_evaluations").insert({
    business_id: tenant.activeBusiness.id,
    scan_item_id: parsed.data.scanItemId,
    outcome_action: parsed.data.overrideAction,
    is_overridden: true,
    override_action: parsed.data.overrideAction,
    override_by: tenant.user.id,
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ overridden: true });
}
