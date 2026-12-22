import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import {
  buildMergePreview,
  partitionSelectionForCombine,
} from "@/lib/inventory/merge";
import {
  loadMergeDestination,
  loadMergeInventoryRecords,
  loadMergeMarketplaceListings,
} from "@/lib/inventory/merge-server";

const previewSchema = z.object({
  itemIds: z.array(z.string().uuid()).min(2).max(100),
  strategy: z.enum(["keep", "single"]).default("keep"),
  destinationLocationId: z.string().uuid().nullable().optional(),
  canonicalItemId: z.string().uuid().nullable().optional(),
});

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = previewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Select at least two valid inventory records." },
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
            "One or more selected records were not found or were already combined.",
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

    // Keep the caller's selection order so the default canonical record is stable.
    const orderedRecords = uniqueIds
      .map((id) => records.find((record) => record.id === id))
      .filter((record): record is NonNullable<typeof record> =>
        Boolean(record)
      );

    const preview = buildMergePreview({
      records: orderedRecords,
      marketplaceListings,
      strategy: parsed.data.strategy,
      destinationLocationId: parsed.data.destinationLocationId ?? null,
      destinationLocation: destination.location,
      destinationLocationArchived: destination.archived,
      canonicalItemId: parsed.data.canonicalItemId ?? null,
    });

    const partition = partitionSelectionForCombine(
      orderedRecords,
      marketplaceListings
    );

    return NextResponse.json({ preview, partition });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not load merge preview.",
      },
      { status: 500 }
    );
  }
}
