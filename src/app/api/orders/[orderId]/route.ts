import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";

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

function orderStatusRpcErrorResponse(error: { message?: string; code?: string }) {
  const message = error.message || "Failed to update order status.";
  if (error.code === "42501" || /forbidden/i.test(message)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const notFound = message.match(/^(?:order_not_found|inventory_not_found):\s*(.*)$/i);
  if (notFound) {
    return NextResponse.json({ error: notFound[1] || "Order not found." }, { status: 404 });
  }
  const invalid = message.match(/^invalid_status:\s*(.*)$/i);
  if (invalid) {
    return NextResponse.json({ error: invalid[1] || "Invalid status update." }, { status: 400 });
  }
  const invalidTransition = message.match(/^invalid_transition:\s*(.*)$/i);
  if (invalidTransition) {
    return NextResponse.json(
      { error: invalidTransition[1] || "Invalid status transition." },
      { status: 409 }
    );
  }
  return NextResponse.json({ error: message }, { status: 500 });
}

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

  // One transaction locks the order and inventory, applies stock transitions
  // idempotently, records movements, and updates the order status atomically.
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    "transition_order_status_atomic",
    {
      p_business_id: tenant.activeBusiness.id,
      p_order_id: orderId,
      p_next_status: parsed.data.order_status,
      p_actor_id: tenant.user.id,
    }
  );

  if (rpcError) {
    return orderStatusRpcErrorResponse(rpcError);
  }

  const result = (rpcData ?? null) as {
    changed?: boolean;
    order?: unknown;
    error?: string;
  } | null;

  if (!result) {
    return NextResponse.json(
      { error: "Failed to update order status." },
      { status: 500 }
    );
  }
  if (result.error) {
    return orderStatusRpcErrorResponse({ message: result.error });
  }

  return NextResponse.json({ order: result.order });
}
