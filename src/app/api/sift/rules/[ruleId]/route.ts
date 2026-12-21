import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { siftRulePayloadSchema } from "@/app/api/sift/rules/route";
import { detectRuleConflicts } from "@/lib/sift/engine";
import type { SiftRuleRecord } from "@/lib/sift/types";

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
  const parsed = siftRulePayloadSchema.partial().safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid rule update" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { data: allRules } = await supabase
    .from("sift_rules")
    .select("*")
    .eq("business_id", tenant.activeBusiness.id);

  const current = ((allRules as SiftRuleRecord[] | null) ?? []).find(
    (r) => r.id === ruleId
  );
  if (!current) {
    return NextResponse.json({ error: "Rule not found." }, { status: 404 });
  }

  const merged: SiftRuleRecord = { ...current, ...parsed.data };
  if (merged.is_active) {
    const others = ((allRules as SiftRuleRecord[] | null) ?? []).filter(
      (r) => r.id !== ruleId && r.is_active
    );
    const conflicts = detectRuleConflicts([...others, merged]).filter(
      (c) => c.ruleAId === ruleId || c.ruleBId === ruleId
    );
    if (conflicts.length > 0) {
      return NextResponse.json(
        { error: `Rule conflict detected: ${conflicts[0].reason}`, conflicts },
        { status: 409 }
      );
    }
  }

  const { data, error } = await supabase
    .from("sift_rules")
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

  const { error } = await supabase
    .from("sift_rules")
    .delete()
    .eq("id", ruleId)
    .eq("business_id", tenant.activeBusiness.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ deleted: true });
}
