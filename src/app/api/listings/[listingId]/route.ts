import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  getConnectionListingLimitStatus,
  getListingLimitBlockMessage,
} from "@/lib/marketplaces/listing-limits";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import {
  SUPPORTED_LISTING_PROVIDERS,
  archiveRemoteListing,
  hasRemoteListingReference,
  publishRemoteListing,
  updateRemoteListing,
  type ListingInventoryItem,
  type RemoteListingResult,
} from "@/lib/marketplaces/listing-management";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";

const patchListingSchema = z.object({
  title: z.string().trim().min(3).max(80).optional(),
  listing_price: z.number().min(0).optional(),
  quantity: z.number().int().min(0).max(10000).optional(),
  action: z.enum(["update", "publish", "end"]).default("update"),
  allow_republish: z.boolean().optional(),
});

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function remoteFailureStatus(result: RemoteListingResult): number {
  return result.unsupported ? 409 : 502;
}

async function recordListingError(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  businessId: string,
  listingId: string,
  errorMessage: string,
  extra: Record<string, unknown> = {}
) {
  if (!supabase) return;
  await supabase
    .from("marketplace_listings")
    .update({
      ...(extra.status ? { status: extra.status } : {}),
      ...(extra.external_listing_id
        ? { external_listing_id: extra.external_listing_id }
        : {}),
      ...(extra.external_offer_id
        ? { external_offer_id: extra.external_offer_id }
        : {}),
      ...(extra.marketplace_id ? { marketplace_id: extra.marketplace_id } : {}),
      ...(extra.status === "error" ? { last_synced_at: new Date().toISOString() } : {}),
      last_error: errorMessage,
    })
    .eq("id", listingId)
    .eq("business_id", businessId);
}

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

  const businessId = tenant.activeBusiness.id;
  const rate =
    parsed.data.action === "publish"
      ? await enforceRateLimit(request, supabase, {
          scope: "publish",
          businessId,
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
    .eq("business_id", businessId)
    .maybeSingle();

  if (!listing) {
    return NextResponse.json({ error: "Listing not found." }, { status: 404 });
  }

  const listingRow = listing as Record<string, unknown>;
  const inv = Array.isArray(listing.inventory_item)
    ? listing.inventory_item[0]
    : listing.inventory_item;
  const conn = Array.isArray(listing.connection)
    ? listing.connection[0]
    : listing.connection;
  const invRecord = inv ? (inv as Record<string, unknown>) : null;
  const catalogRaw = invRecord?.card_catalog;
  const catalogRef = Array.isArray(catalogRaw) ? catalogRaw[0] : catalogRaw;
  const resolvedImage =
    asString(invRecord?.image_url) ||
    asString((catalogRef as Record<string, unknown> | null)?.image_url);
  const inventoryItem: ListingInventoryItem | null = invRecord
    ? ({
        ...invRecord,
        image_url: resolvedImage,
      } as unknown as ListingInventoryItem)
    : null;

  const available = invRecord
    ? Math.max(
        0,
        Number(invRecord.quantity ?? 0) - Number(invRecord.reserved_quantity ?? 0)
      )
    : 0;

  if (parsed.data.quantity !== undefined && parsed.data.quantity > available) {
    return NextResponse.json(
      {
        error: `Listing quantity (${parsed.data.quantity}) exceeds available inventory (${available}).`,
      },
      { status: 409 }
    );
  }

  const connection = conn as MarketplaceConnectionRecord | null;

  if (parsed.data.action === "publish") {
    if (!connection || connection.status !== "connected") {
      return NextResponse.json(
        {
          error:
            connection?.status === "csv_only"
              ? `${connection.provider.toUpperCase()} uses the approved CSV export workflow. Use Export Marketplace CSV to publish.`
              : `Marketplace "${connection?.provider ?? "unknown"}" is not OAuth-connected yet. Connect it in Marketplaces or use Export Marketplace CSV.`,
        },
        { status: 400 }
      );
    }
    if (!SUPPORTED_LISTING_PROVIDERS.has(connection.provider)) {
      return NextResponse.json(
        {
          error: `Direct marketplace publishing is not supported for ${connection.provider}. Use CSV export or remove this connection.`,
        },
        { status: 400 }
      );
    }

    const effectivePrice =
      parsed.data.listing_price ?? Number(listing.listing_price);
    if (!Number.isFinite(effectivePrice) || effectivePrice <= 0) {
      return NextResponse.json(
        { error: "Set a listing price greater than $0.00 before publishing." },
        { status: 400 }
      );
    }
    const effectiveTitle = parsed.data.title ?? asString(listing.title) ?? "";
    const effectiveQuantity =
      parsed.data.quantity ?? Number(listing.quantity ?? 0);

    if (connection.provider === "ebay") {
      const policies = (connection.policies ?? {}) as Record<string, string | undefined>;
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

    const currentStatus = asString(listing.status) || "draft";
    if (currentStatus === "publishing") {
      return NextResponse.json(
        { error: "This listing is already being published. Wait for that request to finish." },
        { status: 409 }
      );
    }
    if (currentStatus === "ended") {
      return NextResponse.json(
        { error: "Ended listings cannot be republished. Create a new draft listing instead." },
        { status: 409 }
      );
    }
    const allowRepublish = parsed.data.allow_republish === true;
    if (currentStatus === "active" && !allowRepublish) {
      return NextResponse.json(
        {
          error:
            "This listing is already active. Use update to change it, or set allow_republish to confirm an update republish.",
        },
        { status: 409 }
      );
    }

    const wasAlreadyActive = currentStatus === "active";
    if (!wasAlreadyActive) {
      const limitStatus = await getConnectionListingLimitStatus(
        supabase,
        businessId,
        connection as Pick<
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

    // Claim the local row before calling the marketplace. The conditional
    // status update prevents two concurrent publish requests from both
    // creating remote listings.
    const claimQuery = supabase
      .from("marketplace_listings")
      .update({ status: "publishing", last_error: null })
      .eq("id", listingId)
      .eq("business_id", businessId);
    const claimedQuery = wasAlreadyActive
      ? claimQuery.eq("status", "active")
      : claimQuery.in("status", ["draft", "error"]);
    const { data: claimed, error: claimErr } = await claimedQuery
      .select("id")
      .maybeSingle();
    if (claimErr) {
      return NextResponse.json({ error: claimErr.message }, { status: 500 });
    }
    if (!claimed) {
      return NextResponse.json(
        { error: "Listing changed while publishing. Refresh and try again." },
        { status: 409 }
      );
    }

    let result: RemoteListingResult;
    try {
      result = await publishRemoteListing(supabase, {
        businessId,
        connection,
        listing: listingRow,
        inventoryItem,
        patch: {
          title: effectiveTitle,
          price: effectivePrice,
          quantity: effectiveQuantity,
        },
      });
    } catch (error) {
      result = {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Marketplace publish failed with an unexpected error.",
      };
    }

    if (!result.ok) {
      const errorMessage =
        result.error || `Failed to publish listing to ${connection.provider}.`;
      await recordListingError(supabase, businessId, listingId, errorMessage, {
        status: "error",
        external_listing_id: result.externalListingId,
        external_offer_id: result.externalOfferId,
        marketplace_id: result.marketplaceId,
      });
      return NextResponse.json(
        { error: errorMessage, retryable: true },
        { status: remoteFailureStatus(result) }
      );
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error: updateErr } = await supabase
      .from("marketplace_listings")
      .update({
        title: effectiveTitle,
        listing_price: effectivePrice,
        quantity: effectiveQuantity,
        status: "active",
        ...(result.externalListingId
          ? { external_listing_id: result.externalListingId }
          : {}),
        ...(result.externalOfferId
          ? { external_offer_id: result.externalOfferId }
          : {}),
        ...(result.marketplaceId ? { marketplace_id: result.marketplaceId } : {}),
        last_synced_at: nowIso,
        last_error: null,
      })
      .eq("id", listingId)
      .eq("business_id", businessId)
      .select("*")
      .single();

    if (updateErr || !updated) {
      const message = `${
        connection.provider
      } accepted the publish, but DeckLedger could not save the local result: ${
        updateErr?.message || "No row updated"
      }`;
      await recordListingError(supabase, businessId, listingId, message, {
        status: "error",
        external_listing_id: result.externalListingId,
        external_offer_id: result.externalOfferId,
        marketplace_id: result.marketplaceId,
      });
      return NextResponse.json(
        { error: message, remoteSucceeded: true, retryable: true },
        { status: 500 }
      );
    }

    if (!wasAlreadyActive) {
      await supabase.from("marketplace_sync_logs").insert({
        business_id: businessId,
        connection_id: connection.id,
        provider: connection.provider,
        sync_type: "listings",
        status: "completed",
        items_processed: 1,
        items_failed: 0,
        details: { kind: "listing_publish", listingId },
        completed_at: nowIso,
      });
    }

    if (invRecord?.id) {
      await supabase
        .from("inventory_items")
        .update({ listing_status: "listed" })
        .eq("id", invRecord.id)
        .eq("business_id", businessId);
    }

    return NextResponse.json({ listing: updated });
  }

  if (parsed.data.action === "end") {
    const currentStatus = asString(listing.status) || "draft";
    if (currentStatus === "ended") {
      return NextResponse.json({ listing });
    }
    if (currentStatus === "publishing") {
      return NextResponse.json(
        { error: "This listing is being published. Wait for that request to finish before ending it." },
        { status: 409 }
      );
    }

    const hasRemote = hasRemoteListingReference(listingRow);
    if (!hasRemote) {
      if (currentStatus === "active") {
        return NextResponse.json(
          {
            error:
              "This active listing has no marketplace reference. End it in the marketplace, then reconcile before marking it ended locally.",
          },
          { status: 409 }
        );
      }
      const nowIso = new Date().toISOString();
      const { data: ended, error: endErr } = await supabase
        .from("marketplace_listings")
        .update({
          status: "ended",
          quantity: 0,
          ended_at: nowIso,
          last_synced_at: nowIso,
          last_error: null,
        })
        .eq("id", listingId)
        .eq("business_id", businessId)
        .select("*")
        .single();
      if (endErr) {
        return NextResponse.json({ error: endErr.message }, { status: 500 });
      }
      return NextResponse.json({ listing: ended });
    }

    if (!connection) {
      return NextResponse.json(
        {
          error:
            "Marketplace connection is missing. End the listing in the marketplace, then reconcile before marking it ended locally.",
          manualAction: true,
        },
        { status: 409 }
      );
    }

    let result: RemoteListingResult;
    try {
      result = await archiveRemoteListing(supabase, {
        businessId,
        connection,
        listing: listingRow,
      });
    } catch (error) {
      result = {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Marketplace archive failed with an unexpected error.",
      };
    }

    if (!result.ok) {
      const errorMessage =
        result.error || `${connection.provider} did not confirm the listing archive.`;
      await recordListingError(supabase, businessId, listingId, errorMessage);
      return NextResponse.json(
        {
          error: errorMessage,
          manualAction: result.unsupported === true,
          retryable: !result.unsupported,
        },
        { status: remoteFailureStatus(result) }
      );
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error: endErr } = await supabase
      .from("marketplace_listings")
      .update({
        status: "ended",
        quantity: 0,
        ended_at: nowIso,
        last_synced_at: nowIso,
        last_error: null,
      })
      .eq("id", listingId)
      .eq("business_id", businessId)
      .select("*")
      .single();
    if (endErr) {
      const message = `${connection.provider} archived the listing, but DeckLedger could not save the local result: ${endErr.message}`;
      await recordListingError(supabase, businessId, listingId, message);
      return NextResponse.json(
        { error: message, remoteSucceeded: true, retryable: true },
        { status: 500 }
      );
    }
    return NextResponse.json({ listing: updated });
  }

  // action === "update"
  const currentStatus = asString(listing.status) || "draft";
  if (currentStatus === "ended") {
    return NextResponse.json(
      { error: "Ended listings cannot be edited." },
      { status: 409 }
    );
  }
  if (currentStatus === "publishing") {
    return NextResponse.json(
      { error: "This listing is being published. Wait for that request to finish before editing it." },
      { status: 409 }
    );
  }

  const effectiveTitle = parsed.data.title ?? asString(listing.title) ?? "";
  const existingPrice = Number(listing.listing_price ?? 0);
  const effectivePrice = parsed.data.listing_price ?? existingPrice;
  const existingQuantity = Number(listing.quantity ?? 0);
  const effectiveQuantity = parsed.data.quantity ?? existingQuantity;
  const titleChanged = effectiveTitle !== (asString(listing.title) ?? "");
  const priceChanged = Math.abs(effectivePrice - existingPrice) > 0.0001;
  const quantityChanged = effectiveQuantity !== existingQuantity;
  if (!titleChanged && !priceChanged && !quantityChanged) {
    return NextResponse.json({ listing });
  }

  let result: RemoteListingResult;
  try {
    result = await updateRemoteListing(supabase, {
      businessId,
      connection: connection as MarketplaceConnectionRecord,
      listing: listingRow,
      inventoryItem,
      patch: {
        title: effectiveTitle,
        price: effectivePrice,
        quantity: effectiveQuantity,
      },
    });
  } catch (error) {
    result = {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Marketplace update failed with an unexpected error.",
    };
  }

  if (!result.ok) {
    const errorMessage =
      result.error ||
      `${
        connection?.provider ?? "Marketplace"
      } did not confirm the listing update.`;
    await recordListingError(supabase, businessId, listingId, errorMessage);
    return NextResponse.json(
      {
        error: errorMessage,
        manualAction: result.unsupported === true,
        retryable: !result.unsupported,
      },
      { status: remoteFailureStatus(result) }
    );
  }

  const nowIso = new Date().toISOString();
  const { data: updated, error: updateErr } = await supabase
    .from("marketplace_listings")
    .update({
      title: effectiveTitle,
      listing_price: effectivePrice,
      quantity: effectiveQuantity,
      ...(result.externalListingId
        ? { external_listing_id: result.externalListingId }
        : {}),
      ...(result.externalOfferId
        ? { external_offer_id: result.externalOfferId }
        : {}),
      ...(result.marketplaceId ? { marketplace_id: result.marketplaceId } : {}),
      last_synced_at: nowIso,
      last_error: null,
    })
    .eq("id", listingId)
    .eq("business_id", businessId)
    .select("*")
    .single();

  if (updateErr || !updated) {
    const message = `Remote listing update succeeded, but DeckLedger could not save the local result: ${
      updateErr?.message || "No row updated"
    }`;
    await recordListingError(supabase, businessId, listingId, message);
    return NextResponse.json(
      { error: message, remoteSucceeded: true, retryable: true },
      { status: 500 }
    );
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

  const businessId = tenant.activeBusiness.id;
  const { data: listing, error: loadErr } = await supabase
    .from("marketplace_listings")
    .select(
      "id, status, external_listing_id, external_offer_id, external_product_id, external_variant_id, applied_policies, metadata"
    )
    .eq("id", listingId)
    .eq("business_id", businessId)
    .maybeSingle();
  if (loadErr) {
    return NextResponse.json({ error: loadErr.message }, { status: 500 });
  }
  if (!listing) {
    return NextResponse.json({ error: "Listing not found." }, { status: 404 });
  }

  const status = asString(listing.status) || "draft";
  if (
    (status !== "draft" && status !== "error") ||
    hasRemoteListingReference(listing as Record<string, unknown>)
  ) {
    return NextResponse.json(
      {
        error:
          "Listings with marketplace references or history cannot be deleted. End or archive the listing instead to keep the remote and local history.",
      },
      { status: 409 }
    );
  }

  const { error } = await supabase
    .from("marketplace_listings")
    .delete()
    .eq("id", listingId)
    .eq("business_id", businessId);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ deleted: true });
}
