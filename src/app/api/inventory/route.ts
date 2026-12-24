import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { getEffectivePrice } from "@/lib/pricing/effective-price";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { SUPPORTED_GAME_SLUGS } from "@/lib/config/games";
import { generateUniqueSku } from "@/lib/inventory/helpers";
import { isMissingMergeSchemaError } from "@/lib/inventory/merge-server";
import {
  buildInventoryFilterOptions,
  isActiveInventoryRow,
  matchesInventoryFilters,
  parseInventoryFiltersFromSearchParams,
  parseInventorySort,
  sortInventoryRows,
  type InventoryListingPriceRow,
  type InventoryTableRow,
} from "@/lib/inventory/table";

const createInventorySchema = z.object({
  sku: z.string().trim().max(64).optional(),
  card_name: z.string().trim().min(1, "Card name is required").max(160),
  game_slug: z.string().trim().min(1),
  set_name: z.string().trim().max(120).nullable().optional(),
  card_number: z.string().trim().max(40).nullable().optional(),
  printing: z.string().trim().max(64).nullable().optional(),
  language: z.string().trim().min(2).max(12).default("en"),
  rarity: z.string().trim().max(64).nullable().optional(),
  finish: z.string().trim().max(64).nullable().optional(),
  condition: z
    .enum([
      "near_mint",
      "lightly_played",
      "moderately_played",
      "heavily_played",
      "damaged",
    ])
    .default("near_mint"),
  quantity: z.number().int().min(0).max(100000).default(1),
  acquisition_cost: z.number().min(0).nullable().optional(),
  estimated_market_value: z.number().min(0).nullable().optional(),
  listing_price: z.number().min(0).nullable().optional(),
  currency: z.string().trim().length(3).default("USD"),
  location_id: z.string().uuid().nullable().optional(),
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
  const db = supabase;
  const business = tenant.activeBusiness;

  const { searchParams } = new URL(request.url);
  const page = Math.max(1, Number(searchParams.get("page") || 1));
  const pageSize = Math.min(100, Math.max(10, Number(searchParams.get("pageSize") || 25)));
  const filters = parseInventoryFiltersFromSearchParams(searchParams);
  const sort = parseInventorySort(
    searchParams.get("sort"),
    searchParams.get("dir")
  );

  async function loadInventoryRows(applyArchiveFilter: boolean) {
    let query = db
      .from("inventory_items")
      .select(
        "*, location:inventory_locations(id, name, code, path, is_archived), card_catalog:card_catalog(image_url)"
      )
      .eq("business_id", business.id);
    if (applyArchiveFilter) {
      query = query.is("archived_at", null).is("merged_into_item_id", null);
    }
    return query;
  }

  let { data, error } = await loadInventoryRows(true);
  if (error && isMissingMergeSchemaError(error)) {
    // Tolerate databases where migration 0006 has not been applied yet.
    const retry = await loadInventoryRows(false);
    data = retry.data;
    error = retry.error;
  }
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const rows = ((data ?? []) as InventoryTableRow[]).filter((row) =>
    isActiveInventoryRow(row)
  );

  // Load live marketplace listings for all active items so filtering, sorting,
  // and listing-price display use real listing prices.
  const listingsByItem = new Map<string, InventoryListingPriceRow[]>();
  if (rows.length > 0) {
    const itemIds = rows.map((row) => row.id);
    const chunkSize = 200;
    const listingRows: Array<Record<string, unknown>> = [];
    for (let i = 0; i < itemIds.length; i += chunkSize) {
      const chunk = itemIds.slice(i, i + chunkSize);
      const listingsRes = await db
        .from("marketplace_listings")
        .select(
          "id, inventory_item_id, connection_id, title, status, quantity, listing_price, currency, external_listing_id, connection:marketplace_connections(provider, account_identifier, shop_domain)"
        )
        .eq("business_id", business.id)
        .in("inventory_item_id", chunk);
      if (!listingsRes.error) {
        listingRows.push(...((listingsRes.data ?? []) as Array<Record<string, unknown>>));
      }
    }
    for (const row of listingRows) {
      const itemId = row.inventory_item_id as string;
      const list = listingsByItem.get(itemId) ?? [];
      list.push({
        id: row.id as string,
        connection_id: (row.connection_id as string | null) ?? null,
        title: (row.title as string | null) ?? null,
        status: (row.status as string | null) ?? null,
        quantity: row.quantity as number | string | null,
        listing_price: row.listing_price as number | string | null,
        currency: (row.currency as string | null) ?? null,
        external_listing_id: (row.external_listing_id as string | null) ?? null,
        connection: row.connection as InventoryListingPriceRow["connection"],
      });
      listingsByItem.set(itemId, list);
    }
  }

  const rowsWithListings: InventoryTableRow[] = rows.map((row) => ({
    ...row,
    marketplace_listings: listingsByItem.get(row.id) ?? [],
  }));

  const filteredRows = rowsWithListings.filter((row) =>
    matchesInventoryFilters(row, filters)
  );
  const sortedRows = sortInventoryRows(
    filteredRows,
    sort.key,
    sort.direction
  );
  const totalCount = sortedRows.length;
  const from = (page - 1) * pageSize;
  const pageItems = sortedRows.slice(from, from + pageSize);

  // Workspace-level summary independent of the active page/filter set.
  const summaryCurrency = (business.base_currency || "USD").toUpperCase();
  let totalUnits = 0;
  let costBasisValue = 0;
  let missingCostBasisUnits = 0;
  let estimatedMarketValue = 0;
  let unpricedUnits = 0;
  let unassignedSkus = 0;
  let listedSkus = 0;
  for (const row of rows) {
    const qty = Number(row.quantity ?? 0);
    totalUnits += qty;
    if (!row.location_id) unassignedSkus += 1;
    if (row.listing_status === "listed" || row.listing_status === "partially_listed") {
      listedSkus += 1;
    }
    const rowCurrency = String(row.currency || "USD").toUpperCase();
    if (rowCurrency === summaryCurrency) {
      if (row.acquisition_cost !== null && row.acquisition_cost !== undefined) {
        costBasisValue += qty * Number(row.acquisition_cost);
      } else {
        missingCostBasisUnits += qty;
      }
      const effectivePrice = getEffectivePrice(row);
      if (effectivePrice !== null) {
        estimatedMarketValue += qty * effectivePrice;
      } else {
        unpricedUnits += qty;
      }
    }
  }

  const pageIds = pageItems.map((row) => row.id);
  const allocationsByItem = new Map<string, Array<Record<string, unknown>>>();
  if (pageIds.length > 0) {
    const allocRes = await db
      .from("inventory_item_locations")
      .select(
        "inventory_item_id, location_id, quantity, location:inventory_locations(id, name, code, path)"
      )
      .eq("business_id", business.id)
      .in("inventory_item_id", pageIds);
    if (!allocRes.error) {
      for (const row of allocRes.data ?? []) {
        const itemId = row.inventory_item_id as string;
        const list = allocationsByItem.get(itemId) ?? [];
        list.push({
          location_id: row.location_id,
          quantity: Number(row.quantity ?? 0),
          location: row.location,
        });
        allocationsByItem.set(itemId, list);
      }
    }
  }

  const hydratedItems = pageItems.map((item) => {
    const storedAllocations = allocationsByItem.get(item.id);
    const locationAllocations =
      storedAllocations && storedAllocations.length > 0
        ? storedAllocations
        : Number(item.quantity ?? 0) > 0
          ? [
              {
                location_id: item.location_id ?? null,
                quantity: Number(item.quantity ?? 0),
                location: item.location ?? null,
              },
            ]
          : [];
    return {
      ...item,
      location_allocations: locationAllocations,
    };
  });

  return NextResponse.json({
    items: hydratedItems,
    totalCount,
    page,
    pageSize,
    sort,
    filterOptions: buildInventoryFilterOptions(rowsWithListings),
    summary: {
      totalSkus: rows.length,
      totalUnits,
      costBasisValue: Number(costBasisValue.toFixed(2)),
      missingCostBasisUnits,
      estimatedValue: Number(costBasisValue.toFixed(2)),
      estimatedMarketValue: Number(estimatedMarketValue.toFixed(2)),
      unpricedUnits,
      unassignedSkus,
      listedSkus,
      valueCurrency: summaryCurrency,
    },
  });
}

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = createInventorySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  if (!SUPPORTED_GAME_SLUGS.has(parsed.data.game_slug)) {
    return NextResponse.json({ error: "Unsupported game category." }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const sku =
    parsed.data.sku?.trim().toUpperCase() ||
    generateUniqueSku(
      tenant.activeBusiness.sku_prefix || "DL",
      parsed.data.game_slug,
      randomBytes(3).toString("hex")
    );

  const { data: item, error } = await supabase
    .from("inventory_items")
    .insert({
      business_id: tenant.activeBusiness.id,
      sku,
      card_name: parsed.data.card_name,
      game_slug: parsed.data.game_slug,
      set_name: parsed.data.set_name ?? null,
      card_number: parsed.data.card_number ?? null,
      printing: parsed.data.printing ?? null,
      language: parsed.data.language,
      rarity: parsed.data.rarity ?? null,
      finish: parsed.data.finish ?? null,
      condition: parsed.data.condition,
      quantity: parsed.data.quantity,
      reserved_quantity: 0,
      acquisition_cost: parsed.data.acquisition_cost ?? null,
      estimated_market_value: parsed.data.estimated_market_value ?? null,
      listing_price: parsed.data.listing_price ?? null,
      currency: parsed.data.currency.toUpperCase(),
      location_id: parsed.data.location_id ?? null,
      listing_status: "unlisted",
    })
    .select("*")
    .single();

  if (error || !item) {
    return NextResponse.json(
      { error: error?.message || "Failed to create inventory record." },
      { status: 400 }
    );
  }

  if (parsed.data.quantity > 0) {
    await supabase.from("inventory_movements").insert({
      business_id: tenant.activeBusiness.id,
      inventory_item_id: item.id,
      to_location_id: item.location_id,
      quantity_delta: item.quantity,
      movement_type: "manual_adjustment",
      notes: "Initial manual inventory entry",
      performed_by: tenant.user.id,
    });
  }

  return NextResponse.json({ item }, { status: 201 });
}
