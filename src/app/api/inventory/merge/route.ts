import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { buildMergePreview } from "@/lib/inventory/merge";
import {
  isMissingMergeFunctionError,
  loadMergeDestination,
  loadMergeInventoryRecords,
  loadMergeMarketplaceListings,
} from "@/lib/inventory/merge-server";
import {
  queueInventorySyncForItem,
  recordInventoryConflict,
} from "@/lib/inventory/stock";
import { processInventorySyncQueue } from "@/lib/inventory/sync-worker";

const mergeSchema = z.object({
  requestKey: z.string().trim().min(8).max(120),
  itemIds: z.array(z.string().uuid()).min(2).max(100),
  canonicalItemId: z.string().uuid(),
  strategy: z.enum(["keep", "single"]),
  destinationLocationId: z.string().uuid().nullable().optional(),
  expected: z
    .record(
      z.string(),
      z.object({
        quantity: z.number().int(),
        reserved_quantity: z.number().int(),
      })
    )
    .optional(),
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
  const parsed = mergeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ||
          "Invalid combine request. Select at least two records and a location option.",
      },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }
  const businessId = tenant.activeBusiness.id;
  const uniqueIds = Array.from(new Set(parsed.data.itemIds));
  if (uniqueIds.length < 2 || !uniqueIds.includes(parsed.data.canonicalItemId)) {
    return NextResponse.json(
      { error: "Choose at least two records and a valid canonical record." },
      { status: 400 }
    );
  }
  if (
    parsed.data.strategy === "single" &&
    !parsed.data.destinationLocationId
  ) {
    return NextResponse.json(
      { error: "Choose a destination location for all combined stock." },
      { status: 400 }
    );
  }

  let preview;
  try {
    const records = await loadMergeInventoryRecords(
      supabase,
      businessId,
      uniqueIds
    );
    if (records.length !== uniqueIds.length) {
      return NextResponse.json(
        {
          error:
            "One or more selected records were not found or were already combined. Refresh and review the inventory.",
        },
        { status: 409 }
      );
    }
    const [marketplaceListings, destination] = await Promise.all([
      loadMergeMarketplaceListings(supabase, businessId, uniqueIds),
      parsed.data.destinationLocationId
        ? loadMergeDestination(
            supabase,
            businessId,
            parsed.data.destinationLocationId
          )
        : Promise.resolve({ location: null, archived: false }),
    ]);
    preview = buildMergePreview({
      records: uniqueIds
        .map((id) => records.find((record) => record.id === id))
        .filter((record): record is NonNullable<typeof record> =>
          Boolean(record)
        ),
      marketplaceListings,
      strategy: parsed.data.strategy,
      destinationLocationId: parsed.data.destinationLocationId ?? null,
      destinationLocation: destination.location,
      destinationLocationArchived: destination.archived,
      canonicalItemId: parsed.data.canonicalItemId,
    });
    if (!preview.canCombine) {
      return NextResponse.json(
        {
          error:
            preview.conflicts.length > 0
              ? "Selected records have different card attributes. Resolve the conflicts before combining."
              : preview.blockers[0] || "This combine operation cannot continue.",
          conflicts: preview.conflicts,
          blockers: preview.blockers,
          preview,
        },
        { status: 409 }
      );
    }

  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not validate the selected records.",
      },
      { status: 500 }
    );
  }

  const { data, error } = await supabase.rpc("combine_inventory_items", {
    p_business_id: businessId,
    p_user_id: tenant.user.id,
    p_request_key: parsed.data.requestKey,
    p_source_ids: uniqueIds,
    p_canonical_id: parsed.data.canonicalItemId,
    p_location_strategy: parsed.data.strategy,
    p_destination_location_id:
      parsed.data.strategy === "single"
        ? parsed.data.destinationLocationId ?? null
        : null,
    p_expected: parsed.data.expected ?? {},
  });

  if (error) {
    if (isMissingMergeFunctionError(error)) {
      return NextResponse.json(
        {
          error:
            "Database migration 0006_inventory_combine_duplicates.sql must be applied before cards can be combined.",
        },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const result = (data && typeof data === "object"
    ? data
    : typeof data === "string"
      ? (JSON.parse(data) as Record<string, unknown>)
      : {}) as Record<string, unknown>;
  const status = String(result.status || "failed");

  if (status !== "ok") {
    const httpStatus =
      status === "forbidden"
        ? 403
        : status === "invalid"
          ? 400
          : status === "conflict" ||
              status === "stale" ||
              status === "already_merged"
            ? 409
            : 500;
    return NextResponse.json(
      {
        error: result.error || "Could not combine inventory records.",
        status,
        conflicts: result.conflicts ?? [],
        mergeId: result.mergeId ?? null,
        canonicalInventoryItemId: result.canonicalInventoryItemId ?? null,
      },
      { status: httpStatus }
    );
  }

  const canonicalId = String(result.canonicalInventoryItemId || "");
  const mergeId = result.mergeId ? String(result.mergeId) : null;
  const duplicateRequest = Boolean(result.duplicate_request);

  // Preserve original acquisition cost lots so profit calculations keep full per-lot history
  if (!duplicateRequest && canonicalId && mergeId && preview?.records?.length) {
    const lotRows = preview.records
      .filter((rec) => Number(rec.quantity ?? 0) > 0)
      .map((rec) => ({
        business_id: businessId,
        inventory_item_id: canonicalId,
        source_inventory_item_id: rec.id,
        source_merge_id: mergeId,
        quantity: Math.max(0, Math.floor(Number(rec.quantity ?? 0))),
        unit_cost:
          rec.acquisition_cost !== null &&
          rec.acquisition_cost !== undefined &&
          rec.acquisition_cost !== ""
            ? Number(rec.acquisition_cost)
            : null,
        currency: (rec.currency || "USD").toUpperCase(),
        source_sku: rec.sku,
      }));
    if (lotRows.length > 0) {
      await supabase
        .from("inventory_cost_lots")
        .insert(lotRows)
        .then(() => undefined, () => undefined);
    }
  }
  let sync:
    | {
        ok: boolean;
        queued: number;
        processed: number;
        completed: number;
        failed: number;
        error?: string;
      }
    | undefined;

  if (!duplicateRequest && canonicalId) {
    const syncSupabase = createSupabaseAdminClient() ?? supabase;
    try {
      const queueResult = await queueInventorySyncForItem(syncSupabase, {
        businessId,
        inventoryItemId: canonicalId,
        mode: "manual",
        reason: "inventory_merge",
      });
      const summary = await processInventorySyncQueue(syncSupabase, {
        businessId,
        limit: 25,
      });
      const syncError =
        queueResult.error ||
        summary.error ||
        summary.errors[0] ||
        (!queueResult.ok ? "Could not queue marketplace sync." : undefined);
      sync = {
        ok: Boolean(queueResult.ok) && !summary.error && summary.failed === 0,
        queued: queueResult.queued.length,
        processed: summary.processed,
        completed: summary.completed,
        failed: summary.failed,
        ...(syncError ? { error: syncError } : {}),
      };
      if (!sync.ok) {
        await recordInventoryConflict(syncSupabase, {
          businessId,
          inventoryItemId: canonicalId,
          conflictType: "sync_failure",
          severity: "warning",
          details: {
            reason: "inventory_merge",
            queued: sync.queued,
            failed: sync.failed,
            error: syncError ?? "Marketplace synchronization needs retry.",
          },
        });
      }
    } catch (syncErr) {
      const message =
        syncErr instanceof Error
          ? syncErr.message
          : "Marketplace synchronization failed after combine.";
      sync = {
        ok: false,
        queued: 0,
        processed: 0,
        completed: 0,
        failed: 0,
        error: message,
      };
      await recordInventoryConflict(syncSupabase, {
        businessId,
        inventoryItemId: canonicalId,
        conflictType: "sync_failure",
        severity: "warning",
        details: { reason: "inventory_merge", error: message },
      });
    }
  }

  revalidatePath("/inventory");
  revalidatePath("/listings");
  revalidatePath("/marketplaces");
  revalidatePath("/dashboard");

  return NextResponse.json({
    ...result,
    duplicateRequest,
    ...(sync ? { sync } : {}),
  });
}
