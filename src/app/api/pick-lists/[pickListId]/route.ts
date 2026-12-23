import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { transitionPickList } from "@/lib/orders/picking";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start_picking") }),
  z.object({
    action: z.literal("confirm_quantities"),
    items: z
      .array(
        z.object({
          itemId: z.string().min(1),
          quantityPicked: z.number().int().min(0),
        })
      )
      .min(1)
      .max(500),
  }),
  z.object({ action: z.literal("mark_picked") }),
  z.object({ action: z.literal("mark_packed") }),
  z.object({
    action: z.literal("register_print"),
    startPicking: z.boolean().optional(),
  }),
]);

const legacyToggleSchema = z.object({
  pickListItemId: z.string().min(1),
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
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  const businessId = tenant.activeBusiness.id;

  const actionParsed = actionSchema.safeParse(body);
  if (actionParsed.success) {
    const result = await transitionPickList(supabase, {
      businessId,
      userId: tenant.user.id,
      pickListId,
      input: actionParsed.data,
    });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({
      ok: true,
      status: result.listStatus,
      listStatus: result.listStatus,
      pickingStatus: result.status,
      printCount: result.printCount,
      updatedItems: result.updatedItems,
      shortages: result.shortages,
    });
  }

  const legacyParsed = legacyToggleSchema.safeParse(body);
  if (!legacyParsed.success) {
    return NextResponse.json({ error: "Invalid pick update." }, { status: 400 });
  }

  const { data: item } = await supabase
    .from("pick_list_items")
    .select("id, order_id, quantity_required")
    .eq("id", legacyParsed.data.pickListItemId)
    .eq("pick_list_id", pickListId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (!item) {
    return NextResponse.json({ error: "Pick list item not found." }, { status: 404 });
  }

  await supabase
    .from("pick_list_items")
    .update({
      is_picked: legacyParsed.data.isPicked,
      quantity_picked: legacyParsed.data.isPicked ? item.quantity_required : 0,
      picked_by: legacyParsed.data.isPicked ? tenant.user.id : null,
      picked_at: legacyParsed.data.isPicked ? new Date().toISOString() : null,
    })
    .eq("id", item.id);

  const { data: siblings } = await supabase
    .from("pick_list_items")
    .select("is_picked, order_id")
    .eq("pick_list_id", pickListId);
  const list = siblings ?? [];
  const pickedCount = list.filter((s) => s.is_picked).length;
  const nextStatus =
    list.length > 0 && pickedCount === list.length
      ? "picked"
      : pickedCount > 0
        ? "picking"
        : "ready";

  await supabase
    .from("pick_lists")
    .update({
      status: nextStatus,
      completed_at: null,
    })
    .eq("id", pickListId)
    .eq("business_id", businessId);

  const orderIds = Array.from(
    new Set(list.map((row) => row.order_id).filter(Boolean))
  );
  if (orderIds.length > 0 && nextStatus !== "ready") {
    await supabase
      .from("orders")
      .update({ picking_status: nextStatus })
      .eq("business_id", businessId)
      .in("id", orderIds);
  }

  return NextResponse.json({ status: nextStatus, pickedCount, total: list.length });
}
