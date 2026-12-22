import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import {
  detectRuleConflicts,
  evaluateCardAgainstRules,
  evaluateRuleMatches,
  isCardDataIncomplete,
  isCardUncertain,
  summarizeSiftResults,
} from "@/lib/sift/engine";
import { siftRuleDraftSchema } from "@/lib/sift/validation";
import { nextPriority } from "@/lib/sift/rule-sets";
import {
  buildSiftTargetFromSample,
  buildSiftTargetFromScanItem,
} from "@/lib/sift/targets";
import type {
  SiftEvaluationResult,
  SiftRuleRecord,
  SiftSimulationRuleStat,
  SiftTargetCard,
} from "@/lib/sift/types";

const sampleSchema = z
  .object({
    status: z.string().max(40).optional(),
    cardName: z.string().max(160).nullable().optional(),
    gameSlug: z.string().max(60).nullable().optional(),
    setName: z.string().max(160).nullable().optional(),
    rarity: z.string().max(80).nullable().optional(),
    language: z.string().max(20).nullable().optional(),
    finish: z.string().max(80).nullable().optional(),
    condition: z.string().max(40).nullable().optional(),
    edition: z.string().max(80).nullable().optional(),
    marketValue: z.number().nullable().optional(),
    confidenceScore: z.number().min(0).max(1).nullable().optional(),
    inventoryQuantity: z.number().int().nullable().optional(),
  })
  .optional();

const simulateSchema = z.object({
  rules: z.array(siftRuleDraftSchema).max(100).default([]),
  scope: z.enum(["session", "all", "sample", "item"]).default("session"),
  sessionId: z.string().uuid().optional(),
  scanItemId: z.string().uuid().optional(),
  sample: sampleSchema,
});

const MAX_CARDS = 1000;

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = simulateSchema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return NextResponse.json(
      {
        error: `Invalid simulation request: ${first?.message ?? "invalid data"}`,
        issues: parsed.error.issues.slice(0, 10),
      },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  const businessId = tenant.activeBusiness.id;

  let cards: SiftTargetCard[] = [];
  let sourceLabel = "Sample card";
  let truncated = false;

  if (parsed.data.scope === "sample") {
    cards = [buildSiftTargetFromSample(parsed.data.sample ?? {})];
    sourceLabel = "Sample card";
  } else if (parsed.data.scope === "session") {
    if (!parsed.data.sessionId) {
      return NextResponse.json(
        { error: "Select a scan session to test against." },
        { status: 400 }
      );
    }
    const { data: session } = await supabase
      .from("scan_sessions")
      .select("name")
      .eq("id", parsed.data.sessionId)
      .eq("business_id", businessId)
      .maybeSingle();
    const { data, error } = await supabase
      .from("scan_items")
      .select("*, matched_card:card_catalog(*)")
      .eq("business_id", businessId)
      .eq("session_id", parsed.data.sessionId)
      .order("created_at", { ascending: false })
      .limit(MAX_CARDS + 1);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    truncated = (data?.length ?? 0) > MAX_CARDS;
    cards = (data ?? [])
      .slice(0, MAX_CARDS)
      .map((item) => buildSiftTargetFromScanItem(item as Record<string, unknown>));
    sourceLabel = session?.name
      ? `Session: ${session.name}`
      : "Selected scan session";
  } else if (parsed.data.scope === "item") {
    if (!parsed.data.scanItemId) {
      return NextResponse.json(
        { error: "Select a scanned card to test." },
        { status: 400 }
      );
    }
    const { data, error } = await supabase
      .from("scan_items")
      .select("*, matched_card:card_catalog(*)")
      .eq("business_id", businessId)
      .eq("id", parsed.data.scanItemId)
      .limit(1);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!data || data.length === 0) {
      return NextResponse.json({ error: "Scan item not found." }, { status: 404 });
    }
    cards = [buildSiftTargetFromScanItem(data[0] as Record<string, unknown>)];
    sourceLabel = cards[0].cardName ?? "Scanned card";
  } else {
    const { data, error } = await supabase
      .from("scan_items")
      .select("*, matched_card:card_catalog(*)")
      .eq("business_id", businessId)
      .order("created_at", { ascending: false })
      .limit(MAX_CARDS + 1);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    truncated = (data?.length ?? 0) > MAX_CARDS;
    cards = (data ?? [])
      .slice(0, MAX_CARDS)
      .map((item) => buildSiftTargetFromScanItem(item as Record<string, unknown>));
    sourceLabel = "All scanned cards";
  }

  const draftRules: SiftRuleRecord[] = parsed.data.rules
    .map((rule, index) => ({
      id: rule.id && rule.id.trim() ? rule.id.trim() : `draft-rule-${index + 1}`,
      name: rule.name,
      description: rule.description ?? null,
      is_active: rule.is_active,
      is_template: rule.is_template,
      priority: rule.priority ?? nextPriority(index),
      logic_operator: rule.logic_operator,
      conditions: rule.conditions,
      actions: rule.actions,
    }))
    .sort((a, b) => a.priority - b.priority);

  const results: Array<{ card: SiftTargetCard; evaluation: SiftEvaluationResult }> =
    cards.map((card) => ({
      card,
      evaluation: evaluateCardAgainstRules(card, draftRules, null),
    }));

  const perRule: SiftSimulationRuleStat[] = draftRules.map((rule) => {
    const matchedCount = rule.is_active
      ? cards.reduce(
          (count, card) => count + (evaluateRuleMatches(card, rule) ? 1 : 0),
          0
        )
      : 0;
    const primary = rule.actions[0];
    return {
      ruleId: rule.id,
      ruleName: rule.name,
      priority: rule.priority,
      matchedCount,
      isActive: rule.is_active,
      outcome: primary
        ? `${primary.type}${primary.value ? `: ${primary.value}` : ""}`
        : "none",
    };
  });

  const summary = summarizeSiftResults(results.map((r) => r.evaluation));

  return NextResponse.json({
    scope: parsed.data.scope,
    sourceLabel,
    totalCards: cards.length,
    truncated,
    summary,
    uncertainCount: cards.filter(isCardUncertain).length,
    missingPriceCount: cards.filter((c) => c.marketValue === null).length,
    missingDataCount: cards.filter(isCardDataIncomplete).length,
    conflicts: detectRuleConflicts(draftRules),
    perRule,
    results,
  });
}
