import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { repricingRuleSchema, validateRule } from "@/app/api/repricing/rules/route";
import {
  checkBusinessFeature,
  featureGatePayload,
} from "@/lib/billing/features";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ ruleId: string }> }
) {
  const { ruleId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = repricingRuleSchema.partial().safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid rule update.", issues: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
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

  const { data: existing, error: existingError } = await supabase
    .from("repricing_rules")
    .select("*")
    .eq("id", ruleId)
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (existingError) {
    return NextResponse.json({ error: existingError.message }, { status: 500 });
  }
  if (!existing) {
    return NextResponse.json({ error: "Rule not found." }, { status: 404 });
  }

  const validationError = validateRule({
    ...(existing as Record<string, unknown>),
    ...(parsed.data as Record<string, unknown>),
  });
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("repricing_rules")
    .update(parsed.data)
    .eq("id", ruleId)
    .eq("business_id", tenant.activeBusiness.id)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ rule: data });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ ruleId: string }> }
) {
  const { ruleId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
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

  const { error } = await supabase
    .from("repricing_rules")
    .delete()
    .eq("id", ruleId)
    .eq("business_id", tenant.activeBusiness.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ deleted: true });
}
