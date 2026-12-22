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

const studioPublishItemSchema = z.object({
  inventoryItemId: z.string().uuid(),
  connectionId: z.string().uuid(),
  title: z.string().trim().min(2).max(255),
  listingPrice: z.number().positive("Listing price must be greater than $0.00"),
  quantity: z.number().int().min(1).max(10000),
  templateName: z.string().trim().max(160).optional(),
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
  const invIds = Array.from(
    new Set(parsed.data.items.map((i) => i.inventoryItemId))
  );
  const connIds = Array.from(
    new Set(parsed.data.items.map((i) => i.connectionId))
  );

  const [{ data: invRows }, { data: connRows }, { data: existingRows }] =
    await Promise.all([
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
    ]);

  const invMap = new Map((invRows ?? []).map((r) => [r.id, r]));
  const connMap = new Map((connRows ?? []).map((c) => [c.id, c]));
  const existingMap = new Map(
    (existingRows ?? []).map((l) => [`${l.connection_id}:${l.inventory_item_id}`, l])
  );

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

    // Duplicate prevention: never double-publish an already active listing on retry
    const dupKey = `${conn.id}:${inv.id}`;
    const existing = existingMap.get(dupKey);
    if (existing && existing.status === "active") {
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

    // Upsert/create local marketplace_listings row idempotently
    let listingId: string | null = existing?.id ?? null;
    const previousMeta =
      existing && existing.metadata && typeof existing.metadata === "object"
        ? (existing.metadata as Record<string, unknown>)
        : {};
    const nextMeta = entry.templateName
      ? { ...previousMeta, listingTemplateName: entry.templateName }
      : previousMeta;

    if (listingId) {
      await supabase
        .from("marketplace_listings")
        .update({
          title: entry.title,
          listing_price: entry.listingPrice,
          quantity: entry.quantity,
          currency,
          last_error: null,
          ...(entry.templateName ? { metadata: nextMeta } : {}),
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
        .select("id")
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
            status: "ACTIVE",
            overridePrice: entry.listingPrice,
          }
        );
        ok = out.ok;
        extId = out.shopifyProductId ?? null;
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

        await supabase
          .from("inventory_items")
          .update({ listing_status: "listed" })
          .eq("id", inv.id)
          .eq("business_id", businessId);

        if (rem !== null && rem !== undefined) {
          remainingByConn.set(conn.id, rem - 1);
        }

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
