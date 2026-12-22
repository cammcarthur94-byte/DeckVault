import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  buildLocationPath,
  generateAutoLocationSpecs,
  normalizeLocationCode,
} from "@/lib/inventory/helpers";

const locationTypes = [
  "warehouse",
  "shelf",
  "box",
  "row",
  "position",
  "binder",
  "custom",
] as const;

const createSingleSchema = z.object({
  mode: z.literal("single").default("single"),
  name: z.string().trim().min(1, "Location name is required").max(80),
  code: z.string().trim().min(1).max(40).optional(),
  locationType: z.enum(locationTypes).default("box"),
  parentId: z.string().uuid().nullable().optional(),
});

const createBatchSchema = z.object({
  mode: z.literal("auto_generate"),
  prefix: z.string().trim().min(1).max(32),
  startNumber: z.number().int().min(0).max(99999).default(1),
  count: z.number().int().min(1).max(100),
  padWidth: z.number().int().min(1).max(5).default(2),
  locationType: z.enum(locationTypes).default("box"),
  parentId: z.string().uuid().nullable().optional(),
});

const createLocationSchema = z.discriminatedUnion("mode", [
  createSingleSchema,
  createBatchSchema,
]);

export async function GET(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { searchParams } = new URL(request.url);
  const includeArchived = searchParams.get("includeArchived") === "true";
  const q = (searchParams.get("q") || "").trim().toLowerCase();

  let query = supabase
    .from("inventory_locations")
    .select("*")
    .eq("business_id", tenant.activeBusiness.id)
    .order("path", { ascending: true });

  if (!includeArchived) {
    query = query.eq("is_archived", false);
  }

  const db = supabase;
  const business = tenant.activeBusiness;
  const { data: locations, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  let stockRows: Array<Record<string, unknown>> = [];
  const stockResult = await db
    .from("inventory_items")
    .select("location_id, quantity, archived_at, merged_into_item_id")
    .eq("business_id", business.id)
    .not("location_id", "is", null);
  if (stockResult.data) {
    stockRows = stockResult.data as Array<Record<string, unknown>>;
  } else if (stockResult.error) {
    // Tolerate databases where migration 0006 has not been applied yet.
    const fallback = await db
      .from("inventory_items")
      .select("location_id, quantity")
      .eq("business_id", business.id)
      .not("location_id", "is", null);
    stockRows = (fallback.data ?? []) as Array<Record<string, unknown>>;
  }

  const statsMap = new Map<string, { itemCount: number; totalQty: number }>();
  for (const row of stockRows ?? []) {
    if (!row.location_id) continue;
    if (
      (row as { archived_at?: string | null }).archived_at ||
      (row as { merged_into_item_id?: string | null }).merged_into_item_id
    ) {
      continue;
    }
    const locationId = String(row.location_id);
    const prev = statsMap.get(locationId) ?? { itemCount: 0, totalQty: 0 };
    prev.itemCount += 1;
    prev.totalQty += Number(row.quantity ?? 0);
    statsMap.set(locationId, prev);
  }

  let enriched = (locations ?? []).map((loc) => {
    const stats = statsMap.get(loc.id) ?? { itemCount: 0, totalQty: 0 };
    return {
      ...loc,
      item_count: stats.itemCount,
      total_quantity: stats.totalQty,
    };
  });

  if (q) {
    enriched = enriched.filter(
      (loc) =>
        loc.name.toLowerCase().includes(q) ||
        loc.code.toLowerCase().includes(q) ||
        loc.path.toLowerCase().includes(q)
    );
  }

  return NextResponse.json({ locations: enriched });
}

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const normalizedBody =
    body && typeof body === "object" && !("mode" in body)
      ? { mode: "single", ...body }
      : body;

  const parsed = createLocationSchema.safeParse(normalizedBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  let parentPath: string | null = null;
  let parentCode: string | null = null;
  const parentId = parsed.data.parentId ?? null;

  if (parentId) {
    const { data: parent } = await supabase
      .from("inventory_locations")
      .select("id, path, code, is_archived")
      .eq("id", parentId)
      .eq("business_id", tenant.activeBusiness.id)
      .maybeSingle();

    if (!parent) {
      return NextResponse.json(
        { error: "Parent location not found." },
        { status: 404 }
      );
    }
    if (parent.is_archived) {
      return NextResponse.json(
        { error: "Cannot create child locations inside an archived location." },
        { status: 409 }
      );
    }
    parentPath = parent.path;
    parentCode = parent.code;
  }

  if (parsed.data.mode === "single") {
    const code = normalizeLocationCode(
      parentCode,
      parsed.data.code || parsed.data.name
    );
    const path = buildLocationPath(parentPath, parsed.data.name);

    const { data, error } = await supabase
      .from("inventory_locations")
      .insert({
        business_id: tenant.activeBusiness.id,
        parent_id: parentId,
        name: parsed.data.name,
        code,
        location_type: parsed.data.locationType,
        path,
        is_auto_generated: false,
      })
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ location: data }, { status: 201 });
  }

  // Batch auto-generation
  const specs = generateAutoLocationSpecs({
    prefix: parsed.data.prefix,
    startNumber: parsed.data.startNumber,
    count: parsed.data.count,
    padWidth: parsed.data.padWidth,
    locationType: parsed.data.locationType,
    parentCode,
    parentPath,
  });

  const rows = specs.map((spec) => ({
    business_id: tenant.activeBusiness!.id,
    parent_id: parentId,
    name: spec.name,
    code: spec.code,
    location_type: spec.location_type,
    path: spec.path,
    is_auto_generated: true,
  }));

  const { data, error } = await supabase
    .from("inventory_locations")
    .insert(rows)
    .select("*");

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json(
    { locations: data ?? [], createdCount: (data ?? []).length },
    { status: 201 }
  );
}
