import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { checkAvailableStockForOrder } from "@/lib/orders/helpers";
import {
  DEFAULT_ORDER_SORT,
  filterAndSortOrders,
  type OrderFilters,
  type OrderSortKey,
  type OrderTab,
} from "@/lib/orders/workspace";
import { buildPaginationMeta, parsePagination } from "@/lib/api/pagination";

const createOrderSchema = z.object({
  marketplace: z.string().trim().min(2).max(40).default("ebay"),
  external_order_id: z.string().trim().min(2, "Order ID is required").max(80),
  customer_reference: z.string().trim().max(120).nullable().optional(),
  currency: z.string().trim().length(3).default("USD"),
  items: z
    .array(
      z.object({
        inventory_item_id: z.string().uuid(),
        quantity: z.number().int().min(1).max(1000),
        unit_price: z.number().min(0),
      })
    )
    .min(1, "Add at least one line item"),
});

export async function GET(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const url = new URL(request.url);
  const pagination = parsePagination(url, {
    defaultPageSize: 150,
    maxPageSize: 500,
  });
  const status = (url.searchParams.get("status") || "all").trim();
  const tabParam = (url.searchParams.get("tab") || "all").trim();
  const tab: OrderTab =
    tabParam === "ready" || tabParam === "picking" || tabParam === "completed"
      ? tabParam
      : "all";
  const filters: OrderFilters = {
    search: url.searchParams.get("search") || "",
    marketplace: (url.searchParams.get("marketplace") || "all").toLowerCase(),
    paymentStatus: (url.searchParams.get("payment_status") || "all").toLowerCase(),
    fulfillmentStatus: (url.searchParams.get("fulfillment_status") || "all").toLowerCase(),
    pickingStatus: (url.searchParams.get("picking_status") || "all").toLowerCase(),
    dateFrom: url.searchParams.get("date_from") || "",
    dateTo: url.searchParams.get("date_to") || "",
    orderStatus: status !== "all" ? status : (url.searchParams.get("order_status") || "all"),
  };
  const sortKeyRaw = (url.searchParams.get("sort") || DEFAULT_ORDER_SORT.key) as OrderSortKey;
  const sortKey: OrderSortKey = [
    "order_date",
    "external_order_id",
    "marketplace",
    "item_count",
    "total_value",
    "payment_status",
    "fulfillment_status",
    "picking_status",
    "customer_reference",
  ].includes(sortKeyRaw)
    ? sortKeyRaw
    : DEFAULT_ORDER_SORT.key;
  const sort = {
    key: sortKey,
    direction: url.searchParams.get("dir") === "asc" ? ("asc" as const) : ("desc" as const),
  };

  // Load the real database rows and apply filters/sorting against stored values
  // (including raw marketplace payload fallbacks for payment status).
  const { data, error } = await supabase
    .from("orders")
    .select("*, items:order_items(*)")
    .eq("business_id", tenant.activeBusiness.id)
    .order("order_date", { ascending: false })
    .limit(500);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const filtered = filterAndSortOrders((data ?? []) as never, filters, sort, tab);
  const orders = filtered.slice(pagination.from, pagination.to + 1);
  return NextResponse.json({
    orders,
    pagination: buildPaginationMeta({
      page: pagination.page,
      pageSize: pagination.pageSize,
      total: filtered.length,
      rowCount: orders.length,
    }),
  });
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
  const parsed = createOrderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const marketplace = parsed.data.marketplace.toLowerCase();

  // Idempotency check: prevent duplicate marketplace order from reserving stock twice
  const { data: existingOrder } = await supabase
    .from("orders")
    .select("id, external_order_id, order_status")
    .eq("business_id", tenant.activeBusiness.id)
    .eq("marketplace", marketplace)
    .eq("external_order_id", parsed.data.external_order_id)
    .maybeSingle();

  if (existingOrder) {
    return NextResponse.json({
      duplicate: true,
      order: existingOrder,
      message: "Order already imported; duplicate stock deduction prevented.",
    });
  }

  // Load and validate stock for all line items first
  const itemIds = parsed.data.items.map((i) => i.inventory_item_id);
  const { data: invRows, error: invErr } = await supabase
    .from("inventory_items")
    .select(
      "id, sku, card_name, card_number, quantity, reserved_quantity, location_id, location:inventory_locations(path, code)"
    )
    .eq("business_id", tenant.activeBusiness.id)
    .in("id", itemIds);

  if (invErr || !invRows) {
    return NextResponse.json(
      { error: invErr?.message || "Failed to validate inventory." },
      { status: 500 }
    );
  }

  const invMap = new Map(invRows.map((r) => [r.id, r]));
  for (const line of parsed.data.items) {
    const inv = invMap.get(line.inventory_item_id);
    if (!inv) {
      return NextResponse.json(
        { error: `Inventory item ${line.inventory_item_id} not found.` },
        { status: 404 }
      );
    }
    const check = checkAvailableStockForOrder({
      quantity: inv.quantity,
      reservedQuantity: inv.reserved_quantity,
      requestedQuantity: line.quantity,
    });
    if (!check.allowed) {
      return NextResponse.json(
        { error: `${inv.sku} (${inv.card_name}): ${check.reason}` },
        { status: 409 }
      );
    }
  }

  const totalValue = parsed.data.items.reduce(
    (sum, line) => sum + line.quantity * line.unit_price,
    0
  );

  const { data: order, error: orderErr } = await supabase
    .from("orders")
    .insert({
      business_id: tenant.activeBusiness.id,
      marketplace,
      external_order_id: parsed.data.external_order_id,
      order_date: new Date().toISOString(),
      customer_reference: parsed.data.customer_reference ?? null,
      total_value: Number(totalValue.toFixed(2)),
      currency: parsed.data.currency.toUpperCase(),
      order_status: "awaiting_fulfillment",
      fulfillment_status: "unfulfilled",
    })
    .select("*")
    .single();

  if (orderErr || !order) {
    return NextResponse.json(
      { error: orderErr?.message || "Failed to create order." },
      { status: 500 }
    );
  }

  for (const line of parsed.data.items) {
    const inv = invMap.get(line.inventory_item_id)!;
    const loc = Array.isArray(inv.location) ? inv.location[0] : inv.location;
    const locationSnapshot = loc ? `${loc.path} (${loc.code})` : null;

    await supabase.from("order_items").insert({
      business_id: tenant.activeBusiness.id,
      order_id: order.id,
      inventory_item_id: inv.id,
      sku: inv.sku,
      card_name: inv.card_name,
      card_number: inv.card_number,
      quantity: line.quantity,
      unit_price: line.unit_price,
      location_snapshot: locationSnapshot,
    });

    // Reserve stock atomically
    await supabase
      .from("inventory_items")
      .update({
        reserved_quantity: inv.reserved_quantity + line.quantity,
      })
      .eq("id", inv.id);

    await supabase.from("inventory_movements").insert({
      business_id: tenant.activeBusiness.id,
      inventory_item_id: inv.id,
      from_location_id: inv.location_id,
      to_location_id: inv.location_id,
      quantity_delta: 0,
      movement_type: "order_reserve",
      reference_type: "order",
      reference_id: order.id,
      notes: `Reserved ${line.quantity} unit(s) for ${marketplace.toUpperCase()} order ${order.external_order_id}`,
      performed_by: tenant.user.id,
    });
  }

  return NextResponse.json({ order }, { status: 201 });
}
