import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";

const transferSchema = z.object({
  action: z.literal("transfer"),
  fromLocationId: z.string().uuid().nullable(),
  toLocationId: z.string().uuid().nullable(),
  quantity: z.number().int().min(1),
  notes: z.string().max(240).optional(),
});

const splitSchema = z.object({
  action: z.literal("split"),
  allocations: z
    .array(
      z.object({
        locationId: z.string().uuid().nullable(),
        quantity: z.number().int().min(0),
      })
    )
    .min(1)
    .max(50),
  notes: z.string().max(240).optional(),
});

const consolidateSchema = z.object({
  action: z.literal("consolidate"),
  toLocationId: z.string().uuid().nullable(),
  notes: z.string().max(240).optional(),
});

const locationActionSchema = z.discriminatedUnion("action", [
  transferSchema,
  splitSchema,
  consolidateSchema,
]);

export async function POST(
  request: Request,
  context: { params: Promise<{ itemId: string }> }
) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { itemId } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = locationActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid location action payload." },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const businessId = tenant.activeBusiness.id;
  const { data: item, error: itemErr } = await supabase
    .from("inventory_items")
    .select("id, sku, quantity, location_id, archived_at")
    .eq("id", itemId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (itemErr || !item || item.archived_at) {
    return NextResponse.json({ error: "Inventory item not found." }, { status: 404 });
  }

  const totalQty = Math.max(0, Math.floor(Number(item.quantity ?? 0)));

  // Load current allocations (falling back to single location_id if none exist yet)
  const { data: existingAllocs } = await supabase
    .from("inventory_item_locations")
    .select("id, location_id, quantity")
    .eq("business_id", businessId)
    .eq("inventory_item_id", itemId);

  const allocMap = new Map<string, number>();
  if (existingAllocs && existingAllocs.length > 0) {
    for (const row of existingAllocs) {
      const key = row.location_id ?? "__unassigned__";
      allocMap.set(key, (allocMap.get(key) ?? 0) + Math.max(0, Number(row.quantity ?? 0)));
    }
  } else if (totalQty > 0) {
    allocMap.set(item.location_id ?? "__unassigned__", totalQty);
  }

  const payload = parsed.data;
  const targetLocationIds = new Set<string>();
  let nextAllocMap = new Map<string, number>();
  let movementNote = "";
  let fromLocForLog: string | null = item.location_id;
  let toLocForLog: string | null = item.location_id;

  if (payload.action === "transfer") {
    if (payload.fromLocationId === payload.toLocationId) {
      return NextResponse.json(
        { error: "Source and destination locations must be different." },
        { status: 400 }
      );
    }
    const fromKey = payload.fromLocationId ?? "__unassigned__";
    const toKey = payload.toLocationId ?? "__unassigned__";
    const availableAtSource = allocMap.get(fromKey) ?? 0;
    if (payload.quantity > availableAtSource) {
      return NextResponse.json(
        {
          error: `Only ${availableAtSource} unit(s) available at the source location.`,
        },
        { status: 409 }
      );
    }
    if (payload.toLocationId) targetLocationIds.add(payload.toLocationId);
    nextAllocMap = new Map(allocMap);
    const remaining = availableAtSource - payload.quantity;
    if (remaining <= 0) nextAllocMap.delete(fromKey);
    else nextAllocMap.set(fromKey, remaining);
    nextAllocMap.set(toKey, (nextAllocMap.get(toKey) ?? 0) + payload.quantity);
    fromLocForLog = payload.fromLocationId;
    toLocForLog = payload.toLocationId;
    movementNote =
      payload.notes?.trim() ||
      `Transferred ${payload.quantity} unit(s) between storage locations`;
  } else if (payload.action === "split") {
    const sum = payload.allocations.reduce((acc, a) => acc + a.quantity, 0);
    if (sum !== totalQty) {
      return NextResponse.json(
        {
          error: `Location quantities (${sum}) must equal total on-hand stock (${totalQty}).`,
        },
        { status: 400 }
      );
    }
    for (const alloc of payload.allocations) {
      if (alloc.quantity <= 0) continue;
      if (alloc.locationId) targetLocationIds.add(alloc.locationId);
      const key = alloc.locationId ?? "__unassigned__";
      nextAllocMap.set(key, (nextAllocMap.get(key) ?? 0) + alloc.quantity);
    }
    movementNote =
      payload.notes?.trim() ||
      `Split ${totalQty} unit(s) across ${nextAllocMap.size} storage location(s)`;
  } else {
    if (payload.toLocationId) targetLocationIds.add(payload.toLocationId);
    if (totalQty > 0) {
      nextAllocMap.set(payload.toLocationId ?? "__unassigned__", totalQty);
    }
    toLocForLog = payload.toLocationId;
    movementNote =
      payload.notes?.trim() ||
      `Consolidated all ${totalQty} unit(s) into one storage location`;
  }

  // Validate any referenced destination locations exist and are active
  if (targetLocationIds.size > 0) {
    const { data: locs } = await supabase
      .from("inventory_locations")
      .select("id, is_archived")
      .eq("business_id", businessId)
      .in("id", Array.from(targetLocationIds));
    const validIds = new Set(
      (locs ?? []).filter((l) => !l.is_archived).map((l) => l.id)
    );
    for (const id of targetLocationIds) {
      if (!validIds.has(id)) {
        return NextResponse.json(
          { error: "One or more selected locations were not found or are archived." },
          { status: 404 }
        );
      }
    }
  }

  // Determine primary location_id (first non-unassigned location with largest qty)
  const sortedEntries = Array.from(nextAllocMap.entries())
    .filter(([, qty]) => qty > 0)
    .sort((a, b) => {
      if (a[0] === "__unassigned__") return 1;
      if (b[0] === "__unassigned__") return -1;
      return b[1] - a[1];
    });
  const primaryLocationId =
    sortedEntries.length > 0 && sortedEntries[0][0] !== "__unassigned__"
      ? sortedEntries[0][0]
      : null;

  // Replace allocations cleanly
  await supabase
    .from("inventory_item_locations")
    .delete()
    .eq("business_id", businessId)
    .eq("inventory_item_id", itemId);

  if (sortedEntries.length > 0) {
    const insertRows = sortedEntries.map(([key, qty]) => ({
      business_id: businessId,
      inventory_item_id: itemId,
      location_id: key === "__unassigned__" ? null : key,
      quantity: qty,
    }));
    const { error: insertErr } = await supabase
      .from("inventory_item_locations")
      .insert(insertRows);
    if (insertErr) {
      return NextResponse.json({ error: insertErr.message }, { status: 500 });
    }
  }

  // Update primary location_id without triggering allocation wipe (update only if changed)
  if (item.location_id !== primaryLocationId) {
    await supabase
      .from("inventory_items")
      .update({ location_id: primaryLocationId })
      .eq("id", itemId)
      .eq("business_id", businessId);

    // Re-ensure exact split rows remain intact if trigger ran
    if (sortedEntries.length > 1) {
      await supabase
        .from("inventory_item_locations")
        .delete()
        .eq("business_id", businessId)
        .eq("inventory_item_id", itemId);
      await supabase.from("inventory_item_locations").insert(
        sortedEntries.map(([key, qty]) => ({
          business_id: businessId,
          inventory_item_id: itemId,
          location_id: key === "__unassigned__" ? null : key,
          quantity: qty,
        }))
      );
    }
  }

  await supabase.from("inventory_movements").insert({
    business_id: businessId,
    inventory_item_id: itemId,
    from_location_id: fromLocForLog,
    to_location_id: toLocForLog ?? primaryLocationId,
    quantity_delta: 0,
    movement_type: "location_move",
    notes: movementNote,
    performed_by: tenant.user.id,
  });

  revalidatePath("/inventory");
  revalidatePath("/inventory/cleanup");
  revalidatePath("/locations");

  return NextResponse.json({
    ok: true,
    primaryLocationId,
    allocations: sortedEntries.map(([key, qty]) => ({
      location_id: key === "__unassigned__" ? null : key,
      quantity: qty,
    })),
  });
}
