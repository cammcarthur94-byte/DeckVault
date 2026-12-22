import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import {
  buildPotentialDuplicateGroups,
  summarizePotentialDuplicates,
} from "@/lib/inventory/merge";
import {
  loadMergeInventoryRecords,
  loadMergeMarketplaceListings,
} from "@/lib/inventory/merge-server";

export async function GET() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  try {
    const businessId = tenant.activeBusiness.id;
    const records = await loadMergeInventoryRecords(supabase, businessId);
    const groups = buildPotentialDuplicateGroups(records);
    const recordIds = groups.flatMap((group) =>
      group.records.map((record) => record.id)
    );
    const listings =
      recordIds.length > 0
        ? await loadMergeMarketplaceListings(supabase, businessId, recordIds)
        : [];
    const listingsByItem = new Map<string, typeof listings>();
    for (const listing of listings) {
      const list = listingsByItem.get(listing.inventory_item_id) ?? [];
      list.push(listing);
      listingsByItem.set(listing.inventory_item_id, list);
    }
    const hydratedGroups = groups.map((group) => ({
      ...group,
      records: group.records.map((record) => ({
        ...record,
        marketplace_listings: listingsByItem.get(record.id) ?? [],
      })),
    }));
    const summary = summarizePotentialDuplicates(hydratedGroups);
    return NextResponse.json({
      groups: hydratedGroups,
      summary,
      totalGroups: hydratedGroups.length,
      totalRecords: summary.recordsInvolved,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not search for duplicate inventory records.",
      },
      { status: 500 }
    );
  }
}
