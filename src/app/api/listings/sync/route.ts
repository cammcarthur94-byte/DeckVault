import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { processInventorySyncQueue, retryFailedInventorySync } from "@/lib/inventory/sync-worker";
import { reconcileBusinessInventory } from "@/lib/inventory/stock";

const syncRequestSchema = z.object({
  action: z.enum(["all", "process", "retry_failed", "reconcile"]).optional(),
});

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const parsed = syncRequestSchema.safeParse(body ?? {});
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid sync action." },
      { status: 400 }
    );
  }
  const action = parsed.data.action ?? "all";

  const serverSupabase = await createSupabaseServerClient();
  const supabase = createSupabaseAdminClient() ?? serverSupabase;
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  const businessId = tenant.activeBusiness.id;

  let requeued = 0;
  let reconciliation: Awaited<ReturnType<typeof reconcileBusinessInventory>> | null = null;

  if (action === "retry_failed" || action === "all") {
    const retry = await retryFailedInventorySync(supabase, { businessId });
    requeued = retry.requeued;
  }

  if (action === "reconcile" || action === "all") {
    reconciliation = await reconcileBusinessInventory(supabase, { businessId });
  }

  const queue = await processInventorySyncQueue(supabase, {
    businessId,
    limit: 50,
  });

  return NextResponse.json({
    ok: true,
    action,
    requeued,
    reconciliation,
    queue,
  });
}
