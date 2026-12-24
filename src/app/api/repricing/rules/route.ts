import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { REPRICING_STRATEGIES } from "@/lib/repricing/engine";
import {
  checkBusinessFeature,
  featureGatePayload,
} from "@/lib/billing/features";

const nullableText = z.string().trim().max(200).nullable().optional();
const nullableNumber = z.number().min(0).max(1000000).nullable().optional();

export const repricingRuleSchema = z.object({
  name: z.string().trim().min(2, "Rule name is required").max(120),
  is_active: z.boolean().default(true),
  mode: z.enum(["manual", "automatic"]).default("manual"),
  strategy: z.enum(REPRICING_STRATEGIES as [string, ...string[]]),
  adjustment_value: z.number().min(0).max(10000).default(0),
  min_price: nullableNumber,
  max_price: nullableNumber,
  min_profit_margin: z.number().min(0).max(95).nullable().optional(),
  max_percent_change: z.number().min(1).max(200).default(20),
  stale_price_hours: z.number().int().min(1).max(720).default(48),
  game_slug: nullableText,
  marketplace: nullableText,
  priority: z.number().int().min(1).max(10000).default(100),
  connection_id: z.string().uuid().nullable().optional(),
  set_name: nullableText,
  rarity: nullableText,
  finish: nullableText,
  condition: nullableText,
  language: nullableText,
  min_market_value: nullableNumber,
  max_market_value: nullableNumber,
  min_quantity: z.number().int().min(0).max(1000000).nullable().optional(),
  max_quantity: z.number().int().min(0).max(1000000).nullable().optional(),
  min_age_days: z.number().int().min(0).max(36500).nullable().optional(),
  max_age_days: z.number().int().min(0).max(36500).nullable().optional(),
  listing_status: z.enum(["active", "draft"]).nullable().optional(),
  fixed_price: nullableNumber,
  target_margin_pct: z.number().min(0).max(95).nullable().optional(),
  inventory_threshold: z.number().int().min(0).max(1000000).nullable().optional(),
  inventory_discount_pct: z.number().min(0).max(95).nullable().optional(),
  age_step_days: z.number().int().min(1).max(3650).nullable().optional(),
  age_markdown_pct: z.number().min(0).max(95).nullable().optional(),
  min_confidence: z.number().min(0).max(100).nullable().optional(),
  auto_approval_threshold_pct: z.number().min(0).max(200).nullable().optional(),
  frequency_minutes: z.number().int().min(5).max(10080).default(60),
  price_source: nullableText,
  notes: z.string().trim().max(1000).nullable().optional(),
});

export function validateRule(body: Record<string, unknown>): string | null {
  const min = body.min_price;
  const max = body.max_price;
  if (typeof min === "number" && typeof max === "number" && min > max) {
    return "Minimum price floor cannot exceed maximum price ceiling.";
  }
  if (
    typeof body.min_quantity === "number" &&
    typeof body.max_quantity === "number" &&
    body.min_quantity > body.max_quantity
  ) {
    return "Minimum quantity cannot exceed maximum quantity.";
  }
  if (
    typeof body.min_age_days === "number" &&
    typeof body.max_age_days === "number" &&
    body.min_age_days > body.max_age_days
  ) {
    return "Minimum inventory age cannot exceed maximum inventory age.";
  }
  if (
    typeof body.min_market_value === "number" &&
    typeof body.max_market_value === "number" &&
    body.min_market_value > body.max_market_value
  ) {
    return "Minimum market value cannot exceed maximum market value.";
  }
  const strategy = String(body.strategy ?? "");
  if (strategy === "fixed_price") {
    const fixed = Number(body.fixed_price ?? body.adjustment_value ?? 0);
    if (!Number.isFinite(fixed) || fixed <= 0) {
      return "Fixed-price rules require a fixed price greater than $0.";
    }
  }
  if (strategy === "target_profit") {
    const margin = Number(body.target_margin_pct ?? body.adjustment_value ?? 0);
    if (!Number.isFinite(margin) || margin <= 0 || margin >= 95) {
      return "Target-profit rules require a target margin between 0.1% and 94.9%.";
    }
  }
  return null;
}

export async function GET() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const gate = await checkBusinessFeature(
    supabase,
    tenant.activeBusiness.id,
    "rule_based_repricing"
  );
  if (!gate.allowed) {
    return NextResponse.json(featureGatePayload(gate), { status: 403 });
  }

  const { data, error } = await supabase
    .from("repricing_rules")
    .select("*")
    .eq("business_id", tenant.activeBusiness.id)
    .order("priority", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ rules: data ?? [] });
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
  const parsed = repricingRuleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const validationError = validateRule(parsed.data as Record<string, unknown>);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const gate = await checkBusinessFeature(
    supabase,
    tenant.activeBusiness.id,
    "rule_based_repricing"
  );
  if (!gate.allowed) {
    return NextResponse.json(featureGatePayload(gate), { status: 403 });
  }

  // New rules default to manual approval unless explicitly automatic, and require
  // a high confidence threshold when not supplied by the client.
  const payload = {
    ...parsed.data,
    min_confidence: parsed.data.min_confidence ?? 80,
    game_slug: parsed.data.game_slug || null,
    marketplace: parsed.data.marketplace || null,
  };

  const { data, error } = await supabase
    .from("repricing_rules")
    .insert({
      business_id: tenant.activeBusiness.id,
      ...payload,
    })
    .select("*")
    .single();

  if (error) {
    const missingSchema = /column .* does not exist|schema cache/i.test(error.message);
    return NextResponse.json(
      {
        error: missingSchema
          ? "Repricing automation schema is not applied. Run migration 0011_repricing_automation.sql."
          : error.message,
      },
      { status: missingSchema ? 503 : 500 }
    );
  }

  return NextResponse.json({ rule: data }, { status: 201 });
}
