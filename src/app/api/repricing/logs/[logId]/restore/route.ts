import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { restoreRepricingLogPrice } from "@/lib/repricing/service";
import {
  checkBusinessFeature,
  featureGatePayload,
} from "@/lib/billing/features";

export async function POST(
  _request: Request,
  context: { params: Promise<{ logId: string }> }
) {
  const { logId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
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

  const { data: log } = await supabase
    .from("repricing_logs")
    .select("*")
    .eq("id", logId)
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (!log) {
    return NextResponse.json({ error: "Repricing history entry not found." }, { status: 404 });
  }
  if (log.previous_price === null || log.previous_price === undefined) {
    return NextResponse.json({ error: "This history entry has no previous price to restore." }, { status: 400 });
  }
  if (log.note === "Manual price restore from repricing history.") {
    // Restoring a restore would just swap back to the pre-restore price, which is valid.
  }

  const result = await restoreRepricingLogPrice(supabase, {
    businessId: tenant.activeBusiness.id,
    userId: tenant.user.id,
    log: log as Record<string, unknown>,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error || "Restore failed.", apiResult: result.apiResult },
      { status: result.status }
    );
  }
  return NextResponse.json({ status: "restored", apiResult: result.apiResult });
}
