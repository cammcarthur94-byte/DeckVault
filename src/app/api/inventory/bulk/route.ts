import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getTenantContext } from "@/lib/tenant/context";
import {
  canManageBusinessSettings,
  canMutateOperationalData,
} from "@/lib/tenant/permissions";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import {
  archiveRemoteListing,
  hasRemoteListingReference,
  type RemoteListingResult,
} from "@/lib/marketplaces/listing-management";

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

const bulkDeleteSchema = z.object({
  itemIds: z.array(z.string().uuid()).min(1).max(200),
});

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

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

export async function DELETE(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required to delete inventory." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = bulkDeleteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Select at least one inventory item to delete." },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  const admin = createSupabaseAdminClient() ?? supabase;
  const businessId = tenant.activeBusiness.id;
  const actorId = tenant.user.id;
  const requestedIds = Array.from(new Set(parsed.data.itemIds));

  const { data: itemRows, error: itemsErr } = await supabase
    .from("inventory_items")
    .select("id, sku, location_id, reserved_quantity, archived_at, merged_into_item_id")
    .eq("business_id", businessId)
    .in("id", requestedIds);
  if (itemsErr) {
    return NextResponse.json(
      { error: itemsErr.message || "Failed to load selected items." },
      { status: 500 }
    );
  }

  type ItemRow = {
    id: string;
    sku: string;
    location_id: string | null;
    reserved_quantity: number | null;
    archived_at: string | null;
    merged_into_item_id: string | null;
  };
  const items = (itemRows ?? []) as ItemRow[];
  const itemById = new Map(items.map((item) => [item.id, item]));

  const { data: listingRows, error: listingsErr } = await supabase
    .from("marketplace_listings")
    .select("*, connection:marketplace_connections(*)")
    .eq("business_id", businessId)
    .in("inventory_item_id", items.map((item) => item.id))
    .neq("status", "ended");
  if (listingsErr) {
    return NextResponse.json(
      { error: listingsErr.message || "Failed to load marketplace listings." },
      { status: 500 }
    );
  }

  const listingsByItem = new Map<string, Array<Record<string, unknown>>>();
  for (const listing of listingRows ?? []) {
    const itemId = asString((listing as Record<string, unknown>).inventory_item_id);
    if (!itemId) continue;
    const list = listingsByItem.get(itemId) ?? [];
    list.push(listing as Record<string, unknown>);
    listingsByItem.set(itemId, list);
  }

  const deletedIds: string[] = [];
  const failed: Array<{ itemId: string; sku: string; error: string }> = [];
  let listingsEnded = 0;

  for (const itemId of requestedIds) {
    const item = itemById.get(itemId);
    if (!item) {
      failed.push({ itemId, sku: "", error: "Inventory item not found." });
      continue;
    }
    if (item.archived_at || item.merged_into_item_id) {
      failed.push({ itemId, sku: item.sku, error: "Item is already archived or combined." });
      continue;
    }
    if (Number(item.reserved_quantity ?? 0) > 0) {
      failed.push({
        itemId,
        sku: item.sku,
        error: "Item has reserved stock for open orders. Clear the reservation first.",
      });
      continue;
    }

    const itemListings = listingsByItem.get(itemId) ?? [];
    let itemError: string | null = null;
    let itemListingsEnded = 0;

    for (const listing of itemListings) {
      const listingId = asString(listing.id);
      if (!listingId) continue;
      const status = asString(listing.status) || "draft";
      if (status === "publishing") {
        itemError = "A listing for this item is being published. Wait for it to finish, then try again.";
        break;
      }

      const hasRemote = hasRemoteListingReference(listing);
      if (hasRemote) {
        const connectionRaw = listing.connection;
        const connection = (Array.isArray(connectionRaw)
          ? connectionRaw[0]
          : connectionRaw) as MarketplaceConnectionRecord | null;
        if (!connection) {
          itemError =
            "A marketplace connection is missing. End the listing in the marketplace, then try again.";
          break;
        }
        let result: RemoteListingResult;
        try {
          result = await archiveRemoteListing(supabase, {
            businessId,
            connection,
            listing,
          });
        } catch (error) {
          result = {
            ok: false,
            error:
              error instanceof Error
                ? error.message
                : "Marketplace listing takedown failed with an unexpected error.",
          };
        }
        if (!result.ok) {
          itemError = `${
            connection.provider.toUpperCase()
          } listing could not be taken down: ${
            result.error || "the marketplace did not confirm the takedown."
          }`;
          break;
        }
      } else if (status === "active") {
        itemError =
          "An active listing has no marketplace reference. End it in the marketplace, then try again.";
        break;
      }

      const nowIso = new Date().toISOString();
      const { error: endErr } = await supabase
        .from("marketplace_listings")
        .update({
          status: "ended",
          quantity: 0,
          ended_at: nowIso,
          last_synced_at: nowIso,
          last_error: null,
        })
        .eq("id", listingId)
        .eq("business_id", businessId);
      if (endErr) {
        itemError = `Could not mark the listing as ended: ${endErr.message}`;
        break;
      }
      itemListingsEnded += 1;
    }

    if (itemError) {
      listingsEnded += itemListingsEnded;
      failed.push({ itemId, sku: item.sku, error: itemError });
      continue;
    }

    const nowIso = new Date().toISOString();
    const { data: archivedRow, error: archiveErr } = await admin
      .from("inventory_items")
      .update({
        archived_at: nowIso,
        archived_by: actorId,
        updated_at: nowIso,
      })
      .eq("id", itemId)
      .eq("business_id", businessId)
      .is("archived_at", null)
      .select("id")
      .maybeSingle();

    if (archiveErr || !archivedRow) {
      listingsEnded += itemListingsEnded;
      failed.push({
        itemId,
        sku: item.sku,
        error:
          archiveErr?.message ||
          "Listings were taken down, but the inventory item could not be deleted. Refresh and try again.",
      });
      continue;
    }

    await supabase.from("inventory_movements").insert({
      business_id: businessId,
      inventory_item_id: itemId,
      from_location_id: item.location_id,
      to_location_id: item.location_id,
      quantity_delta: 0,
      movement_type: "manual_adjustment",
      notes:
        itemListingsEnded > 0
          ? `Inventory item deleted from inventory (${itemListingsEnded} marketplace listing(s) ended)`
          : "Inventory item deleted from inventory",
      performed_by: actorId,
    });

    deletedIds.push(itemId);
    listingsEnded += itemListingsEnded;
  }

  revalidatePath("/inventory");
  revalidatePath("/inventory/cleanup");
  revalidatePath("/listings");
  revalidatePath("/dashboard");

  return NextResponse.json({
    deletedCount: deletedIds.length,
    deletedIds,
    listingsEnded,
    failed,
  });
}
