import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";

const createPickListSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  listType: z.enum(["individual", "batch"]).default("batch"),
  orderIds: z.array(z.string().uuid()).min(1, "Select at least one order").max(100),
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
    .from("pick_lists")
    .select(
      `
      *,
      items:pick_list_items(
        id,
        order_id,
        order_item_id,
        inventory_item_id,
        location_path,
        quantity_required,
        quantity_picked,
        is_picked,
        picked_at,
        order:orders(external_order_id, marketplace),
        order_item:order_items(sku, card_name, card_number)
      )
    `
    )
    .eq("business_id", tenant.activeBusiness.id)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ pickLists: data ?? [] });
}

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = createPickListSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Select at least one order." }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { data: orders, error: ordersErr } = await supabase
    .from("orders")
    .select("id, external_order_id, order_status, items:order_items(*)")
    .eq("business_id", tenant.activeBusiness.id)
    .in("id", parsed.data.orderIds);

  if (ordersErr || !orders || orders.length === 0) {
    return NextResponse.json(
      { error: ordersErr?.message || "Selected orders not found." },
      { status: 404 }
    );
  }

  const invalidOrders = orders.filter(
    (o) => o.order_status === "canceled" || o.order_status === "completed"
  );
  if (invalidOrders.length > 0) {
    return NextResponse.json(
      { error: "Cannot generate pick lists for canceled or completed orders." },
      { status: 409 }
    );
  }

  const listType =
    orders.length === 1 ? "individual" : parsed.data.listType;
  const defaultName =
    listType === "individual"
      ? `Pick List — Order ${orders[0].external_order_id}`
      : `Batch Pick List (${orders.length} orders) — ${new Date().toLocaleDateString()}`;

  const { data: pickList, error: plErr } = await supabase
    .from("pick_lists")
    .insert({
      business_id: tenant.activeBusiness.id,
      name: parsed.data.name || defaultName,
      list_type: listType,
      status: "open",
      created_by: tenant.user.id,
    })
    .select("*")
    .single();

  if (plErr || !pickList) {
    return NextResponse.json(
      { error: plErr?.message || "Failed to create pick list." },
      { status: 500 }
    );
  }

  const pickItemRows: Array<Record<string, unknown>> = [];
  for (const order of orders) {
    const lines = (order.items ?? []) as Array<{
      id: string;
      inventory_item_id: string | null;
      quantity: number;
      location_snapshot: string | null;
    }>;

    for (const line of lines) {
      pickItemRows.push({
        business_id: tenant.activeBusiness.id,
        pick_list_id: pickList.id,
        order_id: order.id,
        order_item_id: line.id,
        inventory_item_id: line.inventory_item_id,
        location_path: line.location_snapshot || "Unassigned",
        quantity_required: line.quantity,
        quantity_picked: 0,
        is_picked: false,
      });
    }
  }

  if (pickItemRows.length > 0) {
    await supabase.from("pick_list_items").insert(pickItemRows);
  }

  // Mark orders as picking
  await supabase
    .from("orders")
    .update({ order_status: "picking", fulfillment_status: "picking" })
    .eq("business_id", tenant.activeBusiness.id)
    .in(
      "id",
      orders.map((o) => o.id)
    );

  return NextResponse.json(
    { pickList, itemCount: pickItemRows.length },
    { status: 201 }
  );
}
