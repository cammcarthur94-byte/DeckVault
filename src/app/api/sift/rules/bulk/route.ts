import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { detectRuleConflicts } from "@/lib/sift/engine";
import { validateSiftRulesForPlan } from "@/lib/sift/plan-gate";
import { getBusinessEntitlement } from "@/lib/entitlements";
import { requiredPlanForFeature } from "@/lib/billing/features";
import { siftRuleDraftSchema } from "@/lib/sift/validation";
import { nextPriority } from "@/lib/sift/rule-sets";
import type { SiftRuleRecord } from "@/lib/sift/types";

const bulkSchema = z.object({
  rules: z.array(siftRuleDraftSchema).max(100).default([]),
  deletedIds: z.array(z.string().uuid()).max(200).default([]),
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
  const parsed = bulkSchema.safeParse(body);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const path = firstIssue?.path?.join(".") ?? "payload";
    return NextResponse.json(
      {
        error: `Validation failed at ${path}: ${firstIssue?.message ?? "invalid data"}`,
        issues: parsed.error.issues.slice(0, 12),
      },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { data: existingData, error: fetchErr } = await supabase
    .from("sift_rules")
    .select("*")
    .eq("business_id", tenant.activeBusiness.id);
  if (fetchErr) {
    return NextResponse.json({ error: fetchErr.message }, { status: 500 });
  }
  const existing = (existingData as SiftRuleRecord[] | null) ?? [];
  const existingById = new Map(existing.map((r) => [r.id, r]));
  const deletedIds = new Set(parsed.data.deletedIds);

  // Enforce the sifting plan limits on the rule list after this save.
  const incomingIds = new Set(
    parsed.data.rules
      .map((draft) => draft.id)
      .filter((id): id is string => Boolean(id))
  );
  const proposedRules: Array<
    Pick<
      SiftRuleRecord,
      "is_active" | "logic_operator" | "conditions" | "actions"
    >
  > = [
    ...existing
      .filter((rule) => !deletedIds.has(rule.id) && !incomingIds.has(rule.id))
      .map((rule) => ({
        is_active: rule.is_active,
        logic_operator: rule.logic_operator,
        conditions: rule.conditions,
        actions: rule.actions,
      })),
    ...parsed.data.rules.map((draft) => ({
      is_active: draft.is_active,
      logic_operator: draft.logic_operator,
      conditions: draft.conditions,
      actions: draft.actions,
    })),
  ];
  const { entitlement } = await getBusinessEntitlement(
    supabase,
    tenant.activeBusiness.id
  );
  const planError = validateSiftRulesForPlan(
    entitlement.planKey,
    proposedRules
  );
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

  const saved: SiftRuleRecord[] = [];

  for (let index = 0; index < parsed.data.rules.length; index += 1) {
    const draft = parsed.data.rules[index];
    const priority = nextPriority(index);
    const row = {
      business_id: tenant.activeBusiness.id,
      name: draft.name,
      description: draft.description ?? null,
      is_active: draft.is_active,
      is_template: draft.is_template,
      priority,
      logic_operator: draft.logic_operator,
      conditions: draft.conditions,
      actions: draft.actions,
    };
    const current = draft.id ? existingById.get(draft.id) : undefined;

    if (current) {
      const { data, error } = await supabase
        .from("sift_rules")
        .update(row)
        .eq("id", current.id)
        .eq("business_id", tenant.activeBusiness.id)
        .select("*")
        .single();
      if (error || !data) {
        return NextResponse.json(
          { error: error?.message ?? "Could not update rule." },
          { status: 500 }
        );
      }
      saved.push(data as SiftRuleRecord);
      deletedIds.delete(current.id);
    } else {
      const { data, error } = await supabase
        .from("sift_rules")
        .insert(row)
        .select("*")
        .single();
      if (error || !data) {
        return NextResponse.json(
          { error: error?.message ?? "Could not create rule." },
          { status: 500 }
        );
      }
      saved.push(data as SiftRuleRecord);
    }
  }

  const toDelete = Array.from(deletedIds).filter((id) => existingById.has(id));
  if (toDelete.length > 0) {
    const { error } = await supabase
      .from("sift_rules")
      .delete()
      .eq("business_id", tenant.activeBusiness.id)
      .in("id", toDelete);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
  }

  return NextResponse.json({
    rules: saved,
    conflicts: detectRuleConflicts(saved),
  });
}
