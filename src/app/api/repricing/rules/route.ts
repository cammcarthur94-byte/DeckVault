import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";

export const repricingRuleSchema = z.object({
  name: z.string().trim().min(2, "Rule name is required").max(120),
  is_active: z.boolean().default(true),
  mode: z.enum(["manual", "automatic"]).default("manual"),
  strategy: z.enum([
    "match_market",
    "percent_above",
    "percent_below",
    "fixed_above",
    "fixed_below",
  ]),
  adjustment_value: z.number().min(0).max(10000).default(0),
  min_price: z.number().min(0).nullable().optional(),
  max_price: z.number().min(0).nullable().optional(),
  min_profit_margin: z.number().min(0).max(1000).nullable().optional(),
  max_percent_change: z.number().min(1).max(200).default(20),
  stale_price_hours: z.number().int().min(1).max(720).default(48),
  game_slug: z.string().trim().nullable().optional(),
  marketplace: z.string().trim().nullable().optional(),
});

export async function GET() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { data, error } = await supabase
    .from("repricing_rules")
    .select("*")
    .eq("business_id", tenant.activeBusiness.id)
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

  if (
    parsed.data.min_price !== null &&
    parsed.data.min_price !== undefined &&
    parsed.data.max_price !== null &&
    parsed.data.max_price !== undefined &&
    parsed.data.min_price > parsed.data.max_price
  ) {
    return NextResponse.json(
      { error: "Minimum price floor cannot exceed maximum price ceiling." },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { data, error } = await supabase
    .from("repricing_rules")
    .insert({
      business_id: tenant.activeBusiness.id,
      ...parsed.data,
      game_slug: parsed.data.game_slug || null,
      marketplace: parsed.data.marketplace || null,
    })
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ rule: data }, { status: 201 });
}
