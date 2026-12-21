import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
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

  const { notes, ...updateFields } = parsed.data;
  const { data: updated, error } = await supabase
    .from("inventory_items")
    .update(updateFields)
    .eq("id", itemId)
    .eq("business_id", tenant.activeBusiness.id)
    .select("*")
    .single();

  if (error || !updated) {
    return NextResponse.json(
      { error: error?.message || "Update failed." },
      { status: 500 }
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
    .select("reserved_quantity")
    .eq("id", itemId)
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Inventory item not found." }, { status: 404 });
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
