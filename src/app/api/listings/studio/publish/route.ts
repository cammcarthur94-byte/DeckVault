import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  getConnectionListingLimitStatus,
  getListingLimitBlockMessage,
} from "@/lib/marketplaces/listing-limits";
import {
  publishSingleEbayListingRow,
  type InventoryItemForPublish,
} from "@/lib/marketplaces/ebay-workflows";
import { publishInventoryItemToShopify } from "@/lib/marketplaces/shopify-workflows";
import { publishInventoryItemsToSquare } from "@/lib/marketplaces/square-workflows";
import { publishInventoryItemsToWhatnot } from "@/lib/marketplaces/whatnot-workflows";
import { publishInventoryItemsToWix } from "@/lib/marketplaces/wix-workflows";
import { publishInventoryItemsToWooCommerce } from "@/lib/marketplaces/woocommerce-workflows";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import type { DeckLedgerCardForSquare } from "@/lib/marketplaces/square";
import type { DeckLedgerCardForWhatnot } from "@/lib/marketplaces/whatnot";
import type { DeckLedgerCardForWix } from "@/lib/marketplaces/wix";
import type { DeckLedgerCardForWooCommerce } from "@/lib/marketplaces/woocommerce";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";

const studioPublishItemSchema = z.object({
  inventoryItemId: z.string().uuid(),
  connectionId: z.string().uuid(),
  title: z.string().trim().min(2).max(255),
  listingPrice: z.number().positive("Listing price must be greater than $0.00"),
  quantity: z.number().int().min(1).max(10000),
  templateId: z.string().trim().max(80).optional(),
  templateName: z.string().trim().max(160).optional(),
  description: z.string().max(5000).optional(),
  descriptionHtml: z.string().max(30000).optional(),
  productType: z.string().trim().max(160).optional(),
  vendor: z.string().trim().max(160).optional(),
  tags: z.array(z.string().trim().min(1).max(80)).max(80).optional(),
  seoTitle: z.string().trim().max(300).optional(),
  seoDescription: z.string().trim().max(500).optional(),
  categoryHint: z.string().trim().max(120).optional(),
  itemSpecifics: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(80),
        value: z.string().trim().min(1).max(300),
      })
    )
    .max(30)
    .optional(),
  conditionDescription: z.string().trim().max(500).optional(),
  shippingPolicyId: z.string().trim().max(160).optional(),
  returnPolicyId: z.string().trim().max(160).optional(),
  paymentPolicyId: z.string().trim().max(160).optional(),
  listingFormat: z.enum(["fixed_price", "auction", "storefront"]).optional(),
  productStatus: z.enum(["active", "draft"]).optional(),
  collections: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
  inventoryTracking: z.boolean().optional(),
  // Explicit user confirmation is required to create an additional listing
  // when the same inventory item is already active on this account.
  allowAdditionalListing: z.boolean().optional(),
});

const studioPublishBatchSchema = z.object({
  items: z.array(studioPublishItemSchema).min(1).max(25),
  mode: z.enum(["publish", "draft"]).default("publish"),
});

export interface StudioPublishItemOutcome {
  inventoryItemId: string;
  connectionId: string;
  provider: string;
  cardName: string;
  sku: string;
  status:
    | "published"
    | "draft_created"
    | "skipped_duplicate"
    | "failed";
  listingId?: string | null;
  externalListingId?: string | null;
  error?: string | null;
  retryable?: boolean;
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
  const parsed = studioPublishBatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid publish batch payload.", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const businessId = tenant.activeBusiness.id;
  const rate = await enforceRateLimit(request, supabase, {
    scope: "publish",
    businessId,
    userId: tenant.user?.id ?? null,
  });
  if (rate.blocked) return rate.blocked;
  const invIds = Array.from(
    new Set(parsed.data.items.map((i) => i.inventoryItemId))
  );
  const connIds = Array.from(
    new Set(parsed.data.items.map((i) => i.connectionId))
  );

  const [
    { data: invRows },
    { data: connRows },
    { data: existingRows },
    { data: activeItemRows },
  ] = await Promise.all([
    supabase
      .from("inventory_items")
      .select("*, card_catalog:card_catalog(image_url)")
      .eq("business_id", businessId)
      .in("id", invIds),
    supabase
      .from("marketplace_connections")
      .select("*")
      .eq("business_id", businessId)
      .in("id", connIds),
    supabase
      .from("marketplace_listings")
      .select(
        "id, connection_id, inventory_item_id, status, external_listing_id, metadata"
      )
      .eq("business_id", businessId)
      .in("inventory_item_id", invIds)
      .in("connection_id", connIds),
    // All active listings for these items across every connected account, so
    // shared stock is not allocated twice across marketplaces.
    supabase
      .from("marketplace_listings")
      .select(
        "id, connection_id, inventory_item_id, quantity, status, external_listing_id"
      )
      .eq("business_id", businessId)
      .in("inventory_item_id", invIds)
      .eq("status", "active"),
  ]);
  const activeListingsByItem = new Map<
    string,
    Array<{ id: string; connection_id: string; quantity: number }>
  >();
  for (const row of activeItemRows ?? []) {
    const id = String(row.inventory_item_id ?? "");
    if (!id) continue;
    const list = activeListingsByItem.get(id) ?? [];
    list.push({
      id: String(row.id),
      connection_id: String(row.connection_id),
      quantity: Math.max(0, Math.floor(Number(row.quantity ?? 0) || 0)),
    });
    activeListingsByItem.set(id, list);
  }
  const batchAllocatedByItem = new Map<string, number>();

  const invMap = new Map((invRows ?? []).map((r) => [r.id, r]));
  const connMap = new Map((connRows ?? []).map((c) => [c.id, c]));
  // Prefer active/publishing rows with external IDs if duplicate DB rows exist
  const existingMap = new Map<
    string,
    NonNullable<typeof existingRows>[number]
  >();
  for (const row of existingRows ?? []) {
    const key = `${row.connection_id}:${row.inventory_item_id}`;
    const prev = existingMap.get(key);
    if (!prev) {
      existingMap.set(key, row);
      continue;
    }
    const rank = (r: NonNullable<typeof existingRows>[number]) =>
      (r.status === "active" ? 100 : r.status === "publishing" ? 80 : 10) +
      (r.external_listing_id ? 20 : 0);
    if (rank(row) > rank(prev)) {
      existingMap.set(key, row);
    }
  }

  // Cache remaining listing limits per connection in this batch
  const remainingByConn = new Map<string, number | null>();
  for (const conn of connRows ?? []) {
    const limitStatus = await getConnectionListingLimitStatus(
      supabase,
      businessId,
      conn as Pick<
        MarketplaceConnectionRecord,
        "id" | "provider" | "region" | "settings" | "account_identifier" | "shop_domain"
      >
    );
    remainingByConn.set(conn.id, limitStatus.effectiveRemaining);
  }

  const results: StudioPublishItemOutcome[] = [];
  const processedKeys = new Set<string>();

  for (const entry of parsed.data.items) {
    const inv = invMap.get(entry.inventoryItemId);
    const conn = connMap.get(entry.connectionId);

    if (!inv) {
      results.push({
        inventoryItemId: entry.inventoryItemId,
        connectionId: entry.connectionId,
        provider: conn?.provider ?? "unknown",
        cardName: "Unknown Card",
        sku: "",
        status: "failed",
        error: "Inventory item not found.",
        retryable: false,
      });
      continue;
    }

    if (!conn) {
      results.push({
        inventoryItemId: entry.inventoryItemId,
        connectionId: entry.connectionId,
        provider: "unknown",
        cardName: inv.card_name,
        sku: inv.sku,
        status: "failed",
        error: "Marketplace connection not found.",
        retryable: false,
      });
      continue;
    }

    // Authoritative inventory quantity check
    const available = Math.max(
      0,
      Number(inv.quantity ?? 0) - Number(inv.reserved_quantity ?? 0)
    );
    if (available <= 0 || entry.quantity > available) {
      results.push({
        inventoryItemId: entry.inventoryItemId,
        connectionId: entry.connectionId,
        provider: conn.provider,
        cardName: inv.card_name,
        sku: inv.sku,
        status: "failed",
        error:
          available <= 0
            ? "No available stock left in inventory."
            : `Requested qty (${entry.quantity}) exceeds available stock (${available}).`,
        retryable: false,
      });
      continue;
    }

    // Duplicate prevention: never double-publish an already active, publishing,
    // or already-processed (in this batch) inventory item/account pair.
    const dupKey = `${conn.id}:${inv.id}`;
    if (processedKeys.has(dupKey)) {
      const prev = existingMap.get(dupKey);
      results.push({
        inventoryItemId: inv.id,
        connectionId: conn.id,
        provider: conn.provider,
        cardName: inv.card_name,
        sku: inv.sku,
        status: "skipped_duplicate",
        listingId: prev?.id ?? null,
        externalListingId: prev?.external_listing_id ?? null,
        error: "Duplicate publish request in this batch skipped.",
        retryable: false,
      });
      continue;
    }
    processedKeys.add(dupKey);
    const existing = existingMap.get(dupKey);
    const allowAdditionalListing = entry.allowAdditionalListing === true;
    if (
      existing &&
      (existing.status === "active" || existing.status === "publishing")
    ) {
      if (!allowAdditionalListing) {
        results.push({
          inventoryItemId: inv.id,
          connectionId: conn.id,
          provider: conn.provider,
          cardName: inv.card_name,
          sku: inv.sku,
          status: "skipped_duplicate",
          listingId: existing.id,
          externalListingId: existing.external_listing_id,
          error: "Already live on this marketplace (duplicate prevented).",
          retryable: false,
        });
        continue;
      }
      if (existing.status === "publishing") {
        results.push({
          inventoryItemId: inv.id,
          connectionId: conn.id,
          provider: conn.provider,
          cardName: inv.card_name,
          sku: inv.sku,
          status: "failed",
          error:
            "A publish request for this listing is already in progress. Wait and retry.",
          retryable: true,
        });
        continue;
      }
    }

    // Shared-stock guard for live listings: do not advertise stock that is
    // already allocated to other active listings for this inventory item.
    const isLivePublish =
      parsed.data.mode === "publish" && conn.status === "connected";
    if (isLivePublish) {
      const activeForItem = activeListingsByItem.get(inv.id) ?? [];
      const allocatedToOthers = activeForItem
        .filter((row) =>
          allowAdditionalListing ? true : row.connection_id !== conn.id
        )
        .reduce((sum, row) => sum + row.quantity, 0);
      const batchAllocated = batchAllocatedByItem.get(inv.id) ?? 0;
      const unallocated = Math.max(
        0,
        available - allocatedToOthers - batchAllocated
      );
      if (entry.quantity > unallocated) {
        results.push({
          inventoryItemId: inv.id,
          connectionId: conn.id,
          provider: conn.provider,
          cardName: inv.card_name,
          sku: inv.sku,
          status: "failed",
          error:
            unallocated <= 0
              ? `All ${available} available unit${available === 1 ? " is" : "s are"} already advertised by active listings. Reduce an existing listing quantity or add stock before publishing another listing.`
              : `Requested qty (${entry.quantity}) exceeds unallocated stock (${unallocated}). Other active listings already advertise ${allocatedToOthers + batchAllocated} of ${available} available.`,
          retryable: false,
        });
        continue;
      }
    }

    // Enforce listing limits
    const rem = remainingByConn.get(conn.id);
    if (rem !== null && rem !== undefined && rem <= 0) {
      const limitStatus = await getConnectionListingLimitStatus(
        supabase,
        businessId,
        conn as Pick<
          MarketplaceConnectionRecord,
          "id" | "provider" | "region" | "settings" | "account_identifier" | "shop_domain"
        >
      );
      results.push({
        inventoryItemId: inv.id,
        connectionId: conn.id,
        provider: conn.provider,
        cardName: inv.card_name,
        sku: inv.sku,
        status: "failed",
        error: getListingLimitBlockMessage(
          limitStatus,
          conn.provider.toUpperCase()
        ),
        retryable: false,
      });
      continue;
    }

    // Persist the chosen listing_price onto the inventory item so marketplace workflows read it
    if (Number(inv.listing_price ?? 0) !== entry.listingPrice) {
      await supabase
        .from("inventory_items")
        .update({ listing_price: entry.listingPrice })
        .eq("id", inv.id)
        .eq("business_id", businessId);
    }

    const catRef = Array.isArray(inv.card_catalog)
      ? inv.card_catalog[0]
      : inv.card_catalog;
    const resolvedImage = inv.image_url ?? catRef?.image_url ?? null;
    const currency = inv.currency || tenant.activeBusiness.base_currency || "USD";

    // Upsert/create local marketplace_listings row idempotently. When the
    // user explicitly confirms an additional listing, keep the existing active
    // row intact and stage a separate new listing row.
    const creatingAdditional =
      allowAdditionalListing && existing?.status === "active";
    let listingId: string | null = creatingAdditional
      ? null
      : existing?.id ?? null;
    const previousMeta =
      existing && existing.metadata && typeof existing.metadata === "object"
        ? (existing.metadata as Record<string, unknown>)
        : {};
    const nextMeta = {
      ...previousMeta,
      ...(entry.templateId ? { listingTemplateId: entry.templateId } : {}),
      ...(entry.templateName
        ? { listingTemplateName: entry.templateName }
        : {}),
      ...(entry.description
        ? { listingDescription: entry.description.slice(0, 5000) }
        : {}),
      ...(entry.itemSpecifics && entry.itemSpecifics.length > 0
        ? { listingItemSpecifics: entry.itemSpecifics }
        : {}),
      ...(entry.collections && entry.collections.length > 0
        ? { listingCollections: entry.collections }
        : {}),
      ...(creatingAdditional
        ? {
            additionalListingConfirmed: true,
            additionalListingOf: existing?.id ?? null,
            additionalListingConfirmedAt: new Date().toISOString(),
          }
        : {}),
    };

    if (listingId) {
      await supabase
        .from("marketplace_listings")
        .update({
          title: entry.title,
          listing_price: entry.listingPrice,
          quantity: entry.quantity,
          currency,
          last_error: null,
          metadata: nextMeta,
        })
        .eq("id", listingId)
        .eq("business_id", businessId);
    } else {
      const { data: created, error: createErr } = await supabase
        .from("marketplace_listings")
        .insert({
          business_id: businessId,
          connection_id: conn.id,
          inventory_item_id: inv.id,
          sku: inv.sku,
          title: entry.title,
          listing_price: entry.listingPrice,
          currency,
          quantity: entry.quantity,
          status: "draft",
          metadata: nextMeta,
        })
        .select("id, connection_id, inventory_item_id, status, external_listing_id, metadata")
        .single();

      if (createErr || !created) {
        results.push({
          inventoryItemId: inv.id,
          connectionId: conn.id,
          provider: conn.provider,
          cardName: inv.card_name,
          sku: inv.sku,
          status: "failed",
          error: createErr?.message || "Failed to stage listing row.",
          retryable: true,
        });
        continue;
      }
      listingId = created.id;
      existingMap.set(dupKey, created);
    }

    // Draft-only mode OR CSV-only/disconnected marketplace: stage draft cleanly
    const isDirectConnected =
      parsed.data.mode === "publish" &&
      conn.status === "connected" &&
      ["ebay", "shopify", "square", "whatnot", "wix", "woocommerce"].includes(
        conn.provider
      );

    if (!isDirectConnected) {
      if (inv.listing_status === "unlisted") {
        await supabase
          .from("inventory_items")
          .update({ listing_status: "draft" })
          .eq("id", inv.id)
          .eq("business_id", businessId);
      }
      if (rem !== null && rem !== undefined) {
        remainingByConn.set(conn.id, rem - 1);
      }
      results.push({
        inventoryItemId: inv.id,
        connectionId: conn.id,
        provider: conn.provider,
        cardName: inv.card_name,
        sku: inv.sku,
        status: "draft_created",
        listingId,
        error: null,
        retryable: false,
      });
      continue;
    }

    // Live API publish using existing provider workflow
    try {
      let ok = false;
      let extId: string | null = null;
      let errMsg: string | null = null;

      if (conn.provider === "ebay") {
        const invForPublish: InventoryItemForPublish = {
          id: inv.id,
          sku: inv.sku,
          card_name: inv.card_name,
          game_slug: inv.game_slug,
          set_name: inv.set_name,
          card_number: inv.card_number,
          rarity: inv.rarity,
          finish: inv.finish,
          condition: inv.condition,
          language: inv.language,
          quantity: Number(inv.quantity ?? entry.quantity),
          reserved_quantity: Number(inv.reserved_quantity ?? 0),
          listing_price: entry.listingPrice,
          estimated_market_value:
            inv.estimated_market_value !== null
              ? Number(inv.estimated_market_value)
              : null,
          currency,
          image_url: resolvedImage,
        };
        const hasTemplateContent = Boolean(
          entry.description ||
            entry.descriptionHtml ||
            entry.categoryHint ||
            entry.itemSpecifics?.length ||
            entry.conditionDescription ||
            entry.shippingPolicyId ||
            entry.returnPolicyId ||
            entry.paymentPolicyId
        );
        const out = await publishSingleEbayListingRow(supabase, {
          businessId,
          connection: conn as MarketplaceConnectionRecord,
          listing: {
            id: listingId!,
            sku: inv.sku,
            title: entry.title.slice(0, 80),
            listing_price: entry.listingPrice,
            currency,
            quantity: entry.quantity,
            external_offer_id: null,
            external_listing_id: null,
            marketplace_id: null,
          },
          inventoryItem: invForPublish,
          ...(hasTemplateContent
            ? {
                contentOverride: {
                  title: entry.title.slice(0, 80),
                  descriptionHtml: entry.descriptionHtml,
                  description: entry.description,
                  categoryId: entry.categoryHint,
                  itemSpecifics: entry.itemSpecifics,
                  conditionDescription: entry.conditionDescription,
                  shippingPolicyId: entry.shippingPolicyId,
                  returnPolicyId: entry.returnPolicyId,
                  paymentPolicyId: entry.paymentPolicyId,
                },
              }
            : {}),
        });
        ok = out.ok;
        extId = out.listingId ?? out.offerId ?? null;
        errMsg = out.error ?? null;
      } else if (conn.provider === "shopify") {
        const out = await publishInventoryItemToShopify(
          supabase,
          businessId,
          conn.id,
          inv.id,
          {
            status: entry.productStatus === "draft" ? "DRAFT" : "ACTIVE",
            overridePrice: entry.listingPrice,
            existingListingId: listingId,
            allowAdditionalListing: creatingAdditional,
            contentOverride: {
              title: entry.title,
              descriptionHtml: entry.descriptionHtml,
              description: entry.description,
              seoTitle: entry.seoTitle,
              seoDescription: entry.seoDescription,
              productType: entry.productType,
              vendor: entry.vendor,
              tags: entry.tags,
            },
          }
        );
        ok = out.ok;
        extId = out.shopifyProductId ?? null;
        if (out.listingId) {
          listingId = out.listingId;
        }
        errMsg = out.error ?? null;
      } else if (conn.provider === "square") {
        const card: DeckLedgerCardForSquare = {
          id: inv.id,
          sku: inv.sku,
          card_name: inv.card_name,
          game_slug: inv.game_slug,
          set_name: inv.set_name,
          card_number: inv.card_number,
          rarity: inv.rarity,
          finish: inv.finish,
          condition: inv.condition,
          language: inv.language,
          quantity: entry.quantity,
          reserved_quantity: Number(inv.reserved_quantity ?? 0),
          listing_price: entry.listingPrice,
          estimated_market_value:
            inv.estimated_market_value !== null
              ? Number(inv.estimated_market_value)
              : null,
          currency,
          image_url: resolvedImage,
        };
        const out = await publishInventoryItemsToSquare(supabase, {
          businessId,
          connection: conn as MarketplaceConnectionRecord,
          items: [card],
        });
        const first = out.results?.[0];
        ok = first?.status === "active";
        extId = first?.catalogItemId ?? first?.variationId ?? null;
        errMsg = first?.error ?? null;
      } else if (conn.provider === "whatnot") {
        const card: DeckLedgerCardForWhatnot = {
          id: inv.id,
          sku: inv.sku,
          card_name: inv.card_name,
          game_slug: inv.game_slug,
          set_name: inv.set_name,
          card_number: inv.card_number,
          rarity: inv.rarity,
          finish: inv.finish,
          condition: inv.condition,
          language: inv.language,
          quantity: entry.quantity,
          reserved_quantity: Number(inv.reserved_quantity ?? 0),
          listing_price: entry.listingPrice,
          estimated_market_value:
            inv.estimated_market_value !== null
              ? Number(inv.estimated_market_value)
              : null,
          currency,
          image_url: resolvedImage,
        };
        const out = await publishInventoryItemsToWhatnot(supabase, {
          businessId,
          connection: conn as MarketplaceConnectionRecord,
          items: [card],
        });
        const first = out.results?.[0];
        ok = first?.status === "active";
        extId = first?.productId ?? null;
        errMsg = first?.error ?? null;
      } else if (conn.provider === "wix") {
        const card: DeckLedgerCardForWix = {
          id: inv.id,
          sku: inv.sku,
          card_name: inv.card_name,
          game_slug: inv.game_slug,
          set_name: inv.set_name,
          card_number: inv.card_number,
          rarity: inv.rarity,
          finish: inv.finish,
          condition: inv.condition,
          language: inv.language,
          quantity: entry.quantity,
          reserved_quantity: Number(inv.reserved_quantity ?? 0),
          listing_price: entry.listingPrice,
          estimated_market_value:
            inv.estimated_market_value !== null
              ? Number(inv.estimated_market_value)
              : null,
          currency,
          image_url: resolvedImage,
        };
        const out = await publishInventoryItemsToWix(supabase, {
          businessId,
          connection: conn as MarketplaceConnectionRecord,
          items: [card],
        });
        const first = out.results?.[0];
        ok = first?.status === "active";
        extId = first?.productId ?? null;
        errMsg = first?.error ?? null;
      } else if (conn.provider === "woocommerce") {
        const card: DeckLedgerCardForWooCommerce = {
          id: inv.id,
          sku: inv.sku,
          card_name: inv.card_name,
          game_slug: inv.game_slug,
          set_name: inv.set_name,
          card_number: inv.card_number,
          rarity: inv.rarity,
          finish: inv.finish,
          condition: inv.condition,
          language: inv.language,
          quantity: entry.quantity,
          reserved_quantity: Number(inv.reserved_quantity ?? 0),
          listing_price: entry.listingPrice,
          estimated_market_value:
            inv.estimated_market_value !== null
              ? Number(inv.estimated_market_value)
              : null,
          currency,
          image_url: resolvedImage,
        };
        const out = await publishInventoryItemsToWooCommerce(supabase, {
          businessId,
          connection: conn as MarketplaceConnectionRecord,
          items: [card],
        });
        const first = out.results?.[0];
        ok = first?.status === "active";
        extId = first?.productId ?? null;
        errMsg = first?.error ?? null;
      }

      if (ok) {
        // Shopify workflow already persisted canonical external_product_id,
        // external_variant_id, and metadata.shopifyInventoryItemId onto listingId.
        if (conn.provider !== "shopify") {
          await supabase
            .from("marketplace_listings")
            .update({
              status: "active",
              external_listing_id: extId,
              last_synced_at: new Date().toISOString(),
              last_error: null,
            })
            .eq("id", listingId)
            .eq("business_id", businessId);
        }

        await supabase
          .from("inventory_items")
          .update({ listing_status: "listed" })
          .eq("id", inv.id)
          .eq("business_id", businessId);

        if (rem !== null && rem !== undefined) {
          remainingByConn.set(conn.id, rem - 1);
        }
        batchAllocatedByItem.set(
          inv.id,
          (batchAllocatedByItem.get(inv.id) ?? 0) + entry.quantity
        );
        activeListingsByItem.set(inv.id, [
          ...(activeListingsByItem.get(inv.id) ?? []),
          {
            id: String(listingId ?? ""),
            connection_id: conn.id,
            quantity: entry.quantity,
          },
        ]);

        results.push({
          inventoryItemId: inv.id,
          connectionId: conn.id,
          provider: conn.provider,
          cardName: inv.card_name,
          sku: inv.sku,
          status: "published",
          listingId,
          externalListingId: extId,
          error: null,
          retryable: false,
        });
      } else {
        await supabase
          .from("marketplace_listings")
          .update({
            status: "error",
            last_error: errMsg || "Marketplace API rejected listing.",
          })
          .eq("id", listingId)
          .eq("business_id", businessId);

        results.push({
          inventoryItemId: inv.id,
          connectionId: conn.id,
          provider: conn.provider,
          cardName: inv.card_name,
          sku: inv.sku,
          status: "failed",
          listingId,
          error: errMsg || "Marketplace publish failed.",
          retryable: true,
        });
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Unexpected marketplace error.";
      await supabase
        .from("marketplace_listings")
        .update({ status: "error", last_error: msg })
        .eq("id", listingId)
        .eq("business_id", businessId);

      results.push({
        inventoryItemId: inv.id,
        connectionId: conn.id,
        provider: conn.provider,
        cardName: inv.card_name,
        sku: inv.sku,
        status: "failed",
        listingId,
        error: msg,
        retryable: true,
      });
    }
  }

  return NextResponse.json({
    results,
    summary: {
      total: results.length,
      published: results.filter((r) => r.status === "published").length,
      drafts: results.filter((r) => r.status === "draft_created").length,
      skippedDuplicates: results.filter((r) => r.status === "skipped_duplicate")
        .length,
      failed: results.filter((r) => r.status === "failed").length,
    },
  });
}
