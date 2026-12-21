import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";

const togglePickedSchema = z.object({
  pickListItemId: z.string().uuid(),
  isPicked: z.boolean(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ pickListId: string }> }
) {
  const { pickListId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = togglePickedSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid pick update." }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { data: item } = await supabase
    .from("pick_list_items")
    .select("id, quantity_required")
    .eq("id", parsed.data.pickListItemId)
    .eq("pick_list_id", pickListId)
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (!item) {
    return NextResponse.json({ error: "Pick list item not found." }, { status: 404 });
  }

  await supabase
    .from("pick_list_items")
    .update({
      is_picked: parsed.data.isPicked,
      quantity_picked: parsed.data.isPicked ? item.quantity_required : 0,
      picked_by: parsed.data.isPicked ? tenant.user.id : null,
      picked_at: parsed.data.isPicked ? new Date().toISOString() : null,
    })
    .eq("id", item.id);

  // Recompute overall pick list completion status
  const { data: siblings } = await supabase
    .from("pick_list_items")
    .select("is_picked")
    .eq("pick_list_id", pickListId);

  const list = siblings ?? [];
  const pickedCount = list.filter((s) => s.is_picked).length;
  const nextStatus =
    list.length > 0 && pickedCount === list.length
      ? "completed"
      : pickedCount > 0
        ? "in_progress"
        : "open";

  await supabase
    .from("pick_lists")
    .update({
      status: nextStatus,
      completed_at: nextStatus === "completed" ? new Date().toISOString() : null,
    })
    .eq("id", pickListId);

  return NextResponse.json({ status: nextStatus, pickedCount, total: list.length });
}
