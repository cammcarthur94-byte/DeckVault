import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { transitionPickList } from "@/lib/orders/picking";
import {
  checkBusinessFeature,
  featureGatePayload,
} from "@/lib/billing/features";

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
  z.object({ action: z.literal("register_print") }),
]);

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

  const gate = await checkBusinessFeature(supabase, businessId, "pick_lists");
  if (!gate.allowed) {
    return NextResponse.json(featureGatePayload(gate), { status: 403 });
  }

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

  // Legacy payloads ({ pickListItemId, isPicked }) are rejected. Picking
  // changes must use an explicit, audited action from actionSchema.
  return NextResponse.json({ error: "Invalid pick update." }, { status: 400 });
}
