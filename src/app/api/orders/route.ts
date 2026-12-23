import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  DEFAULT_ORDER_SORT,
  filterAndSortOrders,
  type OrderFilters,
  type OrderSortKey,
  type OrderTab,
} from "@/lib/orders/workspace";
import { buildPaginationMeta, parsePagination } from "@/lib/api/pagination";

function orderRpcErrorResponse(error: { message?: string; code?: string }) {
  const message = error.message || "Failed to create order.";
  if (error.code === "42501" || /forbidden/i.test(message)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const notFound = message.match(/^(?:inventory_not_found|order_not_found):\s*(.*)$/i);
  if (notFound) {
    return NextResponse.json({ error: notFound[1] || "Not found." }, { status: 404 });
  }
  const conflict = message.match(/^(?:insufficient_stock|archived_inventory):\s*(.*)$/i);
  if (conflict) {
    return NextResponse.json({ error: conflict[1] || message }, { status: 409 });
  }
  const invalid = message.match(/^invalid_(?:items|status):\s*(.*)$/i);
  if (invalid) {
    return NextResponse.json({ error: invalid[1] || message }, { status: 400 });
  }
  return NextResponse.json({ error: message }, { status: 500 });
}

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
        unit_price: z.number().min(0).max(9999999999.99),
      })
    )
    .min(1, "Add at least one line item")
    .max(200, "An order can contain at most 200 line items"),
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

  // One transaction creates the order, order lines, reservations, and audit
  // movements. Duplicate retries return the existing order without reserving
  // stock again; failures roll back completely inside PostgreSQL.
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    "create_manual_order_atomic",
    {
      p_business_id: tenant.activeBusiness.id,
      p_marketplace: marketplace,
      p_external_order_id: parsed.data.external_order_id,
      p_customer_reference: parsed.data.customer_reference ?? null,
      p_currency: parsed.data.currency.toUpperCase(),
      p_items: parsed.data.items,
      p_actor_id: tenant.user.id,
    }
  );

  if (rpcError) {
    return orderRpcErrorResponse(rpcError);
  }

  const result = (rpcData ?? null) as {
    duplicate?: boolean;
    order?: unknown;
    message?: string;
    error?: string;
  } | null;

  if (!result) {
    return NextResponse.json({ error: "Failed to create order." }, { status: 500 });
  }
  if (result.error) {
    return orderRpcErrorResponse({ message: result.error });
  }
  if (result.duplicate) {
    return NextResponse.json({
      duplicate: true,
      order: result.order,
      message:
        result.message ||
        "Order already imported; duplicate stock deduction prevented.",
    });
  }

  return NextResponse.json({ order: result.order }, { status: 201 });
}
