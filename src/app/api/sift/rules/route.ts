import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { detectRuleConflicts } from "@/lib/sift/engine";
import type { SiftRuleRecord } from "@/lib/sift/types";

const conditionSchema = z.object({
  field: z.enum([
    "market_value",
    "game",
    "rarity",
    "set",
    "language",
    "finish",
    "is_holo_or_reverse",
    "condition",
    "edition",
    "confidence",
  ]),
  operator: z.enum(["eq", "neq", "gt", "gte", "lt", "lte", "contains"]),
  value: z.union([z.string(), z.number(), z.boolean()]),
});

const actionSchema = z.object({
  type: z.enum([
    "keep",
    "flag_for_review",
    "mark_as_bulk",
    "assign_location",
    "assign_category",
    "exclude_from_listing",
    "assign_priority",
  ]),
  value: z.string().max(120).nullable().optional(),
});

export const siftRulePayloadSchema = z.object({
  name: z.string().trim().min(2, "Rule name is required").max(120),
  description: z.string().trim().max(300).nullable().optional(),
  is_active: z.boolean().default(true),
  is_template: z.boolean().default(false),
  priority: z.number().int().min(1).max(9999).default(100),
  logic_operator: z.enum(["AND", "OR"]).default("AND"),
  conditions: z.array(conditionSchema).min(1, "Add at least one condition").max(12),
  actions: z.array(actionSchema).min(1, "Add at least one action").max(5),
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

  // Conflict prevention check against existing active rules
  if (parsed.data.is_active) {
    const { data: existing } = await supabase
      .from("sift_rules")
      .select("*")
      .eq("business_id", tenant.activeBusiness.id)
      .eq("is_active", true);

    const candidateRule: SiftRuleRecord = {
      id: "new-rule",
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      is_active: true,
      is_template: parsed.data.is_template,
      priority: parsed.data.priority,
      logic_operator: parsed.data.logic_operator,
      conditions: parsed.data.conditions,
      actions: parsed.data.actions,
    };

    const conflicts = detectRuleConflicts([
      ...((existing as SiftRuleRecord[] | null) ?? []),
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
