import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { queueInventorySyncForItem } from "@/lib/inventory/stock";
import { processInventorySyncQueue } from "@/lib/inventory/sync-worker";
import { getTenantContext } from "@/lib/tenant/context";
import {
  canManageBusinessSettings,
  canMutateOperationalData,
} from "@/lib/tenant/permissions";

const patchInventorySchema = z.object({
  quantity: z.number().int().min(0).max(100000).optional(),
  location_id: z.string().uuid().nullable().optional(),
  condition: z
    .enum([
      "near_mint",
      "lightly_played",
      "moderately_played",
      "heavily_played",
      "damaged",
    ])
    .optional(),
  acquisition_cost: z.number().min(0).nullable().optional(),
  estimated_market_value: z.number().min(0).nullable().optional(),
  listing_price: z.number().min(0).nullable().optional(),
  listing_status: z
    .enum([
      "unlisted",
      "draft",
      "listed",
      "partially_listed",
      "sold_out",
      "excluded",
    ])
    .optional(),
  notes: z.string().max(240).optional(),
  card_name: z.string().trim().min(1).max(160).optional(),
  set_name: z.string().trim().max(160).optional(),
  card_number: z.string().trim().max(40).optional(),
  rarity: z.string().trim().max(80).optional(),
  finish: z.string().trim().max(60).optional(),
  language: z.string().trim().max(12).optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ itemId: string }> }
) {
  const { itemId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const [{ data: item }, { data: movements }] = await Promise.all([
    supabase
      .from("inventory_items")
      .select("*, location:inventory_locations(id, name, code, path)")
      .eq("id", itemId)
      .eq("business_id", tenant.activeBusiness.id)
      .maybeSingle(),
    supabase
      .from("inventory_movements")
      .select(
        "*, from_location:inventory_locations!inventory_movements_from_location_id_fkey(code, path), to_location:inventory_locations!inventory_movements_to_location_id_fkey(code, path)"
      )
      .eq("inventory_item_id", itemId)
      .eq("business_id", tenant.activeBusiness.id)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  if (!item) {
    return NextResponse.json({ error: "Inventory item not found." }, { status: 404 });
  }

  return NextResponse.json({ item, movements: movements ?? [] });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ itemId: string }> }
) {
  const { itemId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = patchInventorySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid update payload" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { data: existing } = await supabase
    .from("inventory_items")
    .select("*")
    .eq("id", itemId)
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Inventory item not found." }, { status: 404 });
  }

  if (
    (existing as { archived_at?: string | null }).archived_at ||
    (existing as { merged_into_item_id?: string | null }).merged_into_item_id
  ) {
    return NextResponse.json(
      {
        error:
          "This inventory record was combined into another record and is archived. Edit the combined record instead.",
      },
      { status: 409 }
    );
  }

  if (
    parsed.data.quantity !== undefined &&
    parsed.data.quantity < existing.reserved_quantity
  ) {
    return NextResponse.json(
      {
        error: `Cannot reduce quantity below reserved stock (${existing.reserved_quantity}).`,
      },
      { status: 409 }
    );
  }

  // Validate location ownership before writing. The database trigger also
  // enforces this rule for every write path.
  if (parsed.data.location_id) {
    const { data: location } = await supabase
      .from("inventory_locations")
      .select("id")
      .eq("id", parsed.data.location_id)
      .eq("business_id", tenant.activeBusiness.id)
      .eq("is_archived", false)
      .maybeSingle();
    if (!location) {
      return NextResponse.json(
        { error: "Selected inventory location was not found or is archived." },
        { status: 400 }
      );
    }
  }

  const { notes, ...updateFields } = parsed.data;
  let updateQuery = supabase
    .from("inventory_items")
    .update(updateFields)
    .eq("id", itemId)
    .eq("business_id", tenant.activeBusiness.id);

  // Manual quantity edits use an optimistic check against the quantity and
  // reservation that were read. A concurrent sale or reservation change makes
  // this update match zero rows, so the edit never overwrites the sale.
  if (parsed.data.quantity !== undefined) {
    updateQuery = updateQuery
      .eq("quantity", existing.quantity)
      .eq("reserved_quantity", existing.reserved_quantity);
  }

  const { data: updatedRows, error } = await updateQuery.select("*");
  const updated = Array.isArray(updatedRows) ? updatedRows[0] : updatedRows;

  if (error) {
    return NextResponse.json(
      { error: error.message || "Update failed." },
      { status: 500 }
    );
  }

  if (!updated) {
    return NextResponse.json(
      {
        error:
          "Inventory changed while you were editing. Refresh the item and try again.",
      },
      { status: 409 }
    );
  }

  // Record stock adjustment movement
  if (
    parsed.data.quantity !== undefined &&
    parsed.data.quantity !== existing.quantity
  ) {
    await supabase.from("inventory_movements").insert({
      business_id: tenant.activeBusiness.id,
      inventory_item_id: itemId,
      from_location_id: existing.location_id,
      to_location_id: updated.location_id,
      quantity_delta: parsed.data.quantity - existing.quantity,
      movement_type: "manual_adjustment",
      notes: notes || "Manual quantity adjustment",
      performed_by: tenant.user.id,
    });

    const previousAvailable = Math.max(
      0,
      Number(existing.quantity ?? 0) - Number(existing.reserved_quantity ?? 0)
    );
    const nextAvailable = Math.max(
      0,
      Number(updated.quantity ?? 0) - Number(updated.reserved_quantity ?? 0)
    );
    if (nextAvailable !== previousAvailable) {
      const syncSupabase = createSupabaseAdminClient() ?? supabase;
      const mode = nextAvailable > previousAvailable ? "restock" : "sale";
      await queueInventorySyncForItem(syncSupabase, {
        businessId: tenant.activeBusiness.id,
        inventoryItemId: itemId,
        mode,
        reason:
          mode === "restock"
            ? "manual_restock"
            : "manual_quantity_decrease",
      });
      await processInventorySyncQueue(syncSupabase, {
        businessId: tenant.activeBusiness.id,
        limit: 10,
      });
    }
  }

  // Record location move
  if (
    parsed.data.location_id !== undefined &&
    parsed.data.location_id !== existing.location_id
  ) {
    await supabase.from("inventory_movements").insert({
      business_id: tenant.activeBusiness.id,
      inventory_item_id: itemId,
      from_location_id: existing.location_id,
      to_location_id: parsed.data.location_id,
      quantity_delta: 0,
      movement_type: "location_move",
      notes: notes || "Moved inventory location",
      performed_by: tenant.user.id,
    });
  }

  return NextResponse.json({ item: updated });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ itemId: string }> }
) {
  const { itemId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required to delete inventory records." },
      { status: 403 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { data: existing } = await supabase
    .from("inventory_items")
    .select("*")
    .eq("id", itemId)
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Inventory item not found." }, { status: 404 });
  }
  if (
    (existing as { archived_at?: string | null }).archived_at ||
    (existing as { merged_into_item_id?: string | null }).merged_into_item_id
  ) {
    return NextResponse.json(
      {
        error:
          "Archived or combined inventory records cannot be deleted because they preserve merge and inventory history.",
      },
      { status: 409 }
    );
  }
  const { data: mergeHistory, error: mergeHistoryError } = await supabase
    .from("inventory_merges")
    .select("id")
    .eq("business_id", tenant.activeBusiness.id)
    .eq("canonical_inventory_item_id", itemId)
    .limit(1);
  if (!mergeHistoryError && mergeHistory && mergeHistory.length > 0) {
    return NextResponse.json(
      {
        error:
          "This inventory record is the combined record for a past card combine. It cannot be deleted because the merge history must be kept.",
      },
      { status: 409 }
    );
  }
  if (existing.reserved_quantity > 0) {
    return NextResponse.json(
      { error: "Cannot delete an inventory record with reserved stock." },
      { status: 409 }
    );
  }

  const { error } = await supabase
    .from("inventory_items")
    .delete()
    .eq("id", itemId)
    .eq("business_id", tenant.activeBusiness.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ deleted: true });
}
