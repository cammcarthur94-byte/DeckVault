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
  withdrawSingleEbayListingRow,
  type InventoryItemForPublish,
} from "@/lib/marketplaces/ebay-workflows";
import { publishInventoryItemToShopify } from "@/lib/marketplaces/shopify-workflows";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";

const patchListingSchema = z.object({
  title: z.string().trim().min(3).max(80).optional(),
  listing_price: z.number().min(0).optional(),
  quantity: z.number().int().min(0).max(10000).optional(),
  action: z.enum(["update", "publish", "end"]).default("update"),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ listingId: string }> }
) {
  const { listingId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = patchListingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid listing update." }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const rate =
    parsed.data.action === "publish"
      ? await enforceRateLimit(request, supabase, {
          scope: "publish",
          businessId: tenant.activeBusiness.id,
          userId: tenant.user?.id ?? null,
        })
      : { blocked: null, headers: {}, requestId: "" };
  if (rate.blocked) return rate.blocked;

  const { data: listing } = await supabase
    .from("marketplace_listings")
    .select(
      "*, connection:marketplace_connections(*), inventory_item:inventory_items(id, sku, card_name, game_slug, set_name, card_number, rarity, finish, condition, language, quantity, reserved_quantity, listing_price, estimated_market_value, currency, image_url, card_catalog:card_catalog(image_url))"
    )
    .eq("id", listingId)
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (!listing) {
    return NextResponse.json({ error: "Listing not found." }, { status: 404 });
  }

  const inv = Array.isArray(listing.inventory_item)
    ? listing.inventory_item[0]
    : listing.inventory_item;
  const conn = Array.isArray(listing.connection)
    ? listing.connection[0]
    : listing.connection;

  const available = inv
    ? Math.max(0, Number(inv.quantity) - Number(inv.reserved_quantity))
    : 0;

  if (parsed.data.quantity !== undefined && parsed.data.quantity > available) {
    return NextResponse.json(
      {
        error: `Listing quantity (${parsed.data.quantity}) exceeds available inventory (${available}).`,
      },
      { status: 409 }
    );
  }

  if (parsed.data.action === "publish") {
    if (!conn || conn.status !== "connected") {
      return NextResponse.json(
        {
          error:
            conn?.status === "csv_only"
              ? `${conn.provider.toUpperCase()} uses the approved CSV export workflow. Use Export Marketplace CSV to publish.`
              : `Marketplace "${conn?.provider ?? "unknown"}" is not OAuth-connected yet. Connect it in Marketplaces or use Export Marketplace CSV.`,
        },
        { status: 400 }
      );
    }

    const effectivePrice =
      parsed.data.listing_price ?? Number(listing.listing_price);
    if (effectivePrice <= 0) {
      return NextResponse.json(
        { error: "Set a listing price greater than $0.00 before publishing." },
        { status: 400 }
      );
    }

    // Honest policy verification for eBay Sell Inventory/Offer API
    if (conn.provider === "ebay") {
      const policies = (conn.policies ?? {}) as Record<string, string | undefined>;
      if (
        !policies.shippingPolicyId ||
        !policies.returnPolicyId ||
        !policies.paymentPolicyId
      ) {
        return NextResponse.json(
          {
            error:
              "Configure your eBay Shipping, Return, and Payment Policy IDs in Marketplaces before direct publishing.",
          },
          { status: 400 }
        );
      }
    }

    const wasAlreadyActive = listing.status === "active";
    if (!wasAlreadyActive) {
      const limitStatus = await getConnectionListingLimitStatus(
        supabase,
        tenant.activeBusiness.id,
        conn as Pick<
          MarketplaceConnectionRecord,
          "id" | "provider" | "region" | "settings" | "account_identifier" | "shop_domain"
        >
      );
      if (limitStatus.effectiveRemaining !== null && limitStatus.effectiveRemaining <= 0) {
        return NextResponse.json(
          {
            error: `${getListingLimitBlockMessage(limitStatus)} Modify your listing limits to continue.`,
            limitExceeded: true,
            limitStatus,
          },
          { status: 429 }
        );
      }
    }

    const nowIso = new Date().toISOString();
    let externalOfferId: string | null = listing.external_offer_id ?? null;
    let externalListingId: string | null = listing.external_listing_id ?? null;
    let resolvedMarketplaceId: string | null = listing.marketplace_id ?? null;

    // Actually publish via eBay Sell Inventory API for connected eBay accounts
    if (conn.provider === "ebay") {
      const catalogRef = Array.isArray(inv?.card_catalog)
        ? inv.card_catalog[0]
        : inv?.card_catalog;
      const invForPublish: InventoryItemForPublish | null = inv
        ? {
            id: inv.id,
            sku: inv.sku ?? listing.sku,
            card_name: inv.card_name ?? listing.title,
            game_slug: inv.game_slug ?? "pokemon",
            set_name: inv.set_name ?? null,
            card_number: inv.card_number ?? null,
            rarity: inv.rarity ?? null,
            finish: inv.finish ?? null,
            condition: inv.condition ?? "near_mint",
            language: inv.language ?? "en",
            quantity: Number(inv.quantity ?? listing.quantity),
            reserved_quantity: Number(inv.reserved_quantity ?? 0),
            listing_price:
              inv.listing_price !== null && inv.listing_price !== undefined
                ? Number(inv.listing_price)
                : Number(listing.listing_price),
            estimated_market_value:
              inv.estimated_market_value !== null &&
              inv.estimated_market_value !== undefined
                ? Number(inv.estimated_market_value)
                : null,
            currency: inv.currency ?? listing.currency ?? "USD",
            image_url: inv.image_url ?? catalogRef?.image_url ?? null,
          }
        : null;

      const ebayPub = await publishSingleEbayListingRow(supabase, {
        businessId: tenant.activeBusiness.id,
        connection: conn as MarketplaceConnectionRecord,
        listing: {
          id: listing.id,
          sku: listing.sku,
          title: parsed.data.title ?? listing.title,
          listing_price: effectivePrice,
          currency: listing.currency ?? "USD",
          quantity: parsed.data.quantity ?? listing.quantity,
          marketplace_id: listing.marketplace_id ?? null,
          external_offer_id: listing.external_offer_id ?? null,
          external_listing_id: listing.external_listing_id ?? null,
          selling_profile_id: listing.selling_profile_id ?? null,
        },
        inventoryItem: invForPublish,
      });

      if (!ebayPub.ok) {
        await supabase
          .from("marketplace_listings")
          .update({
            status: "error",
            ...(ebayPub.offerId ? { external_offer_id: ebayPub.offerId } : {}),
            last_error: ebayPub.error || "Failed to publish listing to eBay.",
            last_synced_at: nowIso,
          })
          .eq("id", listingId);

        return NextResponse.json(
          { error: ebayPub.error || "Failed to publish listing to eBay." },
          { status: 400 }
        );
      }

      externalOfferId = ebayPub.offerId ?? externalOfferId;
      externalListingId = ebayPub.listingId ?? externalListingId;
      resolvedMarketplaceId = ebayPub.marketplaceId ?? resolvedMarketplaceId;
    }

    // Publish or update the real Shopify product instead of only flipping the
    // local row to active.
    if (conn.provider === "shopify") {
      if (!inv) {
        return NextResponse.json(
          { error: "Inventory item is missing for this Shopify listing." },
          { status: 400 }
        );
      }
      const shopifyPub = await publishInventoryItemToShopify(
        supabase,
        tenant.activeBusiness.id,
        conn.id,
        inv.id,
        {
          status: "ACTIVE",
          overridePrice: effectivePrice,
          existingListingId: listing.id,
        }
      );
      if (!shopifyPub.ok) {
        await supabase
          .from("marketplace_listings")
          .update({
            status: "error",
            last_error:
              shopifyPub.error || "Failed to publish listing to Shopify.",
            last_synced_at: nowIso,
          })
          .eq("id", listingId);
        return NextResponse.json(
          {
            error:
              shopifyPub.error || "Failed to publish listing to Shopify.",
          },
          { status: 400 }
        );
      }
      externalListingId = shopifyPub.shopifyProductId ?? externalListingId;
      resolvedMarketplaceId = "SHOPIFY";
    }

    const { data: updated, error } = await supabase
      .from("marketplace_listings")
      .update({
        status: "active",
        ...(externalOfferId ? { external_offer_id: externalOfferId } : {}),
        ...(externalListingId ? { external_listing_id: externalListingId } : {}),
        ...(resolvedMarketplaceId ? { marketplace_id: resolvedMarketplaceId } : {}),
        last_synced_at: nowIso,
        last_error: null,
      })
      .eq("id", listingId)
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (!wasAlreadyActive) {
      await supabase.from("marketplace_sync_logs").insert({
        business_id: tenant.activeBusiness.id,
        connection_id: conn.id,
        provider: conn.provider,
        sync_type: "listings",
        status: "completed",
        items_processed: 1,
        items_failed: 0,
        details: { kind: "listing_publish", listingId },
        completed_at: nowIso,
      });
    }

    if (inv) {
      await supabase
        .from("inventory_items")
        .update({ listing_status: "listed" })
        .eq("id", inv.id);
    }

    return NextResponse.json({ listing: updated });
  }

  if (parsed.data.action === "end") {
    if (
      conn?.provider === "ebay" &&
      conn.status === "connected" &&
      listing.external_offer_id
    ) {
      const withdrawRes = await withdrawSingleEbayListingRow(supabase, {
        businessId: tenant.activeBusiness.id,
        connection: conn as MarketplaceConnectionRecord,
        offerId: listing.external_offer_id,
        marketplaceId: listing.marketplace_id ?? null,
      });
      if (!withdrawRes.ok) {
        await supabase
          .from("marketplace_listings")
          .update({
            last_error: withdrawRes.error || "Failed to end listing on eBay.",
            last_synced_at: new Date().toISOString(),
          })
          .eq("id", listingId);
        return NextResponse.json(
          { error: withdrawRes.error || "Failed to end listing on eBay." },
          { status: 400 }
        );
      }
    }

    const { data: updated, error } = await supabase
      .from("marketplace_listings")
      .update({
        status: "ended",
        last_synced_at: new Date().toISOString(),
        last_error: null,
      })
      .eq("id", listingId)
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ listing: updated });
  }

  const updates: Record<string, unknown> = {};
  if (parsed.data.title !== undefined) updates.title = parsed.data.title;
  if (parsed.data.listing_price !== undefined)
    updates.listing_price = parsed.data.listing_price;
  if (parsed.data.quantity !== undefined) updates.quantity = parsed.data.quantity;

  const { data: updated, error } = await supabase
    .from("marketplace_listings")
    .update(updates)
    .eq("id", listingId)
    .eq("business_id", tenant.activeBusiness.id)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ listing: updated });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ listingId: string }> }
) {
  const { listingId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { error } = await supabase
    .from("marketplace_listings")
    .delete()
    .eq("id", listingId)
    .eq("business_id", tenant.activeBusiness.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ deleted: true });
}
