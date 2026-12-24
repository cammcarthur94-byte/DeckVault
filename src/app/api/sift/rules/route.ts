import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { detectRuleConflicts } from "@/lib/sift/engine";
import { validateSiftRulesForPlan } from "@/lib/sift/plan-gate";
import { getBusinessEntitlement } from "@/lib/entitlements";
import { requiredPlanForFeature } from "@/lib/billing/features";
import { siftRulePayloadSchema } from "@/lib/sift/validation";
import type { SiftRuleRecord } from "@/lib/sift/types";

export { siftRulePayloadSchema };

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
    .from("sift_rules")
    .select("*")
    .eq("business_id", tenant.activeBusiness.id)
    .order("priority", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const rules = (data as SiftRuleRecord[] | null) ?? [];
  const conflicts = detectRuleConflicts(rules);

  return NextResponse.json({ rules, conflicts });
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
  const parsed = siftRulePayloadSchema.safeParse(body);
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
  const { data: existingData } = await supabase
    .from("sift_rules")
    .select("*")
    .eq("business_id", businessId);
  const existingRules = (existingData as SiftRuleRecord[] | null) ?? [];

  const candidateRule: SiftRuleRecord = {
    id: "new-rule",
    name: parsed.data.name,
    description: parsed.data.description ?? null,
    is_active: parsed.data.is_active,
    is_template: parsed.data.is_template,
    priority: parsed.data.priority,
    logic_operator: parsed.data.logic_operator,
    conditions: parsed.data.conditions,
    actions: parsed.data.actions,
  };

  const { entitlement } = await getBusinessEntitlement(supabase, businessId);
  const planError = validateSiftRulesForPlan(entitlement.planKey, [
    ...existingRules,
    candidateRule,
  ]);
  if (planError) {
    return NextResponse.json(
      {
        error: planError,
        code: "PLAN_FEATURE_REQUIRED",
        feature: "custom_sifting_rules",
        requiredPlan: requiredPlanForFeature("custom_sifting_rules"),
      },
      { status: 403 }
    );
  }

  // Conflict prevention check against existing active rules
  if (parsed.data.is_active) {
    const activeExisting = existingRules.filter((rule) => rule.is_active);
    const conflicts = detectRuleConflicts([
      ...activeExisting,
      candidateRule,
    ]).filter((c) => c.ruleAId === "new-rule" || c.ruleBId === "new-rule");

    if (conflicts.length > 0) {
      return NextResponse.json(
        {
          error: `Rule conflict detected: ${conflicts[0].reason}`,
          conflicts,
        },
        { status: 409 }
      );
    }
  }

  const { data, error } = await supabase
    .from("sift_rules")
    .insert({
      business_id: tenant.activeBusiness.id,
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      is_active: parsed.data.is_active,
      is_template: parsed.data.is_template,
      priority: parsed.data.priority,
      logic_operator: parsed.data.logic_operator,
      conditions: parsed.data.conditions,
      actions: parsed.data.actions,
    })
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ rule: data }, { status: 201 });
}
