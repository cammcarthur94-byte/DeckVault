import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  checkBusinessFeature,
  featureGatePayload,
} from "@/lib/billing/features";
import {
  SIFT_RULE_SETS_METADATA_KEY,
  buildRuleSetsMetadata,
  extractRuleSetsFromMetadata,
  normalizeRuleSets,
} from "@/lib/sift/rule-sets";

const putSchema = z.object({
  manifest: z.unknown(),
});

async function loadRuleIds(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  businessId: string
): Promise<{ ids: string[]; error?: string }> {
  if (!supabase) return { ids: [], error: "Supabase not configured." };
  const { data, error } = await supabase
    .from("sift_rules")
    .select("id")
    .eq("business_id", businessId);
  if (error) return { ids: [], error: error.message };
  return {
    ids: ((data as Array<{ id: string }> | null) ?? []).map((r) => r.id),
  };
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

  const { ids, error } = await loadRuleIds(supabase, tenant.activeBusiness.id);
  if (error) {
    return NextResponse.json({ error }, { status: 500 });
  }

  const { data: userRes } = await supabase.auth.getUser();
  const raw = extractRuleSetsFromMetadata(
    userRes.user?.user_metadata as Record<string, unknown> | undefined,
    tenant.activeBusiness.id
  );
  return NextResponse.json({ manifest: normalizeRuleSets(raw, ids) });
}

export async function PUT(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = putSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid rule set data." }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const gate = await checkBusinessFeature(
    supabase,
    tenant.activeBusiness.id,
    "custom_sifting_rules"
  );
  if (!gate.allowed) {
    return NextResponse.json(featureGatePayload(gate), { status: 403 });
  }

  const { ids, error } = await loadRuleIds(supabase, tenant.activeBusiness.id);
  if (error) {
    return NextResponse.json({ error }, { status: 500 });
  }

  const manifest = normalizeRuleSets(parsed.data.manifest, ids);

  const { data: userRes } = await supabase.auth.getUser();
  const existingMeta = (userRes.user?.user_metadata ?? {}) as Record<
    string,
    unknown
  >;
  const nextMap = buildRuleSetsMetadata(
    existingMeta,
    tenant.activeBusiness.id,
    manifest
  );
  const { error: updateErr } = await supabase.auth.updateUser({
    data: { [SIFT_RULE_SETS_METADATA_KEY]: nextMap },
  });
  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  return NextResponse.json({ manifest });
}
