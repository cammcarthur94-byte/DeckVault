import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import {
  buildCompatibleDuplicateGroups,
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
    const rawCompatibleGroups = buildCompatibleDuplicateGroups(records);
    const recordIds = Array.from(
      new Set([
        ...groups.flatMap((group) => group.records.map((record) => record.id)),
        ...rawCompatibleGroups.flatMap((group) =>
          group.records.map((record) => record.id)
        ),
      ])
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
    const hydratedRecords = records.map((record) => ({
      ...record,
      marketplace_listings: listingsByItem.get(record.id) ?? [],
    }));
    const compatibleGroups = buildCompatibleDuplicateGroups(
      hydratedRecords,
      listings
    );
    const hydratedGroups = groups.map((group) => ({
      ...group,
      records: group.records.map((record) => ({
        ...record,
        marketplace_listings: listingsByItem.get(record.id) ?? [],
      })),
    }));
    const summary = summarizePotentialDuplicates(hydratedGroups);
    const compatibleSummary = {
      compatibleGroups: compatibleGroups.length,
      recordsInvolved: compatibleGroups.reduce(
        (sum, group) => sum + group.recordCount,
        0
      ),
      combinedQuantity: compatibleGroups.reduce(
        (sum, group) => sum + group.combinedQuantity,
        0
      ),
      exactMatchGroups: compatibleGroups.filter(
        (group) => group.matchStatus === "exact_match"
      ).length,
      missingDetailsGroups: compatibleGroups.filter(
        (group) => group.matchStatus === "needs_review"
      ).length,
    };
    return NextResponse.json({
      compatibleGroups,
      compatibleSummary,
      groups: hydratedGroups,
      summary,
      totalGroups: compatibleGroups.length,
      totalRecords: compatibleSummary.recordsInvolved,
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
