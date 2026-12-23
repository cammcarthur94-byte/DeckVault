import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { generateEbayListingTitle } from "@/lib/marketplaces/ebay";
import {
  getConnectionListingLimitStatus,
  getListingLimitBlockMessage,
} from "@/lib/marketplaces/listing-limits";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import { buildPaginationMeta, parsePagination } from "@/lib/api/pagination";

const createListingsSchema = z.object({
  connectionId: z.string().uuid("Select a marketplace connection"),
  inventoryItemIds: z
    .array(z.string().uuid())
    .min(1, "Select at least one inventory item")
    .max(100),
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

  const url = new URL(request.url);
  const status = (url.searchParams.get("status") || "all").trim();
  const businessId = tenant.activeBusiness.id;
  const pagination = parsePagination(url, {
    defaultPageSize: 500,
    maxPageSize: 500,
  });

  let query = supabase
    .from("marketplace_listings")
    .select(
      `
      *,
      connection:marketplace_connections(id, provider, region, status, account_identifier, shop_domain, settings, policies),
      inventory_item:inventory_items(*, card_catalog:card_catalog(image_url))
    `,
      { count: "exact" }
    )
    .eq("business_id", businessId)
    .order("created_at", { ascending: false })
    .range(pagination.from, pagination.to);

  if (status === "all") {
    // Archived duplicate rows stay in the DB for history but are not active
    // listings. They must not appear in the consolidated Listings view.
    query = query.neq("status", "ended");
  } else {
    query = query.eq("status", status);
  }

  const [listingsRes, invRes, jobsRes, conflictsRes] = await Promise.all([
    query,
    supabase
      .from("inventory_items")
      .select("*, card_catalog:card_catalog(image_url)", { count: "exact" })
      .eq("business_id", businessId)
      .order("created_at", { ascending: false })
      .limit(500),
    supabase
      .from("inventory_sync_queue")
      .select("*")
      .eq("business_id", businessId)
      .in("status", ["pending", "processing", "failed"])
      .order("updated_at", { ascending: false })
      .limit(300),
    supabase
      .from("inventory_conflicts")
      .select("*")
      .eq("business_id", businessId)
      .eq("status", "open")
      .order("created_at", { ascending: false })
      .limit(200),
  ]);

  if (listingsRes.error) {
    return NextResponse.json({ error: listingsRes.error.message }, { status: 500 });
  }

  // The sync tables may not exist until migration 0005 is applied.
  const listings = listingsRes.data ?? [];
  const activeInventoryItems = (invRes.error ? [] : invRes.data ?? []).filter(
    (item) =>
      !(item as { archived_at?: string | null }).archived_at &&
      !(item as { merged_into_item_id?: string | null }).merged_into_item_id
  );
  const inventoryTotal = invRes.count ?? null;
  const syncJobs = jobsRes.error ? [] : jobsRes.data ?? [];
  const conflicts = conflictsRes.error ? [] : conflictsRes.data ?? [];
  const warnings: string[] = [];
  if (invRes.error) warnings.push(`Inventory items could not be loaded: ${invRes.error.message}`);
  if (jobsRes.error) warnings.push(`Sync jobs could not be loaded: ${jobsRes.error.message}`);
  if (conflictsRes.error) warnings.push(`Conflicts could not be loaded: ${conflictsRes.error.message}`);

  return NextResponse.json({
    listings,
    inventoryItems: activeInventoryItems,
    syncJobs,
    conflicts,
    pagination: buildPaginationMeta({
      page: pagination.page,
      pageSize: pagination.pageSize,
      total: listingsRes.count ?? null,
      rowCount: listings.length,
    }),
    limits: {
      inventoryItems: { limit: 500, total: inventoryTotal, truncated: inventoryTotal !== null && inventoryTotal > 500 },
      syncJobs: { limit: 300, truncated: syncJobs.length >= 300 },
      conflicts: { limit: 200, truncated: conflicts.length >= 200 },
    },
    warnings,
  });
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
  const parsed = createListingsSchema.safeParse(body);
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

  const [{ data: connection }, { data: invItems }] = await Promise.all([
    supabase
      .from("marketplace_connections")
      .select("id, provider, region, status, settings, account_identifier, shop_domain")
      .eq("id", parsed.data.connectionId)
      .eq("business_id", tenant.activeBusiness.id)
      .maybeSingle(),
    supabase
      .from("inventory_items")
      .select("*")
      .eq("business_id", tenant.activeBusiness.id)
      .in("id", parsed.data.inventoryItemIds),
  ]);

  if (!connection) {
    return NextResponse.json(
      { error: "Marketplace connection not found." },
      { status: 404 }
    );
  }

  const eligibleItems = (invItems ?? []).filter(
    (item) => Math.max(0, item.quantity - item.reserved_quantity) > 0
  );

  const limitStatus = await getConnectionListingLimitStatus(
    supabase,
    tenant.activeBusiness.id,
    connection as Pick<
      MarketplaceConnectionRecord,
      "id" | "provider" | "region" | "settings" | "account_identifier" | "shop_domain"
    >
  );

  if (
    limitStatus.effectiveRemaining !== null &&
    eligibleItems.length > limitStatus.effectiveRemaining
  ) {
    const providerLabel = connection.provider.replace(/_/g, " ").toUpperCase();
    const baseMsg =
      limitStatus.effectiveRemaining <= 0
        ? getListingLimitBlockMessage(limitStatus, providerLabel)
        : `Cannot compose ${eligibleItems.length} listings for ${providerLabel}: only ${limitStatus.effectiveRemaining} listing${limitStatus.effectiveRemaining === 1 ? "" : "s"} remaining in the current limit period.`;
    return NextResponse.json(
      {
        error: `${baseMsg} Modify your listing limits to continue.`,
        limitExceeded: true,
        limitStatus,
        requestedCount: eligibleItems.length,
      },
      { status: 429 }
    );
  }

  const createdIds: string[] = [];
  const skipped: string[] = [];
  const failedDrafts: Array<{
    inventoryItemId: string;
    sku: string;
    error: string;
  }> = [];

  // Reuse an existing row for this inventory item + connection instead of
  // creating another draft/placeholder. One canonical listing per item/account.
  const { data: existingRows } = await supabase
    .from("marketplace_listings")
    .select("id, inventory_item_id, status, external_listing_id, external_product_id")
    .eq("business_id", tenant.activeBusiness.id)
    .eq("connection_id", connection.id)
    .in("inventory_item_id", parsed.data.inventoryItemIds)
    .neq("status", "ended");
  const existingByItem = new Map<
    string,
    NonNullable<typeof existingRows>[number]
  >();
  for (const row of existingRows ?? []) {
    const prev = existingByItem.get(row.inventory_item_id);
    if (!prev) {
      existingByItem.set(row.inventory_item_id, row);
      continue;
    }
    const rank = (r: NonNullable<typeof existingRows>[number]) =>
      (r.status === "active" ? 100 : r.status === "publishing" ? 80 : 10) +
      (r.external_listing_id || r.external_product_id ? 20 : 0);
    if (rank(row) > rank(prev)) existingByItem.set(row.inventory_item_id, row);
  }

  for (const item of invItems ?? []) {
    const available = Math.max(0, item.quantity - item.reserved_quantity);
    if (available <= 0) {
      skipped.push(`${item.sku} (no available stock)`);
      continue;
    }

    const price =
      item.listing_price !== null
        ? Number(item.listing_price)
        : item.estimated_market_value !== null
          ? Number(item.estimated_market_value)
          : 0;

    const title = generateEbayListingTitle({
      sku: item.sku,
      cardName: item.card_name,
      gameSlug: item.game_slug,
      setName: item.set_name,
      cardNumber: item.card_number,
      rarity: item.rarity,
      finish: item.finish,
      condition: item.condition,
      language: item.language,
      quantity: available,
      listingPrice: price,
      currency: item.currency || tenant.activeBusiness.base_currency || "USD",
    });

    const existing = existingByItem.get(item.id);
    if (existing && (existing.status === "active" || existing.status === "publishing")) {
      skipped.push(`${item.sku} (already listed on this account)`);
      continue;
    }

    let listingId: string | null = null;
    if (existing) {
      const { data: updated, error: updateErr } = await supabase
        .from("marketplace_listings")
        .update({
          sku: item.sku,
          title,
          listing_price: price,
          currency: item.currency || tenant.activeBusiness.base_currency || "USD",
          quantity: available,
          status: "draft",
        })
        .eq("id", existing.id)
        .eq("business_id", tenant.activeBusiness.id)
        .select("id")
        .single();
      if (updateErr || !updated) {
        failedDrafts.push({
          inventoryItemId: item.id,
          sku: item.sku,
          error: updateErr?.message || "Draft listing could not be updated.",
        });
        continue;
      }
      listingId = updated.id;
    } else {
      const { data: listing, error: insErr } = await supabase
        .from("marketplace_listings")
        .insert({
          business_id: tenant.activeBusiness.id,
          connection_id: connection.id,
          inventory_item_id: item.id,
          sku: item.sku,
          title,
          listing_price: price,
          currency: item.currency || tenant.activeBusiness.base_currency || "USD",
          quantity: available,
          status: "draft",
        })
        .select("id")
        .single();
      if (insErr || !listing) {
        failedDrafts.push({
          inventoryItemId: item.id,
          sku: item.sku,
          error: insErr?.message || "Draft listing could not be created.",
        });
        continue;
      }
      listingId = listing.id;
    }

    if (listingId) {
      createdIds.push(listingId);
      if (item.listing_status === "unlisted") {
        await supabase
          .from("inventory_items")
          .update({ listing_status: "draft" })
          .eq("id", item.id)
          .eq("business_id", tenant.activeBusiness.id);
      }
    }
  }

  const status =
    failedDrafts.length === 0 ? 201 : createdIds.length > 0 ? 207 : 500;
  return NextResponse.json(
    {
      createdCount: createdIds.length,
      draftListingIds: createdIds,
      skipped,
      failedDrafts,
      ...(failedDrafts.length > 0 && createdIds.length === 0
        ? { error: failedDrafts[0]?.error || "Draft listings could not be created." }
        : {}),
    },
    { status }
  );
}
