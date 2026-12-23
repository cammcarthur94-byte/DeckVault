import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";

const bulkEditSchema = z.object({
  itemIds: z.array(z.string().uuid()).min(1).max(200),
  targetLocationId: z.string().uuid().nullable().optional(),
  condition: z
    .enum([
      "near_mint",
      "lightly_played",
      "moderately_played",
      "heavily_played",
      "damaged",
    ])
    .optional(),
  acquisitionCost: z.number().min(0).nullable().optional(),
  listingPrice: z.number().min(0).nullable().optional(),
  estimatedMarketValue: z.number().min(0).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  tagMode: z.enum(["add", "replace"]).optional(),
  needsReview: z.boolean().optional(),
  confirmedIdentityChange: z.boolean().optional(),
  notes: z.string().max(200).optional(),
});

export async function PATCH(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = bulkEditSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid bulk edit payload" },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const hasLocationChange = data.targetLocationId !== undefined;
  const hasConditionChange = data.condition !== undefined;
  const hasCostChange = data.acquisitionCost !== undefined;
  const hasListingPriceChange = data.listingPrice !== undefined;
  const hasMarketValueChange = data.estimatedMarketValue !== undefined;
  const hasTagChange = data.tags !== undefined;
  const hasReviewChange = data.needsReview !== undefined;

  if (
    !hasLocationChange &&
    !hasConditionChange &&
    !hasCostChange &&
    !hasListingPriceChange &&
    !hasMarketValueChange &&
    !hasTagChange &&
    !hasReviewChange
  ) {
    return NextResponse.json(
      { error: "Select at least one field to update." },
      { status: 400 }
    );
  }

  if (hasConditionChange && !data.confirmedIdentityChange) {
    return NextResponse.json(
      {
        error:
          "Changing condition affects card identity and marketplace listings. Confirm the change before applying.",
      },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const businessId = tenant.activeBusiness.id;

  if (hasLocationChange && data.targetLocationId) {
    const { data: targetLoc } = await supabase
      .from("inventory_locations")
      .select("id, is_archived")
      .eq("id", data.targetLocationId)
      .eq("business_id", businessId)
      .maybeSingle();

    if (!targetLoc) {
      return NextResponse.json({ error: "Target location not found." }, { status: 404 });
    }
    if (targetLoc.is_archived) {
      return NextResponse.json(
        { error: "Cannot move inventory into an archived location." },
        { status: 409 }
      );
    }
  }

  const { data: items, error: fetchErr } = await supabase
    .from("inventory_items")
    .select("id, location_id, condition, tags")
    .eq("business_id", businessId)
    .in("id", data.itemIds);

  // Fallback if tags column hasn't been migrated yet
  let loadedItems: Array<{
    id: string;
    location_id: string | null;
    condition: string | null;
    tags?: string[] | null;
  }> = [];

  if (fetchErr) {
    const fallback = await supabase
      .from("inventory_items")
      .select("id, location_id, condition")
      .eq("business_id", businessId)
      .in("id", data.itemIds);
    if (fallback.error || !fallback.data) {
      return NextResponse.json(
        { error: fallback.error?.message || "Failed to load selected items." },
        { status: 500 }
      );
    }
    loadedItems = fallback.data;
  } else {
    loadedItems = items ?? [];
  }

  const baseUpdate: Record<string, unknown> = {};
  if (hasLocationChange) baseUpdate.location_id = data.targetLocationId;
  if (hasConditionChange) baseUpdate.condition = data.condition;
  if (hasCostChange) baseUpdate.acquisition_cost = data.acquisitionCost;
  if (hasListingPriceChange) baseUpdate.listing_price = data.listingPrice;
  if (hasMarketValueChange) {
    baseUpdate.estimated_market_value = data.estimatedMarketValue;
  }
  if (hasReviewChange) baseUpdate.needs_review = data.needsReview;

  if (hasTagChange && data.tagMode === "add") {
    // Per-item tag merge when appending tags
    for (const item of loadedItems) {
      const mergedTags = Array.from(
        new Set([...(item.tags ?? []), ...(data.tags ?? [])])
      );
      const { error: itemErr } = await supabase
        .from("inventory_items")
        .update({ ...baseUpdate, tags: mergedTags })
        .eq("business_id", businessId)
        .eq("id", item.id);
      if (itemErr) {
        return NextResponse.json({ error: itemErr.message }, { status: 500 });
      }
    }
  } else {
    if (hasTagChange) {
      baseUpdate.tags = data.tags ?? [];
    }
    const { error: updateErr } = await supabase
      .from("inventory_items")
      .update(baseUpdate)
      .eq("business_id", businessId)
      .in("id", data.itemIds);

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }
  }

  const movements: Array<Record<string, unknown>> = [];
  if (hasLocationChange) {
    for (const item of loadedItems) {
      if (item.location_id !== data.targetLocationId) {
        movements.push({
          business_id: businessId,
          inventory_item_id: item.id,
          from_location_id: item.location_id,
          to_location_id: data.targetLocationId,
          quantity_delta: 0,
          movement_type: "location_move",
          notes: data.notes || "Bulk location transfer",
          performed_by: tenant.user.id,
        });
      }
    }
  } else if (
    hasConditionChange ||
    hasCostChange ||
    hasListingPriceChange ||
    hasMarketValueChange ||
    hasTagChange ||
    hasReviewChange
  ) {
    const changedFields = [
      hasConditionChange ? `condition → ${data.condition}` : null,
      hasCostChange
        ? `cost basis → ${data.acquisitionCost === null ? "cleared" : data.acquisitionCost}`
        : null,
      hasListingPriceChange
        ? `listing price → ${data.listingPrice === null ? "cleared" : data.listingPrice}`
        : null,
      hasMarketValueChange
        ? `market value → ${data.estimatedMarketValue === null ? "cleared" : data.estimatedMarketValue}`
        : null,
      hasTagChange ? `tags updated` : null,
      hasReviewChange
        ? data.needsReview
          ? "marked for review"
          : "cleared review flag"
        : null,
    ].filter(Boolean);
    for (const item of loadedItems) {
      movements.push({
        business_id: businessId,
        inventory_item_id: item.id,
        quantity_delta: 0,
        movement_type: "manual_adjustment",
        notes: data.notes || `Bulk edit: ${changedFields.join(", ")}`,
        performed_by: tenant.user.id,
      });
    }
  }

  if (movements.length > 0) {
    await supabase.from("inventory_movements").insert(movements);
  }

  revalidatePath("/inventory");
  revalidatePath("/inventory/cleanup");
  revalidatePath("/dashboard");

  return NextResponse.json({
    updatedCount: loadedItems.length,
    movedCount: hasLocationChange ? movements.length : 0,
  });
}
