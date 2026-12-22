import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  BUILTIN_STUDIO_TEMPLATES,
  type SavedListingTemplate,
} from "@/lib/listings/templates";

const patchStudioItemSchema = z.object({
  inventoryItemId: z.string().uuid(),
  card_name: z.string().trim().min(1).max(200).optional(),
  set_name: z.string().trim().max(160).nullable().optional(),
  card_number: z.string().trim().max(40).nullable().optional(),
  rarity: z.string().trim().max(80).nullable().optional(),
  finish: z.string().trim().max(80).nullable().optional(),
  language: z.string().trim().min(2).max(16).optional(),
  condition: z
    .enum([
      "near_mint",
      "lightly_played",
      "moderately_played",
      "heavily_played",
      "damaged",
    ])
    .optional(),
  listing_price: z.number().min(0).max(1000000).nullable().optional(),
  quantity: z.number().int().min(0).max(100000).optional(),
  sku: z.string().trim().min(1).max(80).optional(),
});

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
  const idsParam = (searchParams.get("ids") || "").trim();
  const sessionId = (searchParams.get("sessionId") || "").trim();

  let filterIds: string[] | null = null;
  if (idsParam) {
    filterIds = idsParam
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^[0-9a-f-]{36}$/i.test(s));
  } else if (sessionId && /^[0-9a-f-]{36}$/i.test(sessionId)) {
    // Resolve inventory items imported from this scan session
    const { data: scanItems } = await supabase
      .from("scan_items")
      .select("id")
      .eq("business_id", tenant.activeBusiness.id)
      .eq("session_id", sessionId);

    const scanIds = (scanItems ?? []).map((s) => s.id);
    if (scanIds.length > 0) {
      const { data: movements } = await supabase
        .from("inventory_movements")
        .select("inventory_item_id")
        .eq("business_id", tenant.activeBusiness.id)
        .eq("reference_type", "scan_item")
        .in("reference_id", scanIds);
      filterIds = Array.from(
        new Set(
          (movements ?? [])
            .map((m) => m.inventory_item_id)
            .filter((id): id is string => Boolean(id))
        )
      );
    } else {
      filterIds = [];
    }
  }

  let invQuery = supabase
    .from("inventory_items")
    .select(
      `*, card_catalog:card_catalog(image_url)`
    )
    .eq("business_id", tenant.activeBusiness.id)
    .order("created_at", { ascending: false })
    .limit(250);

  if (filterIds !== null) {
    if (filterIds.length === 0) {
      invQuery = invQuery.in("id", ["00000000-0000-0000-0000-000000000000"]);
    } else {
      invQuery = invQuery.in("id", filterIds);
    }
  } else {
    invQuery = invQuery.gt("quantity", 0);
  }

  const [
    { data: invItems, error: invErr },
    { data: connections },
    { data: existingListings },
    { data: userRes },
  ] = await Promise.all([
    invQuery,
    supabase
      .from("marketplace_connections")
      .select(
        "id, provider, region, status, account_identifier, shop_domain, policies, settings"
      )
      .eq("business_id", tenant.activeBusiness.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("marketplace_listings")
      .select(
        "id, connection_id, inventory_item_id, status, external_listing_id, listing_price, quantity"
      )
      .eq("business_id", tenant.activeBusiness.id)
      .in("status", ["draft", "publishing", "active", "error"]),
    supabase.auth.getUser(),
  ]);

  if (invErr) {
    return NextResponse.json({ error: invErr.message }, { status: 500 });
  }

  // Resolve the original scanned image for inventory items created from a scan
  // session. Signing happens in one storage call for all rows on this page.
  const scannedUrlByInventoryId = new Map<string, string>();
  const inventoryIds = (invItems ?? []).map((row) => row.id);
  if (inventoryIds.length > 0) {
    const { data: movements } = await supabase
      .from("inventory_movements")
      .select("inventory_item_id, reference_id")
      .eq("business_id", tenant.activeBusiness.id)
      .eq("reference_type", "scan_item")
      .in("inventory_item_id", inventoryIds);

    const scanIds = Array.from(
      new Set(
        (movements ?? [])
          .map((m) => m.reference_id)
          .filter((id): id is string => Boolean(id))
      )
    );

    if (scanIds.length > 0) {
      const { data: scanRows } = await supabase
        .from("scan_items")
        .select("id, front_image_path")
        .eq("business_id", tenant.activeBusiness.id)
        .in("id", scanIds);

      const pathByScanId = new Map<string, string>();
      for (const row of scanRows ?? []) {
        if (row.front_image_path) pathByScanId.set(row.id, row.front_image_path);
      }
      const paths = Array.from(new Set(pathByScanId.values()));
      const urlByPath = new Map<string, string>();
      if (paths.length > 0) {
        const { data: signed } = await supabase.storage
          .from("card-scans")
          .createSignedUrls(paths, 3600);
        for (const entry of signed ?? []) {
          if (entry.path && entry.signedUrl) {
            urlByPath.set(entry.path, entry.signedUrl);
          }
        }
      }

      for (const movement of movements ?? []) {
        const path = movement.reference_id
          ? pathByScanId.get(movement.reference_id)
          : null;
        const url = path ? urlByPath.get(path) : null;
        if (movement.inventory_item_id && url) {
          scannedUrlByInventoryId.set(movement.inventory_item_id, url);
        }
      }
    }
  }

  const normalizedItems = (invItems ?? [])
    .filter(
      (row) =>
        !(row as { archived_at?: string | null }).archived_at &&
        !(row as { merged_into_item_id?: string | null }).merged_into_item_id
    )
    .map((row) => {
    const cat = Array.isArray(row.card_catalog)
      ? row.card_catalog[0]
      : row.card_catalog;
    return {
      id: row.id,
      sku: row.sku,
      card_catalog_id: row.card_catalog_id,
      card_name: row.card_name,
      game_slug: row.game_slug,
      set_name: row.set_name,
      card_number: row.card_number,
      printing: row.printing,
      language: row.language,
      rarity: row.rarity,
      finish: row.finish,
      condition: row.condition,
      quantity: Number(row.quantity ?? 0),
      reserved_quantity: Number(row.reserved_quantity ?? 0),
      acquisition_cost:
        row.acquisition_cost !== null ? Number(row.acquisition_cost) : null,
      estimated_market_value:
        row.estimated_market_value !== null
          ? Number(row.estimated_market_value)
          : null,
      listing_price:
        row.listing_price !== null ? Number(row.listing_price) : null,
      currency: row.currency || tenant.activeBusiness!.base_currency || "USD",
      listing_status: row.listing_status,
      image_url: row.image_url ?? null,
      scanned_image_url: scannedUrlByInventoryId.get(row.id) ?? null,
      catalog_image_url:
        cat && typeof cat === "object" && "image_url" in cat
          ? (cat.image_url as string | null)
          : null,
    };
  });

  const userMeta = (userRes.user?.user_metadata ?? {}) as Record<
    string,
    unknown
  >;
  const savedMap = userMeta.deckledger_listing_templates as
    | Record<string, SavedListingTemplate[]>
    | undefined;
  const customTemplates = Array.isArray(savedMap?.[tenant.activeBusiness.id])
    ? savedMap[tenant.activeBusiness.id]
    : [];

  return NextResponse.json({
    items: normalizedItems,
    connections: connections ?? [],
    existingListings: existingListings ?? [],
    templates: [...customTemplates, ...BUILTIN_STUDIO_TEMPLATES],
    sourceFilter: sessionId
      ? { type: "scan_session", value: sessionId }
      : filterIds
        ? { type: "selection", count: filterIds.length }
        : { type: "all" },
  });
}

export async function PATCH(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = patchStudioItemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid inline edit payload.", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { inventoryItemId, ...fields } = parsed.data;
  const updates: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      updates[key] = value;
    }
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ ok: true });
  }

  const { data: updated, error } = await supabase
    .from("inventory_items")
    .update(updates)
    .eq("id", inventoryItemId)
    .eq("business_id", tenant.activeBusiness.id)
    .select(
      "id, sku, card_name, set_name, card_number, rarity, finish, language, condition, listing_price, quantity, reserved_quantity"
    )
    .single();

  if (error || !updated) {
    return NextResponse.json(
      { error: error?.message || "Could not update inventory item." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, item: updated });
}
