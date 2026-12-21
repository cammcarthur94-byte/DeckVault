import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptMarketplaceToken } from "@/lib/marketplaces/crypto";
import { saveEncryptedCredentials } from "@/lib/marketplaces/credentials";
import {
  buildShopifyCardProductPayload,
  type DeckLedgerCardForShopify,
} from "@/lib/marketplaces/shopify";
import type { CustomListingTemplateOverrides } from "@/lib/marketplaces/listing-templates";
import {
  createShopifyCardProduct,
  fetchShopifyLocations,
  fetchShopifyOrders,
  fetchShopifyPublications,
  fetchShopifyShopInfo,
  publishShopifyProductToPublications,
  refreshShopifyAccessToken,
  setShopifyInventoryQuantity,
  updateShopifyCardProduct,
  type FetchLike,
  type ShopifyLocation,
  type ShopifyPublication,
} from "@/lib/marketplaces/shopify-api";

function isPublicationsScopeError(
  error?: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const code = (error.code ?? "").toUpperCase();
  const msg = (error.message ?? "").toLowerCase();
  return (
    code === "ACCESS_DENIED" ||
    msg.includes("access denied") ||
    msg.includes("read_publications") ||
    msg.includes("write_publications")
  );
}

async function resolveTargetPublicationIds(
  shopDomain: string,
  accessToken: string,
  settings: Record<string, unknown>,
  fetchImpl?: FetchLike
): Promise<{
  publicationIds: string[];
  scopeMissing: boolean;
  error?: string;
}> {
  if (Array.isArray(settings.selectedPublicationIds)) {
    const ids = settings.selectedPublicationIds.filter(
      (id): id is string => typeof id === "string" && id.length > 0
    );
    return { publicationIds: ids, scopeMissing: false };
  }

  if (
    Array.isArray(settings.shopifyPublications) &&
    settings.shopifyPublications.length > 0
  ) {
    const ids = (settings.shopifyPublications as ShopifyPublication[])
      .map((p) => p?.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    if (ids.length > 0) {
      return { publicationIds: ids, scopeMissing: false };
    }
  }

  const pubRes = await fetchShopifyPublications(
    shopDomain,
    accessToken,
    fetchImpl
  );
  if (!pubRes.ok || !pubRes.data) {
    return {
      publicationIds: [],
      scopeMissing: isPublicationsScopeError(pubRes.error),
      error: pubRes.error?.message,
    };
  }

  return {
    publicationIds: pubRes.data.map((p) => p.id),
    scopeMissing: false,
  };
}

export async function getValidShopifyConnection(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string
): Promise<{
  ok: boolean;
  shopDomain?: string;
  accessToken?: string;
  connection?: Record<string, unknown>;
  error?: string;
  needsReconnect?: boolean;
}> {
  const [{ data: conn }, { data: cred }] = await Promise.all([
    supabase
      .from("marketplace_connections")
      .select("*")
      .eq("id", connectionId)
      .eq("business_id", businessId)
      .eq("provider", "shopify")
      .maybeSingle(),
    supabase
      .from("marketplace_credentials")
      .select("*")
      .eq("connection_id", connectionId)
      .eq("business_id", businessId)
      .maybeSingle(),
  ]);

  if (!conn) {
    return { ok: false, error: "Shopify connection not found." };
  }

  const shopDomain =
    (conn.shop_domain as string | null) ||
    (conn.settings as Record<string, unknown> | null)?.shopDomain?.toString() ||
    null;

  if (!shopDomain || !cred?.encrypted_access_token) {
    return {
      ok: false,
      needsReconnect: true,
      error: "Shopify store credentials are missing. Reconnect your Shopify store.",
    };
  }

  let accessToken: string;
  try {
    accessToken = decryptMarketplaceToken(cred.encrypted_access_token);
  } catch {
    return {
      ok: false,
      needsReconnect: true,
      error: "Stored Shopify token could not be decrypted. Reconnect your Shopify store.",
    };
  }

  // Proactively refresh expiring offline tokens within 120s of expiry
  const expiresAtMs = cred.access_token_expires_at
    ? new Date(cred.access_token_expires_at).getTime()
    : null;
  const needsRefresh =
    expiresAtMs !== null && Date.now() >= expiresAtMs - 120 * 1000;

  if (needsRefresh) {
    if (!cred.encrypted_refresh_token) {
      const authErr =
        "Shopify access token expired and no refresh token is stored. Click Reconnect OAuth to re-authorize.";
      await supabase
        .from("marketplace_connections")
        .update({ status: "error", auth_error: authErr, last_error: authErr })
        .eq("id", connectionId)
        .eq("business_id", businessId);
      return { ok: false, needsReconnect: true, error: authErr };
    }

    let refreshToken: string;
    try {
      refreshToken = decryptMarketplaceToken(cred.encrypted_refresh_token);
    } catch {
      return {
        ok: false,
        needsReconnect: true,
        error: "Stored Shopify refresh token could not be decrypted. Click Reconnect OAuth.",
      };
    }

    const refreshed = await refreshShopifyAccessToken(shopDomain, refreshToken);
    if (!refreshed.ok || !refreshed.data?.access_token) {
      const authErr =
        refreshed.error?.message ||
        "Shopify token refresh failed. Click Reconnect OAuth to re-authorize.";
      await supabase
        .from("marketplace_connections")
        .update({ status: "error", auth_error: authErr, last_error: authErr })
        .eq("id", connectionId)
        .eq("business_id", businessId);
      return { ok: false, needsReconnect: true, error: authErr };
    }

    await saveEncryptedCredentials(supabase, {
      businessId,
      connectionId,
      provider: "shopify",
      accessToken: refreshed.data.access_token,
      refreshToken: refreshed.data.refresh_token ?? refreshToken,
      tokenType: "ShopifyOfflineExpiring",
      scopes: Array.isArray(cred.scopes) ? cred.scopes : [],
      accessTokenExpiresInSec: refreshed.data.expires_in ?? 3600,
      refreshTokenExpiresInSec:
        refreshed.data.refresh_token_expires_in ?? null,
    });

    accessToken = refreshed.data.access_token;
  }

  return { ok: true, shopDomain, accessToken, connection: conn };
}

export async function syncShopifyStoreAndLocations(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string,
  fetchImpl?: FetchLike
): Promise<{
  ok: boolean;
  shopName?: string;
  shopDomain?: string;
  currency?: string;
  locations?: ShopifyLocation[];
  publications?: ShopifyPublication[];
  publicationsScopeMissing?: boolean;
  defaultLocationId?: string | null;
  error?: string;
}> {
  const ctx = await getValidShopifyConnection(supabase, businessId, connectionId);
  if (!ctx.ok || !ctx.shopDomain || !ctx.accessToken || !ctx.connection) {
    return { ok: false, error: ctx.error };
  }

  const [shopRes, locRes, pubRes] = await Promise.all([
    fetchShopifyShopInfo(ctx.shopDomain, ctx.accessToken, fetchImpl),
    fetchShopifyLocations(ctx.shopDomain, ctx.accessToken, fetchImpl),
    fetchShopifyPublications(ctx.shopDomain, ctx.accessToken, fetchImpl),
  ]);

  if (!shopRes.ok || !shopRes.data) {
    const errMsg = shopRes.error?.message || "Failed to verify Shopify store.";
    await supabase
      .from("marketplace_connections")
      .update({
        status: shopRes.error?.status === 401 ? "error" : "connected",
        auth_error: shopRes.error?.status === 401 ? errMsg : null,
        last_error: errMsg,
      })
      .eq("id", connectionId)
      .eq("business_id", businessId);
    return { ok: false, error: errMsg };
  }

  const locations = locRes.ok && locRes.data ? locRes.data : [];
  const activeLocations = locations.filter((l) => l.isActive);
  const prevSettings =
    (ctx.connection.settings as Record<string, unknown> | null) ?? {};
  const existingDefault =
    typeof prevSettings.defaultLocationId === "string"
      ? prevSettings.defaultLocationId
      : null;
  const defaultLocationId =
    existingDefault && activeLocations.some((l) => l.id === existingDefault)
      ? existingDefault
      : activeLocations.find((l) => l.fulfillsOnlineOrders)?.id ??
        activeLocations[0]?.id ??
        null;

  const publicationsScopeMissing =
    !pubRes.ok && isPublicationsScopeError(pubRes.error);
  const publications =
    pubRes.ok && pubRes.data
      ? pubRes.data
      : Array.isArray(prevSettings.shopifyPublications)
        ? (prevSettings.shopifyPublications as ShopifyPublication[])
        : [];
  const validPubIds = new Set(publications.map((p) => p.id));
  const selectedPublicationIds = Array.isArray(
    prevSettings.selectedPublicationIds
  )
    ? (prevSettings.selectedPublicationIds as string[]).filter((id) =>
        validPubIds.size > 0 ? validPubIds.has(id) : true
      )
    : publications.map((p) => p.id);

  const nowIso = new Date().toISOString();
  await supabase
    .from("marketplace_connections")
    .update({
      status: "connected",
      account_identifier: shopRes.data.name,
      shop_domain: shopRes.data.myshopifyDomain || ctx.shopDomain,
      currency: shopRes.data.currencyCode || "USD",
      settings: {
        ...prevSettings,
        shopName: shopRes.data.name,
        shopDomain: shopRes.data.myshopifyDomain || ctx.shopDomain,
        primaryDomain: shopRes.data.primaryDomain?.host ?? null,
        shopifyLocations: locations,
        defaultLocationId,
        shopifyPublications: publications,
        selectedPublicationIds,
        publicationsScopeMissing,
      },
      last_synced_at: nowIso,
      auth_error: null,
      last_error: null,
    })
    .eq("id", connectionId)
    .eq("business_id", businessId);

  return {
    ok: true,
    shopName: shopRes.data.name,
    shopDomain: shopRes.data.myshopifyDomain || ctx.shopDomain,
    currency: shopRes.data.currencyCode,
    locations,
    publications,
    publicationsScopeMissing,
    defaultLocationId,
  };
}

export async function publishInventoryItemToShopify(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string,
  inventoryItemId: string,
  options: {
    status?: "ACTIVE" | "DRAFT";
    overridePrice?: number | null;
    locationId?: string | null;
  } = {},
  fetchImpl?: FetchLike
): Promise<{
  ok: boolean;
  action?: "created" | "updated";
  listingId?: string;
  shopifyProductId?: string;
  shopifyVariantId?: string | null;
  shopifyInventoryItemId?: string | null;
  publishedToCatalogs?: boolean;
  publishWarning?: string | null;
  error?: string;
}> {
  const ctx = await getValidShopifyConnection(supabase, businessId, connectionId);
  if (!ctx.ok || !ctx.shopDomain || !ctx.accessToken || !ctx.connection) {
    return { ok: false, error: ctx.error };
  }

  const { data: item } = await supabase
    .from("inventory_items")
    .select(
      "id, sku, card_name, game_slug, set_name, set_code, card_number, rarity, finish, printing, edition, language, condition, quantity, reserved_quantity, acquisition_cost, listing_price, estimated_market_value, currency, image_url, marketplace_listing_id, card_catalog:card_catalog(image_url)"
    )
    .eq("id", inventoryItemId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (!item) {
    return { ok: false, error: "Inventory item not found." };
  }

  const catalogRec = Array.isArray(item.card_catalog)
    ? item.card_catalog[0]
    : item.card_catalog;
  const rawImageUrl =
    (item.image_url as string | null) ||
    (catalogRec?.image_url as string | null) ||
    null;
  // Upgrade TCGdex low.png thumbnails to crisp high.png images for Shopify storefront
  const resolvedImageUrl =
    rawImageUrl && rawImageUrl.includes("assets.tcgdex.net") && rawImageUrl.endsWith("/low.png")
      ? rawImageUrl.replace(/\/low\.png$/, "/high.png")
      : rawImageUrl;

  const settings =
    (ctx.connection.settings as Record<string, unknown> | null) ?? {};
  const locationId =
    options.locationId ||
    (typeof settings.defaultLocationId === "string"
      ? settings.defaultLocationId
      : null);
  const desiredStatus: "ACTIVE" | "DRAFT" =
    options.status ??
    (settings.defaultProductStatus === "DRAFT" ? "DRAFT" : "ACTIVE");

  const templateOverrides =
    (settings.listingTemplate as CustomListingTemplateOverrides | undefined) ??
    null;

  const payload = buildShopifyCardProductPayload(
    {
      ...(item as DeckLedgerCardForShopify),
      image_url: resolvedImageUrl,
    },
    options.overridePrice,
    templateOverrides
  );

  // Deduplication check: check marketplace_listings OR existing Shopify GID on inventory_items
  const { data: existingListing } = await supabase
    .from("marketplace_listings")
    .select(
      "id, external_listing_id, external_product_id, external_variant_id, metadata"
    )
    .eq("business_id", businessId)
    .eq("inventory_item_id", inventoryItemId)
    .eq("connection_id", connectionId)
    .maybeSingle();

  const existingShopifyProductId =
    existingListing?.external_product_id ||
    existingListing?.external_listing_id ||
    (typeof item.marketplace_listing_id === "string" &&
    item.marketplace_listing_id.startsWith("gid://shopify/Product/")
      ? item.marketplace_listing_id
      : null);

  const nowIso = new Date().toISOString();

  if (existingShopifyProductId) {
    const syncMeta =
      (existingListing?.metadata as Record<string, unknown> | null) ?? {};
    const existingVariantId =
      existingListing?.external_variant_id ||
      (typeof syncMeta.shopifyVariantId === "string"
        ? syncMeta.shopifyVariantId
        : null);
    const existingInvItemId =
      typeof syncMeta.shopifyInventoryItemId === "string"
        ? syncMeta.shopifyInventoryItemId
        : null;

    const upd = await updateShopifyCardProduct(
      ctx.shopDomain,
      ctx.accessToken,
      {
        productId: existingShopifyProductId,
        variantId: existingVariantId,
        inventoryItemId: existingInvItemId,
        locationId,
        title: payload.title,
        descriptionHtml: payload.descriptionHtml,
        seoTitle: payload.seoTitle,
        seoDescription: payload.seoDescription,
        productType: payload.productType,
        vendor: payload.vendor,
        tags: payload.tags,
        status: desiredStatus,
        sku: payload.sku,
        price: payload.price,
        costPerItem: payload.costPerItem,
        availableQuantity: payload.availableQuantity,
        imageUrl: payload.imageUrl,
      },
      fetchImpl
    );

    if (!upd.ok || !upd.data) {
      if (existingListing?.id) {
        await supabase
          .from("marketplace_listings")
          .update({
            status: "error",
            last_error: upd.error?.message || "Failed to update Shopify product",
          })
          .eq("id", existingListing.id);
      }
      return { ok: false, error: upd.error?.message || "Update failed." };
    }

    let publishedToCatalogs = false;
    let publishWarning: string | null = null;
    if (desiredStatus === "ACTIVE") {
      const targetPubs = await resolveTargetPublicationIds(
        ctx.shopDomain,
        ctx.accessToken,
        settings,
        fetchImpl
      );
      if (targetPubs.scopeMissing) {
        publishWarning =
          "Product updated in Shopify, but missing read_publications/write_publications scope to add to sales channels & catalogs. Click Reconnect OAuth to grant publishing permissions.";
      } else if (targetPubs.publicationIds.length > 0) {
        const pubRes = await publishShopifyProductToPublications(
          ctx.shopDomain,
          ctx.accessToken,
          upd.data.productId,
          targetPubs.publicationIds,
          fetchImpl
        );
        if (pubRes.ok) {
          publishedToCatalogs = true;
        } else {
          publishWarning = isPublicationsScopeError(pubRes.error)
            ? "Product updated in Shopify, but missing write_publications scope to publish to catalogs. Click Reconnect OAuth to grant publishing permissions."
            : pubRes.error?.message ||
              "Product updated, but could not publish to Shopify sales channels.";
        }
      }
    }

    const updatedMeta = {
      ...syncMeta,
      shopifyProductId: upd.data.productId,
      shopifyVariantId: upd.data.variantId,
      shopifyInventoryItemId: upd.data.inventoryItemId,
      shopifyHandle: upd.data.handle,
      shopifyStatus: upd.data.status,
      shopifyLocationId: locationId,
      shopDomain: ctx.shopDomain,
      imageUrl: payload.imageUrl,
      publishedToCatalogs,
      ...(publishWarning ? { publishWarning } : { publishWarning: null }),
    };

    let listingRowId = existingListing?.id;
    if (existingListing?.id) {
      await supabase
        .from("marketplace_listings")
        .update({
          external_listing_id: upd.data.productId,
          external_product_id: upd.data.productId,
          external_variant_id: upd.data.variantId,
          title: payload.title,
          listing_price: Number(payload.price),
          quantity: payload.availableQuantity,
          status: desiredStatus === "ACTIVE" ? "active" : "draft",
          last_synced_at: nowIso,
          last_error: null,
          metadata: updatedMeta,
        })
        .eq("id", existingListing.id);
    } else {
      const { data: insertedBackfill } = await supabase
        .from("marketplace_listings")
        .insert({
          business_id: businessId,
          inventory_item_id: inventoryItemId,
          connection_id: connectionId,
          marketplace_id: "SHOPIFY",
          external_listing_id: upd.data.productId,
          external_product_id: upd.data.productId,
          external_variant_id: upd.data.variantId,
          sku: payload.sku,
          title: payload.title,
          listing_price: Number(payload.price),
          currency:
            (ctx.connection.currency as string | null) || item.currency || "USD",
          quantity: payload.availableQuantity,
          status: desiredStatus === "ACTIVE" ? "active" : "draft",
          last_synced_at: nowIso,
          metadata: updatedMeta,
        })
        .select("id")
        .single();
      listingRowId = insertedBackfill?.id;
    }

    return {
      ok: true,
      action: "updated",
      listingId: listingRowId,
      shopifyProductId: upd.data.productId,
      shopifyVariantId: upd.data.variantId,
      shopifyInventoryItemId: upd.data.inventoryItemId,
      publishedToCatalogs,
      publishWarning,
    };
  }

  // Create new product in Shopify
  const created = await createShopifyCardProduct(
    ctx.shopDomain,
    ctx.accessToken,
    {
      title: payload.title,
      descriptionHtml: payload.descriptionHtml,
      seoTitle: payload.seoTitle,
      seoDescription: payload.seoDescription,
      productType: payload.productType,
      vendor: payload.vendor,
      tags: payload.tags,
      status: desiredStatus,
      sku: payload.sku,
      price: payload.price,
      costPerItem: payload.costPerItem,
      availableQuantity: payload.availableQuantity,
      locationId,
      imageUrl: payload.imageUrl,
    },
    fetchImpl
  );

  if (!created.ok || !created.data) {
    return {
      ok: false,
      error: created.error?.message || "Failed to create Shopify product.",
    };
  }

  let publishedToCatalogs = false;
  let publishWarning: string | null = null;
  if (desiredStatus === "ACTIVE") {
    const targetPubs = await resolveTargetPublicationIds(
      ctx.shopDomain,
      ctx.accessToken,
      settings,
      fetchImpl
    );
    if (targetPubs.scopeMissing) {
      publishWarning =
        "Product created in Shopify, but missing read_publications/write_publications scope to add to sales channels & catalogs. Click Reconnect OAuth to grant publishing permissions.";
    } else if (targetPubs.publicationIds.length > 0) {
      const pubRes = await publishShopifyProductToPublications(
        ctx.shopDomain,
        ctx.accessToken,
        created.data.productId,
        targetPubs.publicationIds,
        fetchImpl
      );
      if (pubRes.ok) {
        publishedToCatalogs = true;
      } else {
        publishWarning = isPublicationsScopeError(pubRes.error)
          ? "Product created in Shopify, but missing write_publications scope to publish to catalogs. Click Reconnect OAuth to grant publishing permissions."
          : pubRes.error?.message ||
            "Product created, but could not publish to Shopify sales channels.";
      }
    }
  }

  const { data: inserted } = await supabase
    .from("marketplace_listings")
    .insert({
      business_id: businessId,
      inventory_item_id: inventoryItemId,
      connection_id: connectionId,
      marketplace_id: "SHOPIFY",
      external_listing_id: created.data.productId,
      external_product_id: created.data.productId,
      external_variant_id: created.data.variantId,
      sku: payload.sku,
      title: payload.title,
      listing_price: Number(payload.price),
      currency:
        (ctx.connection.currency as string | null) || item.currency || "USD",
      quantity: payload.availableQuantity,
      status: desiredStatus === "ACTIVE" ? "active" : "draft",
      last_synced_at: nowIso,
      metadata: {
        shopifyProductId: created.data.productId,
        shopifyVariantId: created.data.variantId,
        shopifyInventoryItemId: created.data.inventoryItemId,
        shopifyHandle: created.data.handle,
        shopifyStatus: created.data.status,
        shopifyLocationId: locationId,
        shopDomain: ctx.shopDomain,
        imageUrl: payload.imageUrl,
        publishedToCatalogs,
        publishWarning,
      },
    })
    .select("id")
    .single();

  await supabase
    .from("inventory_items")
    .update({
      listing_status: desiredStatus === "ACTIVE" ? "listed" : "draft",
      marketplace_listing_id: created.data.productId,
    })
    .eq("id", inventoryItemId)
    .eq("business_id", businessId);

  return {
    ok: true,
    action: "created",
    listingId: inserted?.id,
    shopifyProductId: created.data.productId,
    shopifyVariantId: created.data.variantId,
    shopifyInventoryItemId: created.data.inventoryItemId,
    publishedToCatalogs,
    publishWarning,
  };
}

/**
 * Publishes all active linked Shopify products for this connection to the
 * configured Shopify sales channels and market catalogs.
 */
export async function publishLinkedProductsToShopifyCatalogs(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string,
  fetchImpl?: FetchLike
): Promise<{
  ok: boolean;
  publishedCount: number;
  failedCount: number;
  errors: string[];
  scopeMissing?: boolean;
}> {
  const ctx = await getValidShopifyConnection(supabase, businessId, connectionId);
  if (!ctx.ok || !ctx.shopDomain || !ctx.accessToken || !ctx.connection) {
    return {
      ok: false,
      publishedCount: 0,
      failedCount: 0,
      errors: [ctx.error || "Invalid Shopify connection."],
    };
  }

  const settings =
    (ctx.connection.settings as Record<string, unknown> | null) ?? {};
  const targetPubs = await resolveTargetPublicationIds(
    ctx.shopDomain,
    ctx.accessToken,
    settings,
    fetchImpl
  );

  if (targetPubs.scopeMissing) {
    return {
      ok: false,
      publishedCount: 0,
      failedCount: 0,
      scopeMissing: true,
      errors: [
        "Missing read_publications / write_publications scopes. Click Reconnect OAuth to grant Shopify catalog publishing permissions.",
      ],
    };
  }

  if (targetPubs.publicationIds.length === 0) {
    return {
      ok: false,
      publishedCount: 0,
      failedCount: 0,
      errors: [
        "No Shopify sales channels or catalogs are selected. Enable at least one channel in Settings.",
      ],
    };
  }

  const { data: listings } = await supabase
    .from("marketplace_listings")
    .select("id, sku, external_product_id, external_listing_id, metadata")
    .eq("business_id", businessId)
    .eq("connection_id", connectionId)
    .eq("status", "active");

  let publishedCount = 0;
  let failedCount = 0;
  const errors: string[] = [];

  for (const row of listings ?? []) {
    const productId = row.external_product_id || row.external_listing_id;
    if (!productId || !String(productId).startsWith("gid://shopify/Product/")) {
      continue;
    }

    const res = await publishShopifyProductToPublications(
      ctx.shopDomain,
      ctx.accessToken,
      String(productId),
      targetPubs.publicationIds,
      fetchImpl
    );

    if (res.ok) {
      publishedCount += 1;
      const meta = (row.metadata as Record<string, unknown> | null) ?? {};
      await supabase
        .from("marketplace_listings")
        .update({
          metadata: {
            ...meta,
            publishedToCatalogs: true,
            publishWarning: null,
          },
          last_synced_at: new Date().toISOString(),
        })
        .eq("id", row.id);
    } else {
      failedCount += 1;
      const msg = res.error?.message || "Failed to publish to catalogs";
      errors.push(`${row.sku}: ${msg}`);
      if (isPublicationsScopeError(res.error)) {
        return {
          ok: false,
          publishedCount,
          failedCount,
          scopeMissing: true,
          errors: [
            "Missing write_publications scope. Click Reconnect OAuth to grant Shopify catalog publishing permissions.",
          ],
        };
      }
    }
  }

  return {
    ok: failedCount === 0,
    publishedCount,
    failedCount,
    errors,
  };
}

/**
 * Pushes current DeckLedger available stock (`quantity - reserved_quantity`)
 * to all linked Shopify listings for this connection (DeckLedger = source of truth).
 */
export async function syncShopifyInventoryLevels(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string,
  fetchImpl?: FetchLike
): Promise<{
  ok: boolean;
  synced: number;
  failed: number;
  errors: string[];
}> {
  const ctx = await getValidShopifyConnection(supabase, businessId, connectionId);
  if (!ctx.ok || !ctx.shopDomain || !ctx.accessToken || !ctx.connection) {
    return { ok: false, synced: 0, failed: 0, errors: [ctx.error || "Unauthorized"] };
  }

  const settings =
    (ctx.connection.settings as Record<string, unknown> | null) ?? {};
  const defaultLocationId =
    typeof settings.defaultLocationId === "string"
      ? settings.defaultLocationId
      : null;

  const { data: listings } = await supabase
    .from("marketplace_listings")
    .select(
      "id, inventory_item_id, sku, metadata, inventory:inventory_items(quantity, reserved_quantity)"
    )
    .eq("business_id", businessId)
    .eq("connection_id", connectionId)
    .in("status", ["active", "draft", "error"]);

  let synced = 0;
  let failed = 0;
  const errors: string[] = [];
  const nowIso = new Date().toISOString();

  for (const row of listings ?? []) {
    const meta = (row.metadata as Record<string, unknown> | null) ?? {};
    const invItemId =
      typeof meta.shopifyInventoryItemId === "string"
        ? meta.shopifyInventoryItemId
        : null;
    // Always respect the connection's currently selected default Shopify location first
    const locId =
      defaultLocationId ||
      (typeof meta.shopifyLocationId === "string"
        ? meta.shopifyLocationId
        : null);

    if (!invItemId || !locId) continue;

    const invRecord = Array.isArray(row.inventory)
      ? row.inventory[0]
      : row.inventory;
    const available = Math.max(
      0,
      Number(invRecord?.quantity ?? 0) - Number(invRecord?.reserved_quantity ?? 0)
    );

    const res = await setShopifyInventoryQuantity(
      ctx.shopDomain,
      ctx.accessToken,
      invItemId,
      locId,
      available,
      fetchImpl
    );

    if (res.ok) {
      synced += 1;
      await supabase
        .from("marketplace_listings")
        .update({
          quantity: available,
          last_synced_at: nowIso,
          last_error: null,
          metadata: {
            ...meta,
            shopifyLocationId: locId,
          },
        })
        .eq("id", row.id);
    } else {
      failed += 1;
      const msg = `${row.sku}: ${res.error?.message || "Sync error"}`;
      errors.push(msg);
      await supabase
        .from("marketplace_listings")
        .update({ last_error: res.error?.message || "Inventory sync failed" })
        .eq("id", row.id);
    }
  }

  await supabase
    .from("marketplace_connections")
    .update({ last_synced_at: nowIso })
    .eq("id", connectionId)
    .eq("business_id", businessId);

  return { ok: failed === 0, synced, failed, errors };
}

function mapShopifyOrderStatuses(
  financial: string | null,
  fulfillment: string | null,
  cancelledAt: string | null
): { orderStatus: string; fulfillmentStatus: string } {
  if (cancelledAt || financial === "REFUNDED" || financial === "VOIDED") {
    return { orderStatus: "canceled", fulfillmentStatus: "unfulfilled" };
  }
  const f = (fulfillment || "UNFULFILLED").toUpperCase();
  if (f === "FULFILLED") {
    return { orderStatus: "shipped", fulfillmentStatus: "shipped" };
  }
  if (f === "PARTIALLY_FULFILLED" || f === "IN_PROGRESS") {
    return { orderStatus: "awaiting_fulfillment", fulfillmentStatus: "in_progress" };
  }
  return { orderStatus: "awaiting_fulfillment", fulfillmentStatus: "unfulfilled" };
}

/**
 * Imports Shopify orders into DeckLedger with strict deduplication by external_order_id.
 * Automatically deducts stock once per new order and restores stock once on cancellation.
 */
export async function syncShopifyOrdersToDb(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string,
  fetchImpl?: FetchLike
): Promise<{
  ok: boolean;
  imported: number;
  updated: number;
  stockDeducted: number;
  error?: string;
}> {
  const ctx = await getValidShopifyConnection(supabase, businessId, connectionId);
  if (!ctx.ok || !ctx.shopDomain || !ctx.accessToken) {
    return {
      ok: false,
      imported: 0,
      updated: 0,
      stockDeducted: 0,
      error: ctx.error,
    };
  }

  const ordersRes = await fetchShopifyOrders(
    ctx.shopDomain,
    ctx.accessToken,
    30,
    undefined,
    fetchImpl
  );

  if (!ordersRes.ok || !ordersRes.data) {
    return {
      ok: false,
      imported: 0,
      updated: 0,
      stockDeducted: 0,
      error: ordersRes.error?.message || "Failed to fetch Shopify orders.",
    };
  }

  let imported = 0;
  let updated = 0;
  let stockDeducted = 0;

  for (const order of ordersRes.data) {
    const externalOrderId = order.name || order.id;
    const { orderStatus, fulfillmentStatus } = mapShopifyOrderStatuses(
      order.displayFinancialStatus,
      order.displayFulfillmentStatus,
      order.cancelledAt
    );
    const totalValue = Number(order.totalPriceSet?.shopMoney?.amount ?? 0);
    const currency = order.totalPriceSet?.shopMoney?.currencyCode || "USD";

    const { data: existing } = await supabase
      .from("orders")
      .select("id, order_status")
      .eq("business_id", businessId)
      .eq("marketplace", "shopify")
      .eq("external_order_id", externalOrderId)
      .maybeSingle();

    if (existing) {
      if (existing.order_status !== orderStatus) {
        await supabase
          .from("orders")
          .update({
            order_status: orderStatus,
            fulfillment_status: fulfillmentStatus,
          })
          .eq("id", existing.id);

        // Idempotent cancellation restock: restore once when transitioning into canceled
        if (orderStatus === "canceled" && existing.order_status !== "canceled") {
          const { data: items } = await supabase
            .from("order_items")
            .select("inventory_item_id, quantity")
            .eq("order_id", existing.id);

          for (const oi of items ?? []) {
            if (!oi.inventory_item_id) continue;
            const { data: inv } = await supabase
              .from("inventory_items")
              .select("id, quantity, location_id")
              .eq("id", oi.inventory_item_id)
              .eq("business_id", businessId)
              .maybeSingle();
            if (inv) {
              await supabase
                .from("inventory_items")
                .update({ quantity: Number(inv.quantity) + Number(oi.quantity) })
                .eq("id", inv.id);
              await supabase.from("inventory_movements").insert({
                business_id: businessId,
                inventory_item_id: inv.id,
                to_location_id: inv.location_id,
                quantity_delta: Number(oi.quantity),
                movement_type: "order_cancellation",
                notes: `Restocked from canceled Shopify order ${externalOrderId}`,
              });
            }
          }
        }
        updated += 1;
      }
      continue;
    }

    // Insert new deduplicated Shopify order
    const { data: insertedOrder, error: insertErr } = await supabase
      .from("orders")
      .insert({
        business_id: businessId,
        marketplace: "shopify",
        connection_id: connectionId,
        external_order_id: externalOrderId,
        order_status: orderStatus,
        fulfillment_status: fulfillmentStatus,
        total_value: Number(totalValue.toFixed(2)),
        currency,
        order_date: order.createdAt || new Date().toISOString(),
        raw_payload: order,
      })
      .select("id")
      .single();

    if (insertErr || !insertedOrder) continue;
    imported += 1;

    // Link line items by SKU and deduct stock once for non-canceled orders
    for (const li of order.lineItems?.nodes ?? []) {
      let linkedInvId: string | null = null;
      if (li.sku) {
        const { data: inv } = await supabase
          .from("inventory_items")
          .select("id, quantity, location_id")
          .eq("business_id", businessId)
          .eq("sku", li.sku)
          .maybeSingle();

        if (inv) {
          linkedInvId = inv.id;
          if (orderStatus !== "canceled") {
            const newQty = Math.max(0, Number(inv.quantity) - Number(li.quantity));
            await supabase
              .from("inventory_items")
              .update({
                quantity: newQty,
                listing_status: newQty === 0 ? "sold_out" : undefined,
              })
              .eq("id", inv.id);

            await supabase.from("inventory_movements").insert({
              business_id: businessId,
              inventory_item_id: inv.id,
              from_location_id: inv.location_id,
              quantity_delta: -Number(li.quantity),
              movement_type: "marketplace_sale",
              notes: `Sold via Shopify order ${externalOrderId}`,
            });
            stockDeducted += Number(li.quantity);
          }
        }
      }

      await supabase.from("order_items").insert({
        business_id: businessId,
        order_id: insertedOrder.id,
        inventory_item_id: linkedInvId,
        sku: li.sku || "UNLINKED",
        card_name: li.title,
        quantity: li.quantity,
        unit_price: Number(li.originalUnitPriceSet?.shopMoney?.amount ?? 0),
        currency: li.originalUnitPriceSet?.shopMoney?.currencyCode || currency,
      });
    }
  }

  await supabase
    .from("marketplace_connections")
    .update({ last_synced_at: new Date().toISOString() })
    .eq("id", connectionId)
    .eq("business_id", businessId);

  return { ok: true, imported, updated, stockDeducted };
}
