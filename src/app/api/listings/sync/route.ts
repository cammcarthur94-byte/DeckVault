import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { processInventorySyncQueue, retryFailedInventorySync } from "@/lib/inventory/sync-worker";
import {
  queueInventorySyncForItem,
  reconcileBusinessInventory,
} from "@/lib/inventory/stock";

const syncRequestSchema = z.object({
  action: z.enum(["all", "process", "retry_failed", "reconcile", "sync_items"]).optional(),
  inventoryItemIds: z.array(z.string().uuid()).max(100).optional(),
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

  if (action === "sync_items" && parsed.data.inventoryItemIds?.length) {
    let queuedCount = 0;
    for (const inventoryItemId of Array.from(new Set(parsed.data.inventoryItemIds))) {
      const res = await queueInventorySyncForItem(supabase, {
        businessId,
        inventoryItemId,
        mode: "manual",
        reason: "manual_listing_sync",
      });
      queuedCount += res.queued.length;
    }
    requeued = queuedCount;
  }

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

  // Inventory sync updates price/quantity on existing listings. It does not
  // retry failed publishing or validate marketplace policy configuration, so
  // report unresolved listing errors separately from sync results.
  const { data: errorRows } = await supabase
    .from("marketplace_listings")
    .select("inventory_item_id")
    .eq("business_id", businessId)
    .neq("status", "ended")
    .not("last_error", "is", null);
  const unresolvedItemIds = new Set(
    (errorRows ?? [])
      .map((row) => row.inventory_item_id)
      .filter((id): id is string => typeof id === "string" && id.length > 0)
  );

  return NextResponse.json({
    ok: true,
    action,
    requeued,
    reconciliation,
    queue,
    operations: {
      inventorySync: {
        requeued,
        completed: queue.completed,
        failed: queue.failed,
      },
      listingErrors: {
        unresolvedListingCount: errorRows?.length ?? 0,
        unresolvedInventoryItemCount: unresolvedItemIds.size,
      },
    },
  });
}
