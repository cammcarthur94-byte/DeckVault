import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";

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
    .from("inventory_merges")
    .select(
      "id, canonical_inventory_item_id, source_inventory_item_ids, location_strategy, combined_quantity, final_quantity, final_reserved, original_records, marketplace_mappings, created_at, undone_at"
    )
    .eq("business_id", tenant.activeBusiness.id)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) {
    // Gracefully handle databases before migration 0008 adds undone_at
    const fallback = await supabase
      .from("inventory_merges")
      .select(
        "id, canonical_inventory_item_id, source_inventory_item_ids, location_strategy, combined_quantity, final_quantity, final_reserved, original_records, marketplace_mappings, created_at"
      )
      .eq("business_id", tenant.activeBusiness.id)
      .order("created_at", { ascending: false })
      .limit(20);
    if (fallback.error) {
      return NextResponse.json({ merges: [] });
    }
    return NextResponse.json({
      merges: (fallback.data ?? []).map((row) => ({ ...row, undone_at: null })),
    });
  }

  return NextResponse.json({ merges: data ?? [] });
}
