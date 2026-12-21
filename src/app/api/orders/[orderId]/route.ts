import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  computeStockTransition,
  type FulfillmentStatus,
  type OrderStatus,
} from "@/lib/orders/helpers";

const patchOrderSchema = z.object({
  order_status: z.enum([
    "new",
    "awaiting_fulfillment",
    "picking",
    "packed",
    "shipped",
    "completed",
    "canceled",
    "exception",
  ]),
});

const FULFILLMENT_BY_ORDER_STATUS: Record<OrderStatus, FulfillmentStatus> = {
  new: "unfulfilled",
  awaiting_fulfillment: "unfulfilled",
  picking: "picking",
  packed: "packed",
  shipped: "shipped",
  completed: "delivered",
  canceled: "canceled",
  exception: "unfulfilled",
};

export async function PATCH(
  request: Request,
  context: { params: Promise<{ orderId: string }> }
) {
  const { orderId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = patchOrderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid status update." }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { data: order } = await supabase
    .from("orders")
    .select("*, items:order_items(*)")
    .eq("id", orderId)
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (!order) {
    return NextResponse.json({ error: "Order not found." }, { status: 404 });
  }

  const prevStatus = order.order_status as OrderStatus;
  const nextStatus = parsed.data.order_status;

  if (prevStatus === nextStatus) {
    return NextResponse.json({ order });
  }

  // Apply stock transition per order item
  const orderItems = (order.items ?? []) as Array<{
    inventory_item_id: string | null;
    quantity: number;
  }>;

  for (const line of orderItems) {
    if (!line.inventory_item_id) continue;
    const { data: inv } = await supabase
      .from("inventory_items")
      .select("id, quantity, reserved_quantity, location_id")
      .eq("id", line.inventory_item_id)
      .eq("business_id", tenant.activeBusiness.id)
      .maybeSingle();

    if (!inv) continue;

    const transition = computeStockTransition({
      currentQuantity: inv.quantity,
      currentReserved: inv.reserved_quantity,
      itemQuantity: line.quantity,
      previousStatus: prevStatus,
      nextStatus,
    });

    if (transition.movementType) {
      await supabase
        .from("inventory_items")
        .update({
          quantity: transition.nextQuantity,
          reserved_quantity: transition.nextReserved,
          listing_status:
            transition.nextQuantity === 0 ? "sold_out" : undefined,
        })
        .eq("id", inv.id);

      await supabase.from("inventory_movements").insert({
        business_id: tenant.activeBusiness.id,
        inventory_item_id: inv.id,
        from_location_id: inv.location_id,
        to_location_id: inv.location_id,
        quantity_delta: transition.quantityDelta,
        movement_type: transition.movementType,
        reference_type: "order",
        reference_id: order.id,
        notes: `Order ${order.external_order_id} status changed ${prevStatus} → ${nextStatus}`,
        performed_by: tenant.user.id,
      });
    }
  }

  const { data: updated, error } = await supabase
    .from("orders")
    .update({
      order_status: nextStatus,
      fulfillment_status: FULFILLMENT_BY_ORDER_STATUS[nextStatus],
    })
    .eq("id", orderId)
    .eq("business_id", tenant.activeBusiness.id)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ order: updated });
}
