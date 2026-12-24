import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { getRepricingSettings } from "@/lib/repricing/service";
import {
  checkBusinessFeature,
  featureGatePayload,
} from "@/lib/billing/features";

const settingsSchema = z.object({
  auto_repricing_paused: z.boolean().optional(),
  default_mode: z.enum(["manual", "automatic"]).optional(),
  default_min_profit_margin: z.number().min(0).max(95).optional(),
  default_max_percent_change: z.number().min(1).max(200).optional(),
  default_stale_price_hours: z.number().int().min(1).max(720).optional(),
  default_auto_approval_threshold_pct: z.number().min(0).max(200).nullable().optional(),
  default_seller_shipping_cost: z.number().min(0).max(10000).optional(),
  default_min_confidence: z.number().min(0).max(100).optional(),
  default_frequency_minutes: z.number().int().min(5).max(10080).optional(),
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
  const gate = await checkBusinessFeature(
    supabase,
    tenant.activeBusiness.id,
    "rule_based_repricing"
  );
  if (!gate.allowed) {
    return NextResponse.json(featureGatePayload(gate), { status: 403 });
  }
  const settings = await getRepricingSettings(supabase, tenant.activeBusiness.id);
  return NextResponse.json({ settings });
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
  const parsed = settingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const businessId = tenant.activeBusiness.id;
  const gate = await checkBusinessFeature(
    supabase,
    businessId,
    "rule_based_repricing"
  );
  if (!gate.allowed) {
    return NextResponse.json(featureGatePayload(gate), { status: 403 });
  }
  const current = await getRepricingSettings(supabase, businessId);
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("repricing_settings")
    .upsert(
      {
        ...current,
        ...parsed.data,
        business_id: businessId,
        updated_by: tenant.user.id,
        updated_at: now,
      },
      { onConflict: "business_id" }
    )
    .select("*")
    .single();

  if (error) {
    const missingSchema = /repricing_settings|column .* does not exist|schema cache/i.test(error.message);
    return NextResponse.json(
      {
        error: missingSchema
          ? "Repricing settings schema is not applied. Run migration 0011_repricing_automation.sql."
          : error.message,
      },
      { status: missingSchema ? 503 : 500 }
    );
  }

  return NextResponse.json({ settings: data });
}
