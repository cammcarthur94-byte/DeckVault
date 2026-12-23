import type { SupabaseClient } from "@supabase/supabase-js";
import { allocateSharedListingStock } from "@/lib/inventory/listing-allocation";
import { normalizeShopifyOrder } from "@/lib/inventory/order-events";
import { processMarketplaceOrder } from "@/lib/inventory/order-processing";
import { recordInventoryConflict } from "@/lib/inventory/stock";
import { logEvent } from "@/lib/monitoring/logger";
import { decryptMarketplaceToken } from "@/lib/marketplaces/crypto";
import { saveEncryptedCredentials } from "@/lib/marketplaces/credentials";
import {
  SHOPIFY_REQUIRED_WEBHOOK_TOPICS,
  buildShopifyCardProductPayload,
  evaluateShopifyWebhookRegistrations,
  getMissingShopifyScopes,
  getShopifyConfig,
  parseShopifyScopes,
  type DeckLedgerCardForShopify,
  type ShopifyCardProductPayload,
  type ShopifyWebhookRegistrationStatus,
} from "@/lib/marketplaces/shopify";
import type { CustomListingTemplateOverrides } from "@/lib/marketplaces/listing-templates";
import {
  createShopifyCardProduct,
  createShopifyWebhookSubscription,
  fetchShopifyAccessScopes,
  fetchShopifyLocations,
  fetchShopifyOrders,
  fetchShopifyProductMapping,
  fetchShopifyPublications,
  fetchShopifyShopInfo,
  fetchShopifyWebhookSubscriptions,
  findShopifyProductBySku,
  publishShopifyProductToPublications,
  refreshShopifyAccessToken,
  setShopifyInventoryQuantity,
  updateShopifyCardProduct,
  updateShopifyWebhookSubscription,
  type FetchLike,
  type ShopifyLocation,
  type ShopifyPublication,
  type ShopifyWebhookSubscription,
} from "@/lib/marketplaces/shopify-api";

function plainTextToShopifyHtml(text: string): string {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<p>${escaped.replace(/\r?\n/g, "<br />")}</p>`;
}

function applyShopifyContentOverride(
  payload: ShopifyCardProductPayload,
  override?: {
    title?: string;
    description?: string;
    descriptionHtml?: string;
    seoTitle?: string;
    seoDescription?: string;
    productType?: string;
    vendor?: string;
    tags?: string[];
  }
): ShopifyCardProductPayload {
  if (!override) return payload;
  const title = override.title?.trim();
  const descriptionHtml =
    override.descriptionHtml?.trim() ||
    (override.description?.trim()
      ? plainTextToShopifyHtml(override.description.trim())
      : "");
  return {
    ...payload,
    ...(title ? { title } : {}),
    ...(descriptionHtml ? { descriptionHtml } : {}),
    ...(override.seoTitle?.trim() ? { seoTitle: override.seoTitle.trim() } : {}),
    ...(override.seoDescription?.trim()
      ? { seoDescription: override.seoDescription.trim() }
      : {}),
    ...(override.productType?.trim()
      ? { productType: override.productType.trim() }
      : {}),
    ...(override.vendor?.trim() ? { vendor: override.vendor.trim() } : {}),
    ...(override.tags && override.tags.length > 0
      ? { tags: override.tags.map((t) => t.trim()).filter(Boolean) }
      : {}),
  };
}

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
      scopes:
        refreshed.data.scope && refreshed.data.scope.trim().length > 0
          ? parseShopifyScopes(refreshed.data.scope)
          : Array.isArray(cred.scopes)
            ? cred.scopes
            : [],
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

export interface ShopifyScopeVerification {
  verified: boolean;
  verifiedAt: string | null;
  grantedScopes: string[];
  missingScopes: string[];
  error: string | null;
}

export interface ShopifyWebhookVerification {
  verified: boolean;
  verifiedAt: string | null;
  callbackUrl: string;
  requiredTopics: string[];
  registeredTopics: string[];
  missingTopics: string[];
  mismatchedTopics: ShopifyWebhookRegistrationStatus["mismatchedTopics"];
  subscriptions: ShopifyWebhookSubscription[];
  error: string | null;
}

export interface ShopifyReadinessResult {
  ok: boolean;
  shopDomain?: string;
  callbackUrl: string;
  scopes: ShopifyScopeVerification;
  webhooks: ShopifyWebhookVerification;
  registeredTopics: string[];
  updatedTopics: string[];
  errors: string[];
  persisted: boolean;
  error?: string;
}

/**
 * Verifies granted OAuth scopes and actual webhook registrations through the
 * Shopify Admin API. When registerMissing is true, it creates missing required
 * webhook subscriptions and updates subscriptions that point at the wrong URL.
 * It never creates connections, products, or listings.
 */
export async function verifyShopifyConnectionReadiness(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string,
  options: { registerMissing?: boolean; fetchImpl?: FetchLike } = {}
): Promise<ShopifyReadinessResult> {
  const nowIso = new Date().toISOString();
  const cfg = getShopifyConfig();
  const defaultWebhookStatus = (error: string): ShopifyWebhookVerification => ({
    verified: false,
    verifiedAt: null,
    callbackUrl: cfg.webhookUrl,
    requiredTopics: SHOPIFY_REQUIRED_WEBHOOK_TOPICS.map((t) => t.restTopic),
    registeredTopics: [],
    missingTopics: SHOPIFY_REQUIRED_WEBHOOK_TOPICS.map((t) => t.restTopic),
    mismatchedTopics: [],
    subscriptions: [],
    error,
  });
  const defaultScopes = (error: string): ShopifyScopeVerification => ({
    verified: false,
    verifiedAt: null,
    grantedScopes: [],
    missingScopes: [],
    error,
  });

  const ctx = await getValidShopifyConnection(supabase, businessId, connectionId);
  if (!ctx.ok || !ctx.shopDomain || !ctx.accessToken || !ctx.connection) {
    return {
      ok: false,
      shopDomain: ctx.shopDomain,
      callbackUrl: cfg.webhookUrl,
      scopes: defaultScopes(ctx.error || "Shopify connection is not authorized."),
      webhooks: defaultWebhookStatus(
        ctx.error || "Shopify connection is not authorized."
      ),
      registeredTopics: [],
      updatedTopics: [],
      errors: [ctx.error || "Shopify connection is not authorized."],
      persisted: false,
      error: ctx.error || "Shopify connection is not authorized.",
    };
  }

  const shopDomain = ctx.shopDomain;
  const accessToken = ctx.accessToken;
  const prevSettings =
    (ctx.connection.settings as Record<string, unknown> | null) ?? {};
  const errors: string[] = [];

  const [scopesRes, webhooksRes] = await Promise.all([
    fetchShopifyAccessScopes(shopDomain, accessToken, options.fetchImpl),
    fetchShopifyWebhookSubscriptions(shopDomain, accessToken, options.fetchImpl),
  ]);

  let scopes: ShopifyScopeVerification;
  if (scopesRes.ok && scopesRes.data) {
    const grantedScopes = scopesRes.data
      .map((scope) => scope.handle.trim())
      .filter(Boolean);
    scopes = {
      verified: true,
      verifiedAt: nowIso,
      grantedScopes,
      missingScopes: getMissingShopifyScopes(grantedScopes),
      error: null,
    };
  } else {
    const errMsg = scopesRes.error?.message || "Could not verify Shopify access scopes.";
    scopes = defaultScopes(errMsg);
    errors.push(errMsg);
  }

  const buildWebhookResult = (
    subscriptions: ShopifyWebhookSubscription[],
    error: string | null
  ): ShopifyWebhookVerification => {
    const registration = evaluateShopifyWebhookRegistrations(
      subscriptions,
      cfg.webhookUrl
    );
    return {
      verified: !error && registration.healthy,
      verifiedAt: error ? null : nowIso,
      callbackUrl: cfg.webhookUrl,
      requiredTopics: registration.requiredTopics,
      registeredTopics: registration.registeredTopics,
      missingTopics: registration.missingTopics,
      mismatchedTopics: registration.mismatchedTopics,
      subscriptions,
      error,
    };
  };

  let webhooks: ShopifyWebhookVerification;
  const registeredTopics: string[] = [];
  const updatedTopics: string[] = [];

  if (!webhooksRes.ok || !webhooksRes.data) {
    const errMsg =
      webhooksRes.error?.message || "Could not verify Shopify webhook subscriptions.";
    webhooks = buildWebhookResult([], errMsg);
    errors.push(errMsg);
  } else {
    let subscriptions = webhooksRes.data;
    let registration = evaluateShopifyWebhookRegistrations(
      subscriptions,
      cfg.webhookUrl
    );

    if (options.registerMissing) {
      const actionErrors: string[] = [];
      for (const topic of SHOPIFY_REQUIRED_WEBHOOK_TOPICS) {
        if (registration.missingTopics.includes(topic.restTopic)) {
          const created = await createShopifyWebhookSubscription(
            shopDomain,
            accessToken,
            { topic: topic.graphqlTopic, callbackUrl: cfg.webhookUrl },
            options.fetchImpl
          );
          if (created.ok) registeredTopics.push(topic.restTopic);
          else {
            actionErrors.push(
              `${topic.restTopic}: ${created.error?.message || "Webhook registration failed."}`
            );
          }
        }
      }
      for (const mismatch of registration.mismatchedTopics) {
        const updated = await updateShopifyWebhookSubscription(
          shopDomain,
          accessToken,
          { id: mismatch.subscriptionId, callbackUrl: cfg.webhookUrl },
          options.fetchImpl
        );
        if (updated.ok) updatedTopics.push(mismatch.topic);
        else {
          actionErrors.push(
            `${mismatch.topic}: ${updated.error?.message || "Webhook update failed."}`
          );
        }
      }
      errors.push(...actionErrors);
      if (registeredTopics.length > 0 || updatedTopics.length > 0) {
        const refetch = await fetchShopifyWebhookSubscriptions(
          shopDomain,
          accessToken,
          options.fetchImpl
        );
        if (refetch.ok && refetch.data) {
          subscriptions = refetch.data;
        } else {
          errors.push(
            refetch.error?.message || "Could not re-check webhook subscriptions."
          );
        }
      }
      registration = evaluateShopifyWebhookRegistrations(
        subscriptions,
        cfg.webhookUrl
      );
    }

    webhooks = {
      verified: registration.healthy,
      verifiedAt: nowIso,
      callbackUrl: cfg.webhookUrl,
      requiredTopics: registration.requiredTopics,
      registeredTopics: registration.registeredTopics,
      missingTopics: registration.missingTopics,
      mismatchedTopics: registration.mismatchedTopics,
      subscriptions,
      error:
        errors.length > 0 && !registration.healthy ? errors[0] : null,
    };
  }

  const scopeVerification = {
    verifiedAt: scopes.verifiedAt,
    verified: scopes.verified,
    grantedScopes: scopes.grantedScopes,
    missingScopes: scopes.missingScopes,
    error: scopes.error,
  };

  const statusSnapshot = {
    callbackUrl: webhooks.callbackUrl,
    requiredTopics: webhooks.requiredTopics,
    registeredTopics: webhooks.registeredTopics,
    missingTopics: webhooks.missingTopics,
    mismatchedTopics: webhooks.mismatchedTopics,
    checkedAt: webhooks.verifiedAt,
    healthy: webhooks.verified,
    error: webhooks.error,
  };

  const { error: patchErr } = await supabase
    .from("marketplace_connections")
    .update({
      webhook_verified_at: webhooks.verifiedAt,
      webhook_status: statusSnapshot,
      settings: {
        ...prevSettings,
        scopeVerification,
        // Keep the environment label accurate for existing rows without
        // changing any Shopify API behavior.
      },
      environment: "production",
    })
    .eq("id", connectionId)
    .eq("business_id", businessId);
  if (patchErr) {
    errors.push(
      `Could not save verification status: ${patchErr.message}. Apply migration 0017.`
    );
  }

  const ok =
    scopes.verified &&
    scopes.missingScopes.length === 0 &&
    webhooks.verified &&
    webhooks.missingTopics.length === 0 &&
    webhooks.mismatchedTopics.length === 0;

  return {
    ok,
    shopDomain,
    callbackUrl: cfg.webhookUrl,
    scopes,
    webhooks,
    registeredTopics,
    updatedTopics,
    errors,
    persisted: !patchErr,
    ...(ok ? {} : { error: errors[0] || "Shopify verification found missing configuration." }),
  };
}

/** Record a successfully authenticated and processed Shopify webhook delivery. */
export async function recordShopifyWebhookDelivery(
  supabase: SupabaseClient,
  params: { businessId: string; connectionId: string; topic: string }
): Promise<void> {
  const nowIso = new Date().toISOString();
  await supabase
    .from("marketplace_connections")
    .update({
      last_webhook_delivery_at: nowIso,
      last_webhook_topic: params.topic,
    })
    .eq("id", params.connectionId)
    .eq("business_id", params.businessId);
}

// Serialize publish attempts for the same inventory item + Shopify account
// inside this server process. Combined with the database claim row and SKU
// lookup, concurrent requests reuse one listing instead of creating a second
// Shopify product.
const shopifyPublishLocks = new Map<string, Promise<void>>();

async function withShopifyPublishLock<T>(
  key: string,
  task: () => Promise<T>
): Promise<T> {
  const previous = shopifyPublishLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => current);
  shopifyPublishLocks.set(key, tail);
  await previous;
  try {
    return await task();
  } finally {
    release();
    if (shopifyPublishLocks.get(key) === tail) {
      shopifyPublishLocks.delete(key);
    }
  }
}

export async function publishInventoryItemToShopify(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string,
  inventoryItemId: string,
  options: {
    status?: "ACTIVE" | "DRAFT";
    overridePrice?: number | null;
    overrideQuantity?: number | null;
    locationId?: string | null;
    existingListingId?: string | null;
    preclaimedListingId?: string | null;
    allowAdditionalListing?: boolean;
    contentOverride?: {
      title?: string;
      description?: string;
      descriptionHtml?: string;
      seoTitle?: string;
      seoDescription?: string;
      productType?: string;
      vendor?: string;
      tags?: string[];
    };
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
  return withShopifyPublishLock(`${connectionId}:${inventoryItemId}`, () =>
    publishInventoryItemToShopifyUnlocked(
      supabase,
      businessId,
      connectionId,
      inventoryItemId,
      options,
      fetchImpl
    )
  );
}

async function publishInventoryItemToShopifyUnlocked(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string,
  inventoryItemId: string,
  options: {
    status?: "ACTIVE" | "DRAFT";
    overridePrice?: number | null;
    overrideQuantity?: number | null;
    locationId?: string | null;
    existingListingId?: string | null;
    preclaimedListingId?: string | null;
    allowAdditionalListing?: boolean;
    contentOverride?: {
      title?: string;
      description?: string;
      descriptionHtml?: string;
      seoTitle?: string;
      seoDescription?: string;
      productType?: string;
      vendor?: string;
      tags?: string[];
    };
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

  const payload = applyShopifyContentOverride(
    buildShopifyCardProductPayload(
      {
        ...(item as DeckLedgerCardForShopify),
        image_url: resolvedImageUrl,
      },
      options.overridePrice,
      templateOverrides
    ),
    options.contentOverride
  );

  if (options.overrideQuantity !== undefined && options.overrideQuantity !== null) {
    if (
      !Number.isFinite(options.overrideQuantity) ||
      options.overrideQuantity < 0
    ) {
      return { ok: false, error: "Listing quantity must be a non-negative number." };
    }
    payload.availableQuantity = Math.floor(options.overrideQuantity);
  }

  // Deduplication check: query all rows for this exact (connection_id, inventory_item_id)
  // without .maybeSingle() so pre-existing duplicate rows never cause null fallback.
  const { data: existingRows } = await supabase
    .from("marketplace_listings")
    .select(
      "id, status, external_listing_id, external_product_id, external_variant_id, metadata, updated_at"
    )
    .eq("business_id", businessId)
    .eq("inventory_item_id", inventoryItemId)
    .eq("connection_id", connectionId)
    .neq("status", "ended")
    .order("updated_at", { ascending: false })
    .limit(10);

  const candidates = existingRows ?? [];
  let claimedByUs = false;
  const rowWithShopifyId =
    candidates.find(
      (r) =>
        (typeof r.external_product_id === "string" &&
          r.external_product_id.startsWith("gid://shopify/Product/")) ||
        (typeof r.external_listing_id === "string" &&
          r.external_listing_id.startsWith("gid://shopify/Product/"))
    ) ?? null;

  const canonicalExisting =
    rowWithShopifyId ??
    (options.existingListingId
      ? candidates.find((r) => r.id === options.existingListingId) ?? null
      : null) ??
    candidates[0] ??
    null;

  // An intentional additional listing must not reuse or overwrite the existing
  // canonical row. It gets its own claim row only when the caller explicitly
  // confirmed it (never on a normal publish/retry).
  let existingListing = options.allowAdditionalListing
    ? null
    : canonicalExisting;

  // Idempotent publish claim: if no local row exists yet (for example a direct
  // publish call), claim one before touching Shopify. A database uniqueness
  // guard on (connection_id, inventory_item_id) makes concurrent publishes
  // converge on one row instead of creating duplicate Shopify products/rows.
  if (!existingListing) {
    const { data: claimed, error: claimErr } = await supabase
      .from("marketplace_listings")
      .insert({
        business_id: businessId,
        inventory_item_id: inventoryItemId,
        connection_id: connectionId,
        marketplace_id: "SHOPIFY",
        sku: payload.sku,
        title: payload.title,
        listing_price: Number(payload.price),
        currency:
          (ctx.connection.currency as string | null) || item.currency || "USD",
        quantity: payload.availableQuantity,
        status: "publishing",
        metadata: options.allowAdditionalListing
          ? {
              additionalListingConfirmed: true,
              additionalListingOf: canonicalExisting?.id ?? null,
              additionalListingConfirmedAt: new Date().toISOString(),
            }
          : {},
      })
      .select(
        "id, status, external_listing_id, external_product_id, external_variant_id, metadata, updated_at"
      )
      .single();
    if (claimed) {
      existingListing = claimed;
      claimedByUs = true;
    } else if (claimErr) {
      // Another request won the race (unique violation) — re-read the winner.
      const { data: racedRows } = await supabase
        .from("marketplace_listings")
        .select(
          "id, status, external_listing_id, external_product_id, external_variant_id, metadata, updated_at"
        )
        .eq("business_id", businessId)
        .eq("inventory_item_id", inventoryItemId)
        .eq("connection_id", connectionId)
        .neq("status", "ended")
        .order("updated_at", { ascending: false })
        .limit(10);
      const raced = racedRows ?? [];
      if (options.allowAdditionalListing) {
        const racedAdditional = raced.filter(
          (r) =>
            r.metadata &&
            typeof r.metadata === "object" &&
            (r.metadata as Record<string, unknown>).additionalListingConfirmed ===
              true
        );
        existingListing =
          racedAdditional.find(
            (r) =>
              (typeof r.external_product_id === "string" &&
                r.external_product_id.startsWith("gid://shopify/Product/")) ||
              (typeof r.external_listing_id === "string" &&
                r.external_listing_id.startsWith("gid://shopify/Product/"))
          ) ??
          racedAdditional[0] ??
          null;
        if (!existingListing) {
          return {
            ok: false,
            error:
              "Another publish request for this listing is already in progress. Wait a moment and retry.",
          };
        }
      } else {
        existingListing =
          raced.find(
            (r) =>
              (typeof r.external_product_id === "string" &&
                r.external_product_id.startsWith("gid://shopify/Product/")) ||
              (typeof r.external_listing_id === "string" &&
                r.external_listing_id.startsWith("gid://shopify/Product/"))
          ) ??
          raced[0] ??
          null;
      }
    }
  }

  // Concurrency guard: only one publish may create/update the external product
  // for an unlinked placeholder row at a time. A second request reuses a
  // verified product if one already landed, otherwise asks the user to retry.
  // The listing management route claims the row as "publishing" before calling
  // this workflow, so accept that same row as our own claim.
  const preclaimedByCaller =
    Boolean(options.preclaimedListingId) &&
    existingListing?.id === options.preclaimedListingId &&
    (existingListing?.status || "").toLowerCase() === "publishing";
  if (preclaimedByCaller) {
    claimedByUs = true;
  } else if (
    !claimedByUs &&
    existingListing &&
    !existingListing.external_product_id &&
    !existingListing.external_listing_id
  ) {
    const currentStatus = (existingListing.status || "").toLowerCase();
    const updatedMs = Date.parse(existingListing.updated_at || "");
    const stalePublishing =
      currentStatus === "publishing" &&
      Number.isFinite(updatedMs) &&
      Date.now() - updatedMs > 5 * 60 * 1000;
    if (currentStatus === "publishing" && !stalePublishing) {
      return {
        ok: false,
        listingId: existingListing.id,
        error:
          "A publish request for this listing is already in progress. Wait a moment and retry.",
      };
    }
    let claimQuery = supabase
      .from("marketplace_listings")
      .update({ status: "publishing", last_error: null })
      .eq("id", existingListing.id)
      .eq("business_id", businessId);
    if (stalePublishing) {
      claimQuery = claimQuery
        .eq("status", "publishing")
        .lt("updated_at", new Date(Date.now() - 5 * 60 * 1000).toISOString());
    } else {
      claimQuery = claimQuery.in("status", ["draft", "error", "ended"]);
    }
    const { data: claimedRows } = await claimQuery.select("id");
    if (claimedRows && claimedRows.length > 0) {
      claimedByUs = true;
    } else {
      const { data: freshRows } = await supabase
        .from("marketplace_listings")
        .select(
          "id, status, external_listing_id, external_product_id, external_variant_id, metadata, updated_at"
        )
        .eq("business_id", businessId)
        .eq("inventory_item_id", inventoryItemId)
        .eq("connection_id", connectionId)
        .neq("status", "ended")
        .order("updated_at", { ascending: false })
        .limit(10);
      const freshWithProduct = (freshRows ?? []).find(
        (r) =>
          (typeof r.external_product_id === "string" &&
            r.external_product_id.startsWith("gid://shopify/Product/")) ||
          (typeof r.external_listing_id === "string" &&
            r.external_listing_id.startsWith("gid://shopify/Product/"))
      );
      if (freshWithProduct) {
        existingListing = freshWithProduct;
      } else {
        return {
          ok: false,
          listingId: existingListing.id,
          error:
            "A publish request for this listing is already in progress. Wait a moment and retry.",
        };
      }
    }
  }

  // Resolve Shopify Product GID strictly scoped to this Shopify connection.
  // Never inherit item.marketplace_listing_id from another Shopify store!
  let existingShopifyProductId =
    (typeof existingListing?.external_product_id === "string" &&
    existingListing.external_product_id.startsWith("gid://shopify/Product/")
      ? existingListing.external_product_id
      : null) ||
    (typeof existingListing?.external_listing_id === "string" &&
    existingListing.external_listing_id.startsWith("gid://shopify/Product/")
      ? existingListing.external_listing_id
      : null);

  let discoveredVariantId: string | null = null;
  let discoveredInvItemId: string | null = null;

  // Idempotent guard: before creating a brand-new Shopify product, check if an
  // exact-SKU variant already exists on THIS Shopify store.
  if (!existingShopifyProductId && payload.sku) {
    const skuLookup = await findShopifyProductBySku(
      ctx.shopDomain,
      ctx.accessToken,
      payload.sku,
      fetchImpl
    );
    if (skuLookup.ok && skuLookup.data?.match) {
      existingShopifyProductId = skuLookup.data.match.productId;
      discoveredVariantId = skuLookup.data.match.variantId;
      discoveredInvItemId = skuLookup.data.match.inventoryItemId;
    }
  }

  const nowIso = new Date().toISOString();

  if (existingShopifyProductId) {
    const syncMeta =
      (existingListing?.metadata as Record<string, unknown> | null) ?? {};
    const existingVariantId =
      existingListing?.external_variant_id ||
      discoveredVariantId ||
      (typeof syncMeta.shopifyVariantId === "string"
        ? syncMeta.shopifyVariantId
        : null);
    const existingInvItemId =
      discoveredInvItemId ||
      (typeof syncMeta.shopifyInventoryItemId === "string"
        ? syncMeta.shopifyInventoryItemId
        : null);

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
          marketplace_id: "SHOPIFY",
          external_listing_id: upd.data.productId,
          external_product_id: upd.data.productId,
          external_variant_id: upd.data.variantId,
          sku: payload.sku,
          title: payload.title,
          listing_price: Number(payload.price),
          quantity: payload.availableQuantity,
          status: desiredStatus === "ACTIVE" ? "active" : "draft",
          last_synced_at: nowIso,
          last_error: null,
          metadata: updatedMeta,
        })
        .eq("id", existingListing.id)
        .eq("business_id", businessId);
    } else {
      // Re-check for a local row created while the Shopify update was in flight.
      const { data: lateRows } = await supabase
        .from("marketplace_listings")
        .select("id")
        .eq("business_id", businessId)
        .eq("inventory_item_id", inventoryItemId)
        .eq("connection_id", connectionId)
        .neq("status", "ended")
        .order("updated_at", { ascending: false })
        .limit(1);
      const lateListingId = lateRows?.[0]?.id;
      if (lateListingId) {
        listingRowId = lateListingId;
        await supabase
          .from("marketplace_listings")
          .update({
            marketplace_id: "SHOPIFY",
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
          .eq("id", lateListingId)
          .eq("business_id", businessId);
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
              (ctx.connection.currency as string | null) ||
              item.currency ||
              "USD",
            quantity: payload.availableQuantity,
            status: desiredStatus === "ACTIVE" ? "active" : "draft",
            last_synced_at: nowIso,
            metadata: updatedMeta,
          })
          .select("id")
          .single();
        listingRowId = insertedBackfill?.id;
      }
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
    if (existingListing?.id) {
      await supabase
        .from("marketplace_listings")
        .update({
          status: "error",
          last_error: created.error?.message || "Failed to create Shopify product.",
        })
        .eq("id", existingListing.id)
        .eq("business_id", businessId);
    }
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

  const listingPayload = {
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
    last_error: null,
    metadata: {
      ...((existingListing?.metadata as Record<string, unknown> | null) ?? {}),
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
      mappingNeedsReview: false,
      mappingReviewReason: null,
    },
  };

  let finalListingId: string | undefined =
    existingListing?.id ?? options.existingListingId ?? undefined;

  if (finalListingId) {
    const { error: updateErr } = await supabase
      .from("marketplace_listings")
      .update({ marketplace_id: "SHOPIFY", ...listingPayload })
      .eq("id", finalListingId)
      .eq("business_id", businessId);
    if (updateErr) {
      // If the staged row disappeared, reuse any current row before inserting.
      const { data: currentRows } = await supabase
        .from("marketplace_listings")
        .select("id")
        .eq("business_id", businessId)
        .eq("inventory_item_id", inventoryItemId)
        .eq("connection_id", connectionId)
        .neq("status", "ended")
        .order("updated_at", { ascending: false })
        .limit(1);
      const currentId = currentRows?.[0]?.id;
      if (currentId) {
        finalListingId = currentId;
        await supabase
          .from("marketplace_listings")
          .update({ marketplace_id: "SHOPIFY", ...listingPayload })
          .eq("id", currentId)
          .eq("business_id", businessId);
      }
    }
  } else {
    const { data: inserted } = await supabase
      .from("marketplace_listings")
      .insert({
        business_id: businessId,
        inventory_item_id: inventoryItemId,
        connection_id: connectionId,
        marketplace_id: "SHOPIFY",
        ...listingPayload,
      })
      .select("id")
      .single();
    finalListingId = inserted?.id;
  }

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
    listingId: finalListingId,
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

export interface ShopifyMappingRepairResult {
  ok: boolean;
  inspected: number;
  repaired: number;
  alreadyValid: number;
  needsManualReview: number;
  flaggedItems: Array<{
    listingId: string;
    inventoryItemId: string | null;
    sku: string;
    reason: string;
  }>;
  errors: string[];
}

/**
 * Inspects all non-ended Shopify listings for a connection and repairs missing
 * Shopify product, variant, inventory item, and location mappings using
 * Shopify Admin GraphQL APIs without creating new products or guessing IDs.
 */
export async function repairShopifyListingMappings(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string,
  fetchImpl?: FetchLike
): Promise<ShopifyMappingRepairResult> {
  const ctx = await getValidShopifyConnection(supabase, businessId, connectionId);
  if (!ctx.ok || !ctx.shopDomain || !ctx.accessToken || !ctx.connection) {
    return {
      ok: false,
      inspected: 0,
      repaired: 0,
      alreadyValid: 0,
      needsManualReview: 0,
      flaggedItems: [],
      errors: [ctx.error || "Shopify connection is not authorized."],
    };
  }

  const settings =
    (ctx.connection.settings as Record<string, unknown> | null) ?? {};
  let defaultLocationId =
    typeof settings.defaultLocationId === "string" && settings.defaultLocationId
      ? settings.defaultLocationId
      : null;

  // If no default location is cached yet, fetch active locations from Shopify.
  if (!defaultLocationId) {
    const locSync = await syncShopifyStoreAndLocations(
      supabase,
      businessId,
      connectionId,
      fetchImpl
    );
    if (locSync.ok && locSync.defaultLocationId) {
      defaultLocationId = locSync.defaultLocationId;
    }
  }

  const { data: listings, error: listErr } = await supabase
    .from("marketplace_listings")
    .select(
      "id, inventory_item_id, sku, external_listing_id, external_product_id, external_variant_id, status, metadata"
    )
    .eq("business_id", businessId)
    .eq("connection_id", connectionId)
    .in("status", ["active", "draft", "error", "publishing"]);

  if (listErr) {
    return {
      ok: false,
      inspected: 0,
      repaired: 0,
      alreadyValid: 0,
      needsManualReview: 0,
      flaggedItems: [],
      errors: [listErr.message],
    };
  }

  let inspected = 0;
  let repaired = 0;
  let alreadyValid = 0;
  let needsManualReview = 0;
  const flaggedItems: ShopifyMappingRepairResult["flaggedItems"] = [];
  const errors: string[] = [];
  const nowIso = new Date().toISOString();

  for (const row of listings ?? []) {
    inspected += 1;
    const meta = (row.metadata as Record<string, unknown> | null) ?? {};
    const productId =
      (typeof row.external_product_id === "string" &&
      row.external_product_id.startsWith("gid://shopify/Product/")
        ? row.external_product_id
        : null) ||
      (typeof row.external_listing_id === "string" &&
      row.external_listing_id.startsWith("gid://shopify/Product/")
        ? row.external_listing_id
        : null) ||
      (typeof meta.shopifyProductId === "string" &&
      meta.shopifyProductId.startsWith("gid://shopify/Product/")
        ? meta.shopifyProductId
        : null);

    const existingVariantId =
      (typeof row.external_variant_id === "string" && row.external_variant_id
        ? row.external_variant_id
        : null) ||
      (typeof meta.shopifyVariantId === "string" && meta.shopifyVariantId
        ? meta.shopifyVariantId
        : null);
    const existingInvItemId =
      typeof meta.shopifyInventoryItemId === "string" &&
      meta.shopifyInventoryItemId
        ? meta.shopifyInventoryItemId
        : null;
    const existingLocId =
      defaultLocationId ||
      (typeof meta.shopifyLocationId === "string" && meta.shopifyLocationId
        ? meta.shopifyLocationId
        : null);

    if (productId && existingVariantId && existingInvItemId && existingLocId) {
      alreadyValid += 1;
      continue;
    }

    let resolved: Awaited<ReturnType<typeof fetchShopifyProductMapping>>["data"] =
      null;
    let reviewReason: string | null = null;

    if (productId) {
      const inspectRes = await fetchShopifyProductMapping(
        ctx.shopDomain,
        ctx.accessToken,
        productId,
        row.sku,
        fetchImpl
      );
      if (!inspectRes.ok) {
        errors.push(
          `${row.sku}: ${inspectRes.error?.message || "Failed to query Shopify product"}`
        );
        continue;
      }
      if (!inspectRes.data) {
        reviewReason = `Shopify product ${productId} no longer exists in ${ctx.shopDomain}. Manual review required.`;
      } else if (!inspectRes.data.variantId || !inspectRes.data.inventoryItemId) {
        reviewReason =
          "Shopify product has multiple variants that do not match this SKU unambiguously. Manual review required.";
      } else {
        resolved = inspectRes.data;
      }
    } else if (row.sku) {
      const skuRes = await findShopifyProductBySku(
        ctx.shopDomain,
        ctx.accessToken,
        row.sku,
        fetchImpl
      );
      if (!skuRes.ok) {
        errors.push(
          `${row.sku}: ${skuRes.error?.message || "Failed to look up SKU in Shopify"}`
        );
        continue;
      }
      if (skuRes.data?.match?.inventoryItemId) {
        resolved = skuRes.data.match;
      } else if ((skuRes.data?.ambiguousCount ?? 0) > 1) {
        reviewReason = `Multiple Shopify variants share SKU ${row.sku}. Manual review required before linking.`;
      } else {
        reviewReason = `No matching Shopify product found for SKU ${row.sku}. Republish or link manually.`;
      }
    } else {
      reviewReason = "Listing is missing both Shopify product ID and SKU.";
    }

    if (!resolved || !resolved.inventoryItemId) {
      needsManualReview += 1;
      const reason =
        reviewReason || "Could not verify Shopify inventory item mapping.";
      flaggedItems.push({
        listingId: row.id,
        inventoryItemId: row.inventory_item_id ?? null,
        sku: row.sku || "",
        reason,
      });
      await supabase
        .from("marketplace_listings")
        .update({
          last_error: reason,
          metadata: {
            ...meta,
            mappingNeedsReview: true,
            mappingReviewReason: reason,
          },
        })
        .eq("id", row.id)
        .eq("business_id", businessId);
      continue;
    }

    const verifiedLocationId =
      existingLocId || resolved.locationIds[0] || null;

    await supabase
      .from("marketplace_listings")
      .update({
        external_listing_id: resolved.productId,
        external_product_id: resolved.productId,
        external_variant_id: resolved.variantId,
        last_synced_at: nowIso,
        last_error: verifiedLocationId
          ? null
          : "Shopify location is not configured. Select a default location in Shopify settings.",
        metadata: {
          ...meta,
          shopifyProductId: resolved.productId,
          shopifyVariantId: resolved.variantId,
          shopifyInventoryItemId: resolved.inventoryItemId,
          shopifyHandle: resolved.handle,
          shopifyStatus: resolved.status,
          shopifyLocationId: verifiedLocationId,
          shopDomain: ctx.shopDomain,
          mappingNeedsReview: !verifiedLocationId,
          mappingReviewReason: verifiedLocationId
            ? null
            : "Shopify location is not configured.",
        },
      })
      .eq("id", row.id)
      .eq("business_id", businessId);

    if (verifiedLocationId) {
      repaired += 1;
      try {
        await supabase
          .from("inventory_conflicts")
          .update({
            status: "resolved",
            resolved_at: nowIso,
            details: {
              resolution:
                "Shopify product, variant, and inventory item mapping verified and repaired.",
            },
          })
          .eq("business_id", businessId)
          .eq("listing_id", row.id)
          .eq("status", "open")
          .eq("conflict_type", "sync_failure");
      } catch {
        // Non-fatal if conflict table is unavailable.
      }
    } else {
      needsManualReview += 1;
      flaggedItems.push({
        listingId: row.id,
        inventoryItemId: row.inventory_item_id ?? null,
        sku: row.sku || "",
        reason: "Shopify default location is not configured.",
      });
    }
  }

  return {
    ok: errors.length === 0,
    inspected,
    repaired,
    alreadyValid,
    needsManualReview,
    flaggedItems,
    errors,
  };
}

/**
 * Pushes current DeckLedger available stock (`quantity - reserved_quantity`)
 * to all linked Shopify listings for this connection (DeckLedger = source of truth).
 * Verifies mappings before overwriting Shopify inventory and avoids concurrent runs.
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
  repairedMappings?: number;
  skippedUnmapped?: number;
  errors: string[];
}> {
  const ctx = await getValidShopifyConnection(supabase, businessId, connectionId);
  if (!ctx.ok || !ctx.shopDomain || !ctx.accessToken || !ctx.connection) {
    return {
      ok: false,
      synced: 0,
      failed: 0,
      errors: [ctx.error || "Unauthorized"],
    };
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
      "id, inventory_item_id, connection_id, status, quantity, sku, external_listing_id, external_product_id, external_variant_id, external_offer_id, metadata, last_synced_at, created_at, inventory:inventory_items(quantity, reserved_quantity)"
    )
    .eq("business_id", businessId)
    .eq("connection_id", connectionId)
    .in("status", ["active", "draft", "error"]);

  // Shared-stock guard: split available stock across all active listings of
  // each inventory item, including listings on other connected accounts. Any
  // duplicate active row on this account is allocated zero stock.
  const itemIds = Array.from(
    new Set(
      (listings ?? [])
        .map((row) => row.inventory_item_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0)
    )
  );
  const allocationByListing = new Map<
    string,
    ReturnType<typeof allocateSharedListingStock>[number]
  >();
  if (itemIds.length > 0) {
    const { data: allActive } = await supabase
      .from("marketplace_listings")
      .select(
        "id, inventory_item_id, connection_id, status, quantity, external_listing_id, external_product_id, external_variant_id, external_offer_id, metadata, last_synced_at, created_at"
      )
      .eq("business_id", businessId)
      .in("inventory_item_id", itemIds)
      .eq("status", "active");
    const activeByItem = new Map<string, typeof allActive>();
    for (const active of allActive ?? []) {
      if (!active.inventory_item_id) continue;
      const group = activeByItem.get(active.inventory_item_id) ?? [];
      group.push(active);
      activeByItem.set(active.inventory_item_id, group);
    }
    for (const row of listings ?? []) {
      if ((row.status || "").toLowerCase() !== "active") continue;
      const invRecord = Array.isArray(row.inventory)
        ? row.inventory[0]
        : row.inventory;
      const available = Math.max(
        0,
        Number(invRecord?.quantity ?? 0) -
          Number(invRecord?.reserved_quantity ?? 0)
      );
      const targets = allocateSharedListingStock({
        availableQuantity: available,
        listings: activeByItem.get(row.inventory_item_id) ?? [],
        reason: "shared_inventory_sync",
      });
      for (const target of targets) {
        allocationByListing.set(target.listingId, target);
      }
    }
  }

  let synced = 0;
  let failed = 0;
  let repairedMappings = 0;
  let skippedUnmapped = 0;
  const errors: string[] = [];
  const nowIso = new Date().toISOString();

  for (const row of listings ?? []) {
    const meta = (row.metadata as Record<string, unknown> | null) ?? {};
    let invItemId =
      typeof meta.shopifyInventoryItemId === "string" &&
      meta.shopifyInventoryItemId
        ? meta.shopifyInventoryItemId
        : null;
    let variantId =
      (typeof row.external_variant_id === "string" && row.external_variant_id
        ? row.external_variant_id
        : null) ||
      (typeof meta.shopifyVariantId === "string" && meta.shopifyVariantId
        ? meta.shopifyVariantId
        : null);
    let productId =
      (typeof row.external_product_id === "string" &&
      row.external_product_id.startsWith("gid://shopify/Product/")
        ? row.external_product_id
        : null) ||
      (typeof row.external_listing_id === "string" &&
      row.external_listing_id.startsWith("gid://shopify/Product/")
        ? row.external_listing_id
        : null) ||
      (typeof meta.shopifyProductId === "string" &&
      meta.shopifyProductId.startsWith("gid://shopify/Product/")
        ? meta.shopifyProductId
        : null);

    // Attempt verified on-demand repair when inventory item ID is missing
    if (!invItemId && productId) {
      const inspectRes = await fetchShopifyProductMapping(
        ctx.shopDomain,
        ctx.accessToken,
        productId,
        row.sku,
        fetchImpl
      );
      if (inspectRes.ok && inspectRes.data?.inventoryItemId) {
        productId = inspectRes.data.productId;
        variantId = inspectRes.data.variantId ?? variantId;
        invItemId = inspectRes.data.inventoryItemId;
        repairedMappings += 1;
      }
    }

    // Always respect the connection's currently selected default Shopify location first
    const locId =
      defaultLocationId ||
      (typeof meta.shopifyLocationId === "string" && meta.shopifyLocationId
        ? meta.shopifyLocationId
        : null);

    // Never overwrite Shopify inventory until both inventoryItemId and locationId are verified
    if (!invItemId || !locId) {
      skippedUnmapped += 1;
      failed += 1;
      const reason = !invItemId
        ? "Shopify listing is missing its verified inventory item mapping. Run Repair Mappings."
        : "Shopify default inventory location is not configured.";
      errors.push(`${row.sku}: ${reason}`);
      await supabase
        .from("marketplace_listings")
        .update({
          last_error: reason,
          metadata: {
            ...meta,
            mappingNeedsReview: !invItemId,
            mappingReviewReason: reason,
          },
        })
        .eq("id", row.id);
      continue;
    }

    const invRecord = Array.isArray(row.inventory)
      ? row.inventory[0]
      : row.inventory;
    const available = Math.max(
      0,
      Number(invRecord?.quantity ?? 0) - Number(invRecord?.reserved_quantity ?? 0)
    );
    const target = allocationByListing.get(row.id);
    const rowStatus = (row.status || "").toLowerCase();
    const targetQuantity = target
      ? target.targetQuantity
      : rowStatus === "active"
        ? available
        : 0;

    const baselineQuantity =
      row.last_synced_at &&
      typeof row.quantity === "number" &&
      Number.isFinite(row.quantity)
        ? Math.max(0, Math.floor(row.quantity))
        : null;
    const res = await setShopifyInventoryQuantity(
      ctx.shopDomain,
      ctx.accessToken,
      invItemId,
      locId,
      targetQuantity,
      fetchImpl,
      { expectedQuantity: baselineQuantity }
    );

    if (res.ok) {
      synced += 1;
      logEvent("info", "shopify_inventory_synced", {
        category: "marketplace_api",
        provider: "shopify",
        businessId,
        connectionId,
        listingId: row.id,
        sku: row.sku,
        shopDomain: ctx.shopDomain,
        updated: res.data?.updated ?? false,
        skipped: res.data?.skipped ?? false,
        previousQuantity: res.data?.previousQuantity ?? null,
        targetQuantity,
      });
      await supabase
        .from("marketplace_listings")
        .update({
          ...(productId
            ? { external_listing_id: productId, external_product_id: productId }
            : {}),
          ...(variantId ? { external_variant_id: variantId } : {}),
          quantity: targetQuantity,
          last_synced_at: nowIso,
          last_error: null,
          metadata: {
            ...meta,
            ...(productId ? { shopifyProductId: productId } : {}),
            ...(variantId ? { shopifyVariantId: variantId } : {}),
            shopifyInventoryItemId: invItemId,
            shopifyLocationId: locId,
            mappingNeedsReview: false,
            mappingReviewReason: null,
            duplicateStockGuard: Boolean(target?.isDuplicate),
          },
        })
        .eq("id", row.id);
      try {
        await supabase
          .from("inventory_conflicts")
          .update({
            status: "resolved",
            resolved_at: nowIso,
            details: {
              resolution: "Shopify confirmed updated inventory quantity.",
            },
          })
          .eq("business_id", businessId)
          .eq("listing_id", row.id)
          .eq("status", "open")
          .in("conflict_type", ["sync_failure", "quantity_mismatch"]);
      } catch {
        // Non-fatal.
      }
    } else {
      failed += 1;
      const msg = `${row.sku}: ${res.error?.message || "Sync error"}`;
      errors.push(msg);
      if (res.error?.code === "SHOPIFY_INVENTORY_CONFLICT") {
        await recordInventoryConflict(supabase, {
          businessId,
          listingId: row.id,
          connectionId,
          inventoryItemId: row.inventory_item_id ?? null,
          conflictType: "quantity_mismatch",
          severity: "warning",
          details: {
            sku: row.sku,
            shopDomain: ctx.shopDomain,
            targetQuantity,
            error: res.error.message,
            ...(res.error.details ?? {}),
          },
        });
        logEvent("warn", "shopify_inventory_conflict", {
          category: "marketplace_api",
          provider: "shopify",
          businessId,
          connectionId,
          listingId: row.id,
          sku: row.sku,
          shopDomain: ctx.shopDomain,
          targetQuantity,
          message: res.error.message,
          ...(res.error.details ?? {}),
        });
      }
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

  return {
    ok: failed === 0,
    synced,
    failed,
    repairedMappings,
    skippedUnmapped,
    errors,
  };
}

/**
 * Pushes the authoritative available quantity for one Shopify listing and only
 * reports success after Shopify confirms the inventory change.
 * Attempts verified mapping lookup if shopifyInventoryItemId is missing.
 */
export async function syncShopifyListingQuantity(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connectionId: string;
    listingId: string;
    availableQuantity: number;
    fetchImpl?: FetchLike;
  }
): Promise<{ ok: boolean; error?: string; retryable?: boolean }> {
  const ctx = await getValidShopifyConnection(
    supabase,
    params.businessId,
    params.connectionId
  );
  if (!ctx.ok || !ctx.shopDomain || !ctx.accessToken || !ctx.connection) {
    return {
      ok: false,
      error: ctx.error || "Shopify connection is not authorized.",
      retryable: !ctx.needsReconnect,
    };
  }

  const settings =
    (ctx.connection.settings as Record<string, unknown> | null) ?? {};
  const defaultLocationId =
    typeof settings.defaultLocationId === "string" && settings.defaultLocationId
      ? settings.defaultLocationId
      : null;

  const { data: listing, error: listErr } = await supabase
    .from("marketplace_listings")
    .select(
      "id, sku, inventory_item_id, quantity, last_synced_at, external_listing_id, external_product_id, external_variant_id, metadata"
    )
    .eq("id", params.listingId)
    .eq("business_id", params.businessId)
    .maybeSingle();
  if (listErr || !listing) {
    return {
      ok: false,
      error: listErr?.message || "Listing not found.",
      retryable: false,
    };
  }

  const row = listing as {
    id: string;
    sku?: string | null;
    inventory_item_id?: string | null;
    quantity?: number | null;
    last_synced_at?: string | null;
    external_listing_id?: string | null;
    external_product_id?: string | null;
    external_variant_id?: string | null;
    metadata?: Record<string, unknown> | null;
  };
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  let invItemId =
    typeof meta.shopifyInventoryItemId === "string" &&
    meta.shopifyInventoryItemId
      ? meta.shopifyInventoryItemId
      : null;
  let variantId =
    (typeof row.external_variant_id === "string" && row.external_variant_id
      ? row.external_variant_id
      : null) ||
    (typeof meta.shopifyVariantId === "string" && meta.shopifyVariantId
      ? meta.shopifyVariantId
      : null);
  let productId =
    (typeof row.external_product_id === "string" &&
    row.external_product_id.startsWith("gid://shopify/Product/")
      ? row.external_product_id
      : null) ||
    (typeof row.external_listing_id === "string" &&
    row.external_listing_id.startsWith("gid://shopify/Product/")
      ? row.external_listing_id
      : null) ||
    (typeof meta.shopifyProductId === "string" &&
    meta.shopifyProductId.startsWith("gid://shopify/Product/")
      ? meta.shopifyProductId
      : null);

  // Self-heal missing Shopify inventory item mapping via Admin GraphQL before failing
  if (!invItemId && productId) {
    const inspectRes = await fetchShopifyProductMapping(
      ctx.shopDomain,
      ctx.accessToken,
      productId,
      row.sku,
      params.fetchImpl
    );
    if (inspectRes.ok && inspectRes.data?.inventoryItemId) {
      productId = inspectRes.data.productId;
      variantId = inspectRes.data.variantId ?? variantId;
      invItemId = inspectRes.data.inventoryItemId;
    }
  }

  const locId =
    defaultLocationId ||
    (typeof meta.shopifyLocationId === "string" && meta.shopifyLocationId
      ? meta.shopifyLocationId
      : null);

  if (!invItemId) {
    return {
      ok: false,
      error:
        "Shopify listing is missing its inventory item mapping. Run Repair Connection in Marketplaces.",
      retryable: false,
    };
  }
  if (!locId) {
    return {
      ok: false,
      error:
        "Shopify location is not configured. Select a default location in Shopify settings.",
      retryable: false,
    };
  }

  const safeQty = Math.max(0, Math.floor(params.availableQuantity));
  const baselineQuantity =
    row.last_synced_at &&
    typeof row.quantity === "number" &&
    Number.isFinite(row.quantity)
      ? Math.max(0, Math.floor(row.quantity))
      : null;
  const res = await setShopifyInventoryQuantity(
    ctx.shopDomain,
    ctx.accessToken,
    invItemId,
    locId,
    safeQty,
    params.fetchImpl,
    { expectedQuantity: baselineQuantity, verifyQuantity: true }
  );
  if (!res.ok) {
    if (res.error?.code === "SHOPIFY_INVENTORY_CONFLICT") {
      await recordInventoryConflict(supabase, {
        businessId: params.businessId,
        listingId: params.listingId,
        connectionId: params.connectionId,
        inventoryItemId: row.inventory_item_id ?? null,
        conflictType: "quantity_mismatch",
        severity: "warning",
        details: {
          sku: row.sku ?? null,
          shopDomain: ctx.shopDomain,
          targetQuantity: safeQty,
          error: res.error.message,
          ...(res.error.details ?? {}),
        },
      });
      logEvent("warn", "shopify_inventory_conflict", {
        category: "marketplace_api",
        provider: "shopify",
        businessId: params.businessId,
        connectionId: params.connectionId,
        listingId: params.listingId,
        sku: row.sku ?? null,
        shopDomain: ctx.shopDomain,
        targetQuantity: safeQty,
        message: res.error.message,
        ...(res.error.details ?? {}),
      });
    }
    return {
      ok: false,
      error:
        res.error?.message || "Shopify did not confirm the inventory update.",
      retryable: res.error?.retryable ?? true,
    };
  }

  logEvent("info", "shopify_inventory_synced", {
    category: "marketplace_api",
    provider: "shopify",
    businessId: params.businessId,
    connectionId: params.connectionId,
    listingId: params.listingId,
    sku: row.sku ?? null,
    shopDomain: ctx.shopDomain,
    updated: res.data?.updated ?? false,
    skipped: res.data?.skipped ?? false,
    previousQuantity: res.data?.previousQuantity ?? null,
    targetQuantity: safeQty,
  });

  const nowIso = new Date().toISOString();
  const { error: patchErr } = await supabase
    .from("marketplace_listings")
    .update({
      ...(productId
        ? { external_listing_id: productId, external_product_id: productId }
        : {}),
      ...(variantId ? { external_variant_id: variantId } : {}),
      quantity: safeQty,
      last_synced_at: nowIso,
      last_error: null,
      metadata: {
        ...meta,
        ...(productId ? { shopifyProductId: productId } : {}),
        ...(variantId ? { shopifyVariantId: variantId } : {}),
        shopifyInventoryItemId: invItemId,
        shopifyLocationId: locId,
        mappingNeedsReview: false,
        mappingReviewReason: null,
        soldOutAt: safeQty === 0 ? nowIso : null,
      },
    })
    .eq("id", params.listingId)
    .eq("business_id", params.businessId);
  if (patchErr) {
    return {
      ok: false,
      error: `Shopify confirmed the update but the listing record could not be saved: ${patchErr.message}`,
      retryable: true,
    };
  }
  return { ok: true };
}

/**
 * Processes one Shopify order payload (webhook REST payload or GraphQL node).
 */
export async function processShopifyOrderPayload(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connectionId: string;
    rawOrder: unknown;
  }
): Promise<{
  ok: boolean;
  imported: number;
  updated: number;
  stockDeducted: number;
  stockRestored: number;
  oversoldQuantity: number;
  syncQueued: number;
  error?: string;
}> {
  const order = normalizeShopifyOrder(params.rawOrder);
  if (!order.externalOrderId) {
    return {
      ok: false,
      imported: 0,
      updated: 0,
      stockDeducted: 0,
      stockRestored: 0,
      oversoldQuantity: 0,
      syncQueued: 0,
      error: "Shopify order payload is missing an order identifier.",
    };
  }
  const result = await processMarketplaceOrder(supabase, {
    businessId: params.businessId,
    connectionId: params.connectionId,
    order,
  });
  return {
    ok: result.ok,
    imported: result.created ? 1 : 0,
    updated: result.updated ? 1 : 0,
    stockDeducted: result.stockDeducted,
    stockRestored: result.stockRestored,
    oversoldQuantity: result.oversoldQuantity,
    syncQueued: result.syncQueued,
    error: result.error,
  };
}

const ORDER_SYNC_OVERLAP_MS = 5 * 60 * 1000;
const DEFAULT_ORDER_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;

function parseSyncTime(value: unknown): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Uses the stored order cursor when present, falls back to the last successful
 * sync (with a conservative first-run lookback), and overlaps by 5 minutes so
 * late updates and refunds are recovered without skipping missed orders.
 */
function resolveShopifyOrderSyncSince(
  connection: Record<string, unknown>
): { sinceIso: string; source: string } {
  const settings = (connection.settings ?? {}) as Record<string, unknown>;
  const nowMs = Date.now();
  const cursorMs = parseSyncTime(settings.ordersSyncSince);
  if (cursorMs !== null) {
    return {
      sinceIso: new Date(cursorMs - ORDER_SYNC_OVERLAP_MS).toISOString(),
      source: "ordersSyncSince",
    };
  }
  const legacyMs =
    parseSyncTime(connection.last_successful_sync_at) ??
    parseSyncTime(connection.last_synced_at);
  const initialMs = nowMs - DEFAULT_ORDER_LOOKBACK_MS;
  const chosenMs = legacyMs !== null ? Math.min(legacyMs, initialMs) : initialMs;
  return {
    sinceIso: new Date(chosenMs - ORDER_SYNC_OVERLAP_MS).toISOString(),
    source: legacyMs !== null ? "last_sync_overlap" : "initial_lookback",
  };
}

/**
 * Polls every page of Shopify orders and processes each through the central
 * inventory engine. Deduplicates by order event + external order ID, and
 * restores stock for cancellations/refunds according to their restock effect.
 * The stored cursor only advances when every fetched order succeeds.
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
  failed: number;
  partial: boolean;
  stockDeducted: number;
  stockRestored: number;
  pages: number;
  sinceIso?: string;
  error?: string;
}> {
  const empty = {
    imported: 0,
    updated: 0,
    failed: 0,
    partial: false,
    stockDeducted: 0,
    stockRestored: 0,
    pages: 0,
  };
  const ctx = await getValidShopifyConnection(supabase, businessId, connectionId);
  if (!ctx.ok || !ctx.shopDomain || !ctx.accessToken) {
    return { ok: false, ...empty, error: ctx.error };
  }

  const connection = (ctx.connection ?? {}) as Record<string, unknown>;
  const settings = { ...((connection.settings as Record<string, unknown> | null) ?? {}) };
  const { sinceIso, source } = resolveShopifyOrderSyncSince(connection);
  const queryFilter = `updated_at:>=${sinceIso}`;
  const nowIso = new Date().toISOString();

  const logResult = async (
    status: "completed" | "partial" | "failed",
    errorMessage: string | null,
    details: Record<string, unknown>
  ) => {
    await supabase.from("marketplace_sync_logs").insert({
      business_id: businessId,
      connection_id: connectionId,
      provider: "shopify",
      sync_type: "orders",
      status,
      items_processed: Number(details.imported ?? 0) + Number(details.updated ?? 0),
      items_failed: Number(details.failed ?? 0),
      error_message: errorMessage,
      details,
      completed_at: nowIso,
    });
  };

  const ordersRes = await fetchShopifyOrders(
    ctx.shopDomain,
    ctx.accessToken,
    100,
    queryFilter,
    fetchImpl,
    { maxPages: 50 }
  );

  if (!ordersRes.ok || !ordersRes.data) {
    const errorMessage =
      ordersRes.error?.message || "Failed to fetch Shopify orders.";
    await supabase
      .from("marketplace_connections")
      .update({ last_error: errorMessage, last_sync_attempt_at: nowIso })
      .eq("id", connectionId)
      .eq("business_id", businessId);
    await logResult("failed", errorMessage, {
      ...empty,
      pages: ordersRes.pages ?? 0,
      sinceIso,
      cursorSource: source,
    });
    return {
      ok: false,
      ...empty,
      pages: ordersRes.pages ?? 0,
      sinceIso,
      error: errorMessage,
    };
  }

  let imported = 0;
  let updated = 0;
  let failed = 0;
  let stockDeducted = 0;
  let stockRestored = 0;
  const errors: string[] = [];

  for (const order of ordersRes.data) {
    const res = await processShopifyOrderPayload(supabase, {
      businessId,
      connectionId,
      rawOrder: order,
    });
    imported += res.imported;
    updated += res.updated;
    stockDeducted += res.stockDeducted;
    stockRestored += res.stockRestored;
    if (!res.ok) {
      failed += 1;
      errors.push(
        `${order.name || order.id}: ${res.error || "Shopify order processing failed."}`
      );
    }
  }

  const pages = ordersRes.pages ?? 0;
  if (failed > 0) {
    const errorMessage = `${failed} Shopify order(s) failed: ${errors[0]}`;
    await supabase
      .from("marketplace_connections")
      .update({ last_error: errorMessage, last_sync_attempt_at: nowIso })
      .eq("id", connectionId)
      .eq("business_id", businessId);
    await logResult("partial", errorMessage, {
      imported,
      updated,
      failed,
      stockDeducted,
      stockRestored,
      pages,
      sinceIso,
      cursorSource: source,
      errors: errors.slice(0, 5),
    });
    return {
      ok: false,
      imported,
      updated,
      failed,
      partial: true,
      stockDeducted,
      stockRestored,
      pages,
      sinceIso,
      error: errorMessage,
    };
  }

  const cursorResult = await supabase
    .from("marketplace_connections")
    .update({
      settings: { ...settings, ordersSyncSince: nowIso },
      last_synced_at: nowIso,
      last_successful_sync_at: nowIso,
      last_sync_attempt_at: nowIso,
      last_error: null,
    })
    .eq("id", connectionId)
    .eq("business_id", businessId);
  if (cursorResult.error) {
    const errorMessage = `Shopify orders synced but the order cursor could not be saved: ${cursorResult.error.message}`;
    return {
      ok: false,
      imported,
      updated,
      failed,
      partial: true,
      stockDeducted,
      stockRestored,
      pages,
      sinceIso,
      error: errorMessage,
    };
  }

  await logResult("completed", null, {
    imported,
    updated,
    failed: 0,
    stockDeducted,
    stockRestored,
    pages,
    sinceIso,
    cursorSource: source,
  });

  return {
    ok: true,
    imported,
    updated,
    failed: 0,
    partial: false,
    stockDeducted,
    stockRestored,
    pages,
    sinceIso,
  };
}
