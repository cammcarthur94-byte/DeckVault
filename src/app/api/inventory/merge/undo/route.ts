import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { queueInventorySyncForItem } from "@/lib/inventory/stock";
import { processInventorySyncQueue } from "@/lib/inventory/sync-worker";

const undoSchema = z.object({
  mergeId: z.string().uuid(),
});

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = undoSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Valid mergeId is required." }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const businessId = tenant.activeBusiness.id;
  const { data, error } = await supabase.rpc("undo_inventory_merge", {
    p_business_id: businessId,
    p_user_id: tenant.user.id,
    p_merge_id: parsed.data.mergeId,
  });

  if (error) {
    const missingFn =
      error.message?.includes("undo_inventory_merge") &&
      (error.code === "PGRST202" || error.message.includes("does not exist"));
    return NextResponse.json(
      {
        error: missingFn
          ? "Database migration 0008_inventory_undo_merge_and_cost_lots.sql must be applied before combines can be undone."
          : error.message,
      },
      { status: missingFn ? 503 : 500 }
    );
  }

  const result = (
    data && typeof data === "object"
      ? data
      : typeof data === "string"
        ? JSON.parse(data)
        : {}
  ) as Record<string, unknown>;

  const status = String(result.status || "failed");
  if (status !== "ok") {
    const httpStatus =
      status === "forbidden"
        ? 403
        : status === "not_found"
          ? 404
          : status === "unsafe" || status === "already_undone"
            ? 409
            : 500;
    return NextResponse.json(
      {
        status,
        error: String(result.error || "Could not undo this combine."),
        reasons: Array.isArray(result.reasons) ? result.reasons : [],
        subsequentMovements: Array.isArray(result.subsequentMovements)
          ? result.subsequentMovements
          : [],
      },
      { status: httpStatus }
    );
  }

  // Re-sync marketplace stock for restored items
  const restoredIds = Array.isArray(result.restoredItemIds)
    ? result.restoredItemIds.map((id) => String(id))
    : [];
  const syncSupabase = createSupabaseAdminClient() ?? supabase;
  for (const itemId of restoredIds) {
    await queueInventorySyncForItem(syncSupabase, {
      businessId,
      inventoryItemId: itemId,
      mode: "manual",
      reason: "inventory_merge_undo",
    }).catch(() => undefined);
  }
  if (restoredIds.length > 0) {
    await processInventorySyncQueue(syncSupabase, {
      businessId,
      limit: 25,
    }).catch(() => undefined);
  }

  revalidatePath("/inventory");
  revalidatePath("/inventory/duplicates");
  revalidatePath("/inventory/cleanup");
  revalidatePath("/dashboard");

  return NextResponse.json({
    status: "ok",
    mergeId: result.mergeId,
    restoredCount: Number(result.restoredCount ?? restoredIds.length),
    restoredItemIds: restoredIds,
  });
}
