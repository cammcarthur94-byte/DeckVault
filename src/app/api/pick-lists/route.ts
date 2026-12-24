import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { createPickList, loadPickLists } from "@/lib/orders/picking";
import {
  checkBusinessFeature,
  featureGatePayload,
} from "@/lib/billing/features";

const createPickListSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  listType: z.enum(["individual", "batch"]).default("batch"),
  orderIds: z.array(z.string().uuid()).min(1, "Select at least one order").max(100),
  idempotencyKey: z.string().trim().min(1).max(120).nullable().optional(),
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

  const { pickLists, error } = await loadPickLists(
    supabase,
    tenant.activeBusiness.id,
    { limit: 50 }
  );
  if (error) {
    return NextResponse.json({ error }, { status: 500 });
  }

  return NextResponse.json({ pickLists });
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

  const gate = await checkBusinessFeature(
    supabase,
    tenant.activeBusiness.id,
    "pick_lists"
  );
  if (!gate.allowed) {
    return NextResponse.json(featureGatePayload(gate), { status: 403 });
  }

  const result = await createPickList(supabase, {
    businessId: tenant.activeBusiness.id,
    userId: tenant.user.id,
    orderIds: parsed.data.orderIds,
    name: parsed.data.name,
    listType: parsed.data.listType,
    idempotencyKey: parsed.data.idempotencyKey ?? null,
  });

  if (!result.ok) {
    return NextResponse.json(
      {
        error: result.error,
        details: result.details ?? [],
        warnings: result.warnings ?? [],
      },
      { status: result.status }
    );
  }

  return NextResponse.json(
    {
      pickList: result.pickList,
      itemCount: result.itemCount,
      warnings: result.warnings,
      idempotent: result.idempotent,
      reusedExisting: result.reusedExisting,
      duplicate: result.idempotent || result.reusedExisting,
    },
    { status: result.idempotent || result.reusedExisting ? 200 : 201 }
  );
}
