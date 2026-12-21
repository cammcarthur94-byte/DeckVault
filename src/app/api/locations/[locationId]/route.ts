import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { buildLocationPath, canArchiveLocation } from "@/lib/inventory/helpers";

const patchLocationSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  is_archived: z.boolean().optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ locationId: string }> }
) {
  const { locationId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const [{ data: location }, { data: items, error }] = await Promise.all([
    supabase
      .from("inventory_locations")
      .select("*")
      .eq("id", locationId)
      .eq("business_id", tenant.activeBusiness.id)
      .maybeSingle(),
    supabase
      .from("inventory_items")
      .select("*, card_catalog:card_catalog(image_url)")
      .eq("business_id", tenant.activeBusiness.id)
      .eq("location_id", locationId)
      .order("card_name", { ascending: true })
      .limit(200),
  ]);

  if (!location) {
    return NextResponse.json({ error: "Location not found." }, { status: 404 });
  }
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ location, items: items ?? [] });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ locationId: string }> }
) {
  const { locationId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = patchLocationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid update payload" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { data: existing } = await supabase
    .from("inventory_locations")
    .select("*")
    .eq("id", locationId)
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Location not found." }, { status: 404 });
  }

  const updates: Record<string, unknown> = {};

  // Archive guard: block closing occupied locations or parents with active children
  if (parsed.data.is_archived === true && !existing.is_archived) {
    const [{ data: stock }, { count: activeChildCount }] = await Promise.all([
      supabase
        .from("inventory_items")
        .select("quantity")
        .eq("business_id", tenant.activeBusiness.id)
        .eq("location_id", locationId),
      supabase
        .from("inventory_locations")
        .select("id", { count: "exact", head: true })
        .eq("business_id", tenant.activeBusiness.id)
        .eq("parent_id", locationId)
        .eq("is_archived", false),
    ]);

    const occupiedQuantity = (stock ?? []).reduce(
      (sum, row) => sum + Number(row.quantity ?? 0),
      0
    );

    const check = canArchiveLocation({
      occupiedQuantity,
      activeChildCount: activeChildCount ?? 0,
    });

    if (!check.allowed) {
      return NextResponse.json({ error: check.reason }, { status: 409 });
    }
    updates.is_archived = true;
  }

  // Reopen guard: cannot reopen if parent is still archived
  if (parsed.data.is_archived === false && existing.is_archived) {
    if (existing.parent_id) {
      const { data: parent } = await supabase
        .from("inventory_locations")
        .select("is_archived, name")
        .eq("id", existing.parent_id)
        .maybeSingle();
      if (parent?.is_archived) {
        return NextResponse.json(
          {
            error: `Reopen parent location "${parent.name}" before reopening this location.`,
          },
          { status: 409 }
        );
      }
    }
    updates.is_archived = false;
  }

  if (parsed.data.name && parsed.data.name !== existing.name) {
    let parentPath: string | null = null;
    if (existing.parent_id) {
      const { data: parent } = await supabase
        .from("inventory_locations")
        .select("path")
        .eq("id", existing.parent_id)
        .maybeSingle();
      parentPath = parent?.path ?? null;
    }
    updates.name = parsed.data.name;
    updates.path = buildLocationPath(parentPath, parsed.data.name);
  }

  const { data: updated, error } = await supabase
    .from("inventory_locations")
    .update(updates)
    .eq("id", locationId)
    .eq("business_id", tenant.activeBusiness.id)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ location: updated });
}
