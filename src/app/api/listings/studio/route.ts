import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { BUILTIN_STUDIO_TEMPLATES } from "@/lib/listings/templates";
import { extractBusinessTemplatesFromMeta } from "@/lib/listings/template-store";
import { isMissingMergeSchemaError } from "@/lib/inventory/merge-server";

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
  const mode = (searchParams.get("mode") || "").trim();
  const isCreateMode = mode === "create";
  const itemsOnly = searchParams.get("itemsOnly") === "1";
  const q = (searchParams.get("q") || "").trim();
  const includeOutOfStock = searchParams.get("includeOutOfStock") === "1";
  const page = Math.max(1, Number(searchParams.get("page") || 1) || 1);
  const pageSize = isCreateMode
    ? Math.min(200, Math.max(12, Number(searchParams.get("pageSize") || 60) || 60))
    : 250;
  const sortParam = (searchParams.get("sort") || "newest").trim();
  const gamesParam = searchParams.getAll("game").filter(Boolean);
  const setsParam = searchParams.getAll("set").filter(Boolean);
  const conditionsParam = searchParams.getAll("condition").filter(Boolean);
  const raritiesParam = searchParams.getAll("rarity").filter(Boolean);
  const finishesParam = searchParams.getAll("finish").filter(Boolean);
  const languagesParam = searchParams.getAll("language").filter(Boolean);
  const locationIdsParam = searchParams.getAll("locationId").filter(Boolean);
  const dateAddedParam = (searchParams.get("dateAdded") || "all").trim();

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

  function buildInventoryQuery(applyArchiveFilter: boolean) {
    let invQuery = supabase!
      .from("inventory_items")
      .select(
        `*, card_catalog:card_catalog(image_url), location:inventory_locations(id, name, code, path)`,
        isCreateMode ? { count: "exact" } : undefined
      )
      .eq("business_id", tenant.activeBusiness!.id);

    if (applyArchiveFilter) {
      invQuery = invQuery.is("archived_at", null).is("merged_into_item_id", null);
    }

    if (filterIds !== null) {
      if (filterIds.length === 0) {
        invQuery = invQuery.in("id", ["00000000-0000-0000-0000-000000000000"]);
      } else {
        invQuery = invQuery.in("id", filterIds);
      }
    } else if (!includeOutOfStock) {
      invQuery = invQuery.gt("quantity", 0);
    }

    if (isCreateMode) {
      if (q) {
        const safeQ = q.replace(/[%_,()]/g, "").trim();
        if (safeQ) {
          invQuery = invQuery.or(
            [
              `card_name.ilike.%${safeQ}%`,
              `set_name.ilike.%${safeQ}%`,
              `card_number.ilike.%${safeQ}%`,
              `sku.ilike.%${safeQ}%`,
              `game_slug.ilike.%${safeQ}%`,
              `rarity.ilike.%${safeQ}%`,
              `finish.ilike.%${safeQ}%`,
              `language.ilike.%${safeQ}%`,
            ].join(",")
          );
        }
      }
      if (gamesParam.length > 0) {
        invQuery = invQuery.in("game_slug", gamesParam);
      }
      if (setsParam.length > 0) {
        invQuery = invQuery.in("set_name", setsParam);
      }
      if (conditionsParam.length > 0) {
        invQuery = invQuery.in("condition", conditionsParam);
      }
      if (raritiesParam.length > 0) {
        invQuery = invQuery.in("rarity", raritiesParam);
      }
      if (finishesParam.length > 0) {
        invQuery = invQuery.in("finish", finishesParam);
      }
      if (languagesParam.length > 0) {
        invQuery = invQuery.in("language", languagesParam);
      }
      if (locationIdsParam.length > 0) {
        const hasUnassigned = locationIdsParam.includes("unassigned");
        const realLocIds = locationIdsParam.filter((id) => id !== "unassigned");
        if (hasUnassigned && realLocIds.length > 0) {
          invQuery = invQuery.or(
            `location_id.is.null,location_id.in.(${realLocIds.join(",")})`
          );
        } else if (hasUnassigned) {
          invQuery = invQuery.is("location_id", null);
        } else if (realLocIds.length > 0) {
          invQuery = invQuery.in("location_id", realLocIds);
        }
      }
      if (dateAddedParam && dateAddedParam !== "all") {
        const now = Date.now();
        const msByWindow: Record<string, number> = {
          today: 24 * 60 * 60 * 1000,
          "7d": 7 * 24 * 60 * 60 * 1000,
          "30d": 30 * 24 * 60 * 60 * 1000,
          "90d": 90 * 24 * 60 * 60 * 1000,
        };
        const windowMs = msByWindow[dateAddedParam];
        if (windowMs) {
          invQuery = invQuery.gte(
            "created_at",
            new Date(now - windowMs).toISOString()
          );
        }
      }

      switch (sortParam) {
        case "name_asc":
          invQuery = invQuery.order("card_name", { ascending: true });
          break;
        case "name_desc":
          invQuery = invQuery.order("card_name", { ascending: false });
          break;
        case "price_asc":
          invQuery = invQuery.order("listing_price", {
            ascending: true,
            nullsFirst: false,
          });
          break;
        case "price_desc":
          invQuery = invQuery.order("listing_price", {
            ascending: false,
            nullsFirst: false,
          });
          break;
        case "oldest":
          invQuery = invQuery.order("created_at", { ascending: true });
          break;
        case "qty_asc":
          invQuery = invQuery.order("quantity", { ascending: true });
          break;
        case "qty_desc":
          invQuery = invQuery.order("quantity", { ascending: false });
          break;
        case "set_asc":
          invQuery = invQuery
            .order("set_name", { ascending: true, nullsFirst: false })
            .order("card_number", { ascending: true, nullsFirst: false });
          break;
        default:
          invQuery = invQuery.order("created_at", { ascending: false });
          break;
      }

      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;
      return invQuery.range(from, to);
    }

    return invQuery.order("created_at", { ascending: false }).limit(250);
  }

  let invResult = await buildInventoryQuery(true);
  if (invResult.error && isMissingMergeSchemaError(invResult.error)) {
    invResult = await buildInventoryQuery(false);
  }
  const { data: invItems, count: totalMatchedCount, error: invErr } = invResult;

  if (invErr) {
    return NextResponse.json({ error: invErr.message }, { status: 500 });
  }

  let connections: unknown[] | null = null;
  let existingListings: unknown[] | null = null;
  let userRes: { user?: { user_metadata?: Record<string, unknown> } | null } = {};
  let facetRows: Array<{
    game_slug: string | null;
    set_name: string | null;
    rarity: string | null;
    finish: string | null;
    language: string | null;
    location_id: string | null;
    archived_at?: string | null;
    merged_into_item_id?: string | null;
  }> = [];
  let locationsData: Array<{
    id: string;
    name: string;
    code: string | null;
    path: string | null;
  }> = [];

  if (!itemsOnly) {
    const [connRes, listingsRes, authRes, locRes, facetsRes] = await Promise.all([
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
      isCreateMode
        ? supabase
            .from("inventory_locations")
            .select("id, name, code, path")
            .eq("business_id", tenant.activeBusiness.id)
            .eq("is_archived", false)
            .order("name", { ascending: true })
        : Promise.resolve({ data: [] }),
      isCreateMode
        ? supabase
            .from("inventory_items")
            .select(
              "game_slug, set_name, rarity, finish, language, location_id"
            )
            .eq("business_id", tenant.activeBusiness.id)
            .limit(2000)
        : Promise.resolve({ data: [] }),
    ]);

    connections = connRes.data ?? [];
    existingListings = listingsRes.data ?? [];
    userRes = authRes.data ?? {};
    locationsData = (locRes.data ?? []) as typeof locationsData;
    facetRows = (facetsRes.data ?? []) as typeof facetRows;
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
      const locRaw = (
        row as {
          location?:
            | { id?: string; name?: string | null; path?: string | null }
            | Array<{ id?: string; name?: string | null; path?: string | null }>
            | null;
        }
      ).location;
      const loc = Array.isArray(locRaw) ? locRaw[0] : locRaw;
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
        location_id: (row as { location_id?: string | null }).location_id ?? null,
        location_name: loc?.name ?? null,
        location_path: loc?.path ?? null,
        created_at: (row as { created_at?: string | null }).created_at ?? null,
      };
    });

  if (itemsOnly) {
    const matched = totalMatchedCount ?? normalizedItems.length;
    return NextResponse.json({
      items: normalizedItems,
      totalCount: matched,
      page,
      pageSize,
      hasMore: page * pageSize < matched,
    });
  }

  const userMeta = (userRes.user?.user_metadata ?? {}) as Record<
    string,
    unknown
  >;
  const customTemplates = extractBusinessTemplatesFromMeta(
    userMeta,
    tenant.activeBusiness.id
  );

  const facets = isCreateMode
    ? {
        games: Array.from(
          new Set(
            facetRows
              .map((r) => r.game_slug)
              .filter((v): v is string => Boolean(v && v.trim()))
          )
        ).sort((a, b) => a.localeCompare(b)),
        sets: Array.from(
          new Set(
            facetRows
              .map((r) => r.set_name)
              .filter((v): v is string => Boolean(v && v.trim()))
          )
        ).sort((a, b) => a.localeCompare(b)),
        rarities: Array.from(
          new Set(
            facetRows
              .map((r) => r.rarity)
              .filter((v): v is string => Boolean(v && v.trim()))
          )
        ).sort((a, b) => a.localeCompare(b)),
        finishes: Array.from(
          new Set(
            facetRows
              .map((r) => r.finish)
              .filter((v): v is string => Boolean(v && v.trim()))
          )
        ).sort((a, b) => a.localeCompare(b)),
        languages: Array.from(
          new Set(
            facetRows
              .map((r) => r.language)
              .filter((v): v is string => Boolean(v && v.trim()))
          )
        ).sort((a, b) => a.localeCompare(b)),
        locations: locationsData.map((loc) => ({
          id: loc.id,
          name: loc.path || loc.name,
        })),
        hasUnassignedLocation: facetRows.some((r) => !r.location_id),
      }
    : undefined;

  const matched = totalMatchedCount ?? normalizedItems.length;

  return NextResponse.json({
    items: normalizedItems,
    connections: connections ?? [],
    existingListings: existingListings ?? [],
    templates: [...customTemplates, ...BUILTIN_STUDIO_TEMPLATES],
    ...(isCreateMode
      ? {
          totalCount: matched,
          totalInventoryCount: facetRows.length || matched,
          page,
          pageSize,
          hasMore: page * pageSize < matched,
          facets,
        }
      : {}),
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
