import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";

/**
 * Marks a Shopify customer data request as handled and removes the stored
 * customer email and order data payload. Owner/admin only.
 */
export async function PATCH(
  _request: Request,
  context: { params: Promise<{ requestId: string }> }
) {
  const { requestId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required to manage privacy requests." },
      { status: 403 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const businessId = tenant.activeBusiness.id;
  const { data: existing } = await supabase
    .from("shopify_privacy_requests")
    .select("id, status")
    .eq("id", requestId)
    .eq("business_id", businessId)
    .maybeSingle();
  if (!existing) {
    return NextResponse.json({ error: "Privacy request not found." }, { status: 404 });
  }

  const { data: updated, error } = await supabase
    .from("shopify_privacy_requests")
    .update({
      status: "handled",
      handled_at: new Date().toISOString(),
      handled_by: tenant.user.id,
      customer_email: null,
      order_data: [],
    })
    .eq("id", requestId)
    .eq("business_id", businessId)
    .select("id, status, handled_at")
    .single();
  if (error) {
    return NextResponse.json(
      { error: error.message || "Could not update privacy request." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, request: updated });
}
