import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { repricingRuleSchema, validateRule } from "@/app/api/repricing/rules/route";
import { loadRepricingPreview } from "@/lib/repricing/service";
import type { RepricingRuleRecord } from "@/lib/repricing/engine";
import {
  checkBusinessFeature,
  featureGatePayload,
} from "@/lib/billing/features";

/** Unsaved-rule preview for the guided builder. Never writes to the database. */
export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = repricingRuleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid rule draft.", issues: parsed.error.flatten().fieldErrors },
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

  const draftRule: RepricingRuleRecord = {
    ...(parsed.data as unknown as RepricingRuleRecord),
    id: "draft-rule",
    name: parsed.data.name,
    is_active: true,
  };

  try {
    const preview = await loadRepricingPreview(supabase, tenant.activeBusiness.id, {
      draftRule,
    });
    return NextResponse.json({
      recommendations: preview.recommendations,
      listings: preview.listings,
      metrics: preview.metrics,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const missingSchema = /repricing_settings|column .* does not exist|schema cache/i.test(message);
    return NextResponse.json(
      {
        error: missingSchema
          ? "Repricing automation schema is not applied. Run migration 0011_repricing_automation.sql."
          : message,
      },
      { status: missingSchema ? 503 : 500 }
    );
  }
}
