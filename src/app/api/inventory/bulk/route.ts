import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";

const bulkMoveSchema = z.object({
  itemIds: z.array(z.string().uuid()).min(1).max(200),
  targetLocationId: z.string().uuid().nullable(),
  notes: z.string().max(200).optional(),
});

export async function PATCH(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = bulkMoveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid bulk move payload" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  if (parsed.data.targetLocationId) {
    const { data: targetLoc } = await supabase
      .from("inventory_locations")
      .select("id, is_archived")
      .eq("id", parsed.data.targetLocationId)
      .eq("business_id", tenant.activeBusiness.id)
      .maybeSingle();

    if (!targetLoc) {
      return NextResponse.json({ error: "Target location not found." }, { status: 404 });
    }
    if (targetLoc.is_archived) {
      return NextResponse.json(
        { error: "Cannot move inventory into an archived location." },
        { status: 409 }
      );
    }
  }

  const { data: items, error: fetchErr } = await supabase
    .from("inventory_items")
    .select("id, location_id")
    .eq("business_id", tenant.activeBusiness.id)
    .in("id", parsed.data.itemIds);

  if (fetchErr || !items) {
    return NextResponse.json(
      { error: fetchErr?.message || "Failed to load selected items." },
      { status: 500 }
    );
  }

  const { error: updateErr } = await supabase
    .from("inventory_items")
    .update({ location_id: parsed.data.targetLocationId })
    .eq("business_id", tenant.activeBusiness.id)
    .in("id", parsed.data.itemIds);

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  const movements = items
    .filter((i) => i.location_id !== parsed.data.targetLocationId)
    .map((i) => ({
      business_id: tenant.activeBusiness!.id,
      inventory_item_id: i.id,
      from_location_id: i.location_id,
      to_location_id: parsed.data.targetLocationId,
      quantity_delta: 0,
      movement_type: "location_move",
      notes: parsed.data.notes || "Bulk location transfer",
      performed_by: tenant.user!.id,
    }));

  if (movements.length > 0) {
    await supabase.from("inventory_movements").insert(movements);
  }

  return NextResponse.json({ movedCount: movements.length });
}
