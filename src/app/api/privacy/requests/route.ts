import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";

/** Returns the count of pending Shopify privacy requests for owners/admins. */
export async function GET() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ pending: 0 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json({ pending: 0 });
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ pending: 0 });
  }
  const { count, error } = await supabase
    .from("shopify_privacy_requests")
    .select("id", { count: "exact", head: true })
    .eq("business_id", tenant.activeBusiness.id)
    .eq("status", "pending");
  if (error) {
    return NextResponse.json({ pending: 0 });
  }
  return NextResponse.json({ pending: count ?? 0 });
}
