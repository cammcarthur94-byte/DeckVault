import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  MergeInventoryRecord,
  MergeLocationAllocation,
  MergeLocationRef,
  MergeMarketplaceListing,
} from "@/lib/inventory/merge";

function unwrap<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

export function isMissingMergeSchemaError(error: unknown): boolean {
  const err = error as { code?: string; message?: string } | null;
  const message = (err?.message || "").toLowerCase();
  return (
    err?.code === "42P01" ||
    err?.code === "42703" ||
    err?.code === "PGRST204" ||
    err?.code === "PGRST205" ||
    message.includes("does not exist") ||
    message.includes("could not find") ||
    message.includes("schema cache")
  );
}

export function isMissingMergeFunctionError(error: unknown): boolean {
  const err = error as { code?: string; message?: string } | null;
  const message = (err?.message || "").toLowerCase();
  return (
    err?.code === "PGRST202" ||
    message.includes("combine_inventory_items") ||
    message.includes("could not find the function")
  );
}

export async function loadMergeInventoryRecords(
  supabase: SupabaseClient,
  businessId: string,
  itemIds?: string[]
): Promise<MergeInventoryRecord[]> {
  let query = supabase
    .from("inventory_items")
    .select(
      "*, location:inventory_locations(id, name, code, path), card_catalog:card_catalog(image_url)"
    )
    .eq("business_id", businessId)
    .order("created_at", { ascending: false });
  if (itemIds && itemIds.length > 0) {
    query = query.in("id", itemIds);
  } else {
    query = query.limit(5000);
  }

  const { data: rows, error } = await query;
  if (error) throw new Error(error.message);

  const activeRows = (rows ?? []).filter(
    (row) =>
      !(row as { archived_at?: string | null }).archived_at &&
      !(row as { merged_into_item_id?: string | null }).merged_into_item_id
  );
  if (activeRows.length === 0) return [];

  const ids = activeRows.map((row) => row.id as string);
  const allocationsByItem = new Map<string, MergeLocationAllocation[]>();

  try {
    const { data: allocationRows, error: allocErr } = await supabase
      .from("inventory_item_locations")
      .select(
        "inventory_item_id, location_id, quantity, location:inventory_locations(id, name, code, path)"
      )
      .eq("business_id", businessId)
      .in("inventory_item_id", ids);
    if (!allocErr) {
      for (const row of allocationRows ?? []) {
        const itemId = row.inventory_item_id as string;
        const list = allocationsByItem.get(itemId) ?? [];
        list.push({
          location_id: (row.location_id as string | null) ?? null,
          quantity: Number(row.quantity ?? 0),
          location: unwrap(
            row.location as MergeLocationRef | MergeLocationRef[] | null
          ),
        });
        allocationsByItem.set(itemId, list);
      }
    }
  } catch {
    // Allocation table is optional before migration 0006 is applied.
  }

  return activeRows.map((row) => {
    const location = unwrap(
      row.location as MergeLocationRef | MergeLocationRef[] | null
    );
    const catalog = unwrap(
      row.card_catalog as { image_url?: string | null }[] | { image_url?: string | null } | null
    );
    return {
      id: row.id as string,
      sku: (row.sku as string) || "",
      card_name: (row.card_name as string) || "",
      game_slug: (row.game_slug as string) || "",
      card_catalog_id: (row.card_catalog_id as string | null) ?? null,
      set_code: (row.set_code as string | null) ?? null,
      set_name: (row.set_name as string | null) ?? null,
      card_number: (row.card_number as string | null) ?? null,
      rarity: (row.rarity as string | null) ?? null,
      finish: (row.finish as string | null) ?? null,
      printing: (row.printing as string | null) ?? null,
      edition: (row.edition as string | null) ?? null,
      language: (row.language as string | null) ?? null,
      condition: (row.condition as string | null) ?? null,
      grading_status: (row.grading_status as string | null) ?? null,
      grading_company: (row.grading_company as string | null) ?? null,
      grade_value: (row.grade_value as string | null) ?? null,
      currency: (row.currency as string | null) ?? null,
      quantity: Number(row.quantity ?? 0),
      reserved_quantity: Number(row.reserved_quantity ?? 0),
      sold_quantity: Number(row.sold_quantity ?? 0),
      acquisition_cost:
        row.acquisition_cost !== null && row.acquisition_cost !== undefined
          ? Number(row.acquisition_cost)
          : null,
      estimated_market_value:
        row.estimated_market_value !== null &&
        row.estimated_market_value !== undefined
          ? Number(row.estimated_market_value)
          : null,
      listing_price:
        row.listing_price !== null && row.listing_price !== undefined
          ? Number(row.listing_price)
          : null,
      location_id: (row.location_id as string | null) ?? null,
      location,
      image_url:
        (row.image_url as string | null) ??
        (catalog?.image_url as string | null) ??
        null,
      archived_at: (row.archived_at as string | null) ?? null,
      merged_into_item_id:
        (row.merged_into_item_id as string | null) ?? null,
      allocations: allocationsByItem.get(row.id as string) ?? [],
    };
  });
}

export async function loadMergeMarketplaceListings(
  supabase: SupabaseClient,
  businessId: string,
  itemIds: string[]
): Promise<MergeMarketplaceListing[]> {
  if (itemIds.length === 0) return [];
  try {
    const { data, error } = await supabase
      .from("marketplace_listings")
      .select(
        "id, inventory_item_id, connection_id, title, status, quantity, listing_price, currency, external_listing_id, external_product_id, external_variant_id, external_offer_id, last_synced_at, metadata, last_error, sku, connection:marketplace_connections(provider, account_identifier, shop_domain)"
      )
      .eq("business_id", businessId)
      .in("inventory_item_id", itemIds);
    if (error) return [];
    return (data ?? []).map((row) => {
      const connection = unwrap(
        row.connection as
          | {
              provider?: string | null;
              account_identifier?: string | null;
              shop_domain?: string | null;
            }
          | Array<{
              provider?: string | null;
              account_identifier?: string | null;
              shop_domain?: string | null;
            }>
          | null
      );
      return {
        id: row.id as string,
        inventory_item_id: row.inventory_item_id as string,
        connection_id: row.connection_id as string,
        provider: connection?.provider ?? null,
        account_identifier: connection?.account_identifier ?? null,
        shop_domain: connection?.shop_domain ?? null,
        title: (row.title as string) || "",
        status: (row.status as string | null) ?? null,
        quantity:
          row.quantity === null || row.quantity === undefined
            ? null
            : Number(row.quantity),
        external_listing_id:
          (row.external_listing_id as string | null) ?? null,
        external_product_id:
          ((row as { external_product_id?: string | null }).external_product_id as string | null) ?? null,
        external_variant_id:
          ((row as { external_variant_id?: string | null }).external_variant_id as string | null) ?? null,
        external_offer_id:
          ((row as { external_offer_id?: string | null }).external_offer_id as string | null) ?? null,
        listing_price:
          (row as { listing_price?: number | string | null }).listing_price === null ||
          (row as { listing_price?: number | string | null }).listing_price === undefined
            ? null
            : Number((row as { listing_price?: number | string | null }).listing_price),
        currency: ((row as { currency?: string | null }).currency as string | null) ?? null,
        last_synced_at:
          ((row as { last_synced_at?: string | null }).last_synced_at as string | null) ?? null,
        metadata:
          (row as { metadata?: Record<string, unknown> | null }).metadata &&
          typeof (row as { metadata?: Record<string, unknown> | null }).metadata === "object"
            ? ((row as { metadata?: Record<string, unknown> | null }).metadata as Record<string, unknown>)
            : null,
        last_error: (row.last_error as string | null) ?? null,
        sku: (row.sku as string | null) ?? null,
      };
    });
  } catch {
    return [];
  }
}

export async function loadMergeDestination(
  supabase: SupabaseClient,
  businessId: string,
  locationId: string
): Promise<{
  location: MergeLocationRef | null;
  archived: boolean;
}> {
  try {
    const { data } = await supabase
      .from("inventory_locations")
      .select("id, name, code, path, is_archived")
      .eq("business_id", businessId)
      .eq("id", locationId)
      .maybeSingle();
    if (!data) return { location: null, archived: false };
    return {
      location: {
        id: data.id as string,
        name: (data.name as string | null) ?? null,
        code: (data.code as string) || "Location",
        path: (data.path as string) || "",
      },
      archived: Boolean((data as { is_archived?: boolean }).is_archived),
    };
  } catch {
    return { location: null, archived: false };
  }
}
