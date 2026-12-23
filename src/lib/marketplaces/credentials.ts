import type { SupabaseClient } from "@supabase/supabase-js";
import {
  decryptMarketplaceToken,
  encryptMarketplaceToken,
} from "@/lib/marketplaces/crypto";
import {
  refreshEbayAccessToken,
  type FetchLike,
} from "@/lib/marketplaces/ebay-api";
import { refreshSquareAccessToken } from "@/lib/marketplaces/square-api";
import {
  fetchWixClientCredentialsToken,
  refreshWixAccessToken,
} from "@/lib/marketplaces/wix-api";

export interface SaveCredentialsInput {
  businessId: string;
  connectionId: string;
  provider: string;
  accessToken: string;
  refreshToken?: string | null;
  tokenType?: string;
  scopes?: string[];
  accessTokenExpiresInSec?: number | null;
  refreshTokenExpiresInSec?: number | null;
}

export async function saveEncryptedCredentials(
  supabase: SupabaseClient,
  input: SaveCredentialsInput
): Promise<{ ok: boolean; error?: string; accessExpiresAt: string | null }> {
  const nowMs = Date.now();
  const accessExpiresAt =
    input.accessTokenExpiresInSec && input.accessTokenExpiresInSec > 0
      ? new Date(nowMs + input.accessTokenExpiresInSec * 1000).toISOString()
      : null;
  const refreshExpiresAt =
    input.refreshTokenExpiresInSec && input.refreshTokenExpiresInSec > 0
      ? new Date(nowMs + input.refreshTokenExpiresInSec * 1000).toISOString()
      : null;

  const encryptedAccess = encryptMarketplaceToken(input.accessToken);
  const encryptedRefresh = input.refreshToken
    ? encryptMarketplaceToken(input.refreshToken)
    : null;

  const { error } = await supabase.from("marketplace_credentials").upsert(
    {
      business_id: input.businessId,
      connection_id: input.connectionId,
      provider: input.provider,
      encrypted_access_token: encryptedAccess,
      ...(encryptedRefresh !== null
        ? { encrypted_refresh_token: encryptedRefresh }
        : {}),
      token_type: input.tokenType || "Bearer",
      scopes: input.scopes ?? [],
      access_token_expires_at: accessExpiresAt,
      ...(refreshExpiresAt !== null
        ? { refresh_token_expires_at: refreshExpiresAt }
        : {}),
      key_version: 1,
    },
    { onConflict: "connection_id" }
  );

  if (error) {
    return { ok: false, error: error.message, accessExpiresAt: null };
  }

  await supabase
    .from("marketplace_connections")
    .update({
      token_expires_at: accessExpiresAt,
      auth_error: null,
      last_error: null,
    })
    .eq("id", input.connectionId)
    .eq("business_id", input.businessId);

  return { ok: true, accessExpiresAt };
}

export async function deleteEncryptedCredentials(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string
): Promise<void> {
  await supabase
    .from("marketplace_credentials")
    .delete()
    .eq("connection_id", connectionId)
    .eq("business_id", businessId);
}

/**
 * Retrieves a valid decrypted eBay access token for a connection.
 * Automatically refreshes using the encrypted refresh token when within 120s of expiry.
 * If the refresh token is revoked or expired, marks the connection as `error` with an actionable `auth_error`.
 */
export async function getValidEbayAccessToken(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string,
  fetchImpl?: FetchLike
): Promise<{
  ok: boolean;
  accessToken?: string;
  refreshed?: boolean;
  error?: string;
  needsReconnect?: boolean;
}> {
  const { data: cred, error: fetchErr } = await supabase
    .from("marketplace_credentials")
    .select("*")
    .eq("connection_id", connectionId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (fetchErr || !cred) {
    return {
      ok: false,
      needsReconnect: true,
      error:
        "No eBay OAuth credentials stored for this connection. Click Reconnect to authorize with eBay.",
    };
  }

  let accessToken: string;
  try {
    accessToken = decryptMarketplaceToken(cred.encrypted_access_token);
  } catch {
    return {
      ok: false,
      needsReconnect: true,
      error:
        "Stored eBay credentials could not be decrypted. Please reconnect your eBay account.",
    };
  }

  const expiresAtMs = cred.access_token_expires_at
    ? new Date(cred.access_token_expires_at).getTime()
    : null;
  const bufferMs = 120 * 1000;
  const isExpired = expiresAtMs !== null && Date.now() >= expiresAtMs - bufferMs;

  if (!isExpired) {
    return { ok: true, accessToken, refreshed: false };
  }

  if (!cred.encrypted_refresh_token) {
    const authErr =
      "eBay access token expired and no refresh token is available. Reconnect your eBay account.";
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
      error:
        "Stored eBay refresh token could not be decrypted. Please reconnect your eBay account.",
    };
  }

  const refreshed = await refreshEbayAccessToken(refreshToken, fetchImpl);
  if (!refreshed.ok || !refreshed.data?.access_token) {
    const authErr =
      refreshed.error?.isAuthRevoked
        ? "eBay authorization was revoked or expired. Click Reconnect to re-authorize DeckLedger."
        : `Failed to refresh eBay token: ${refreshed.error?.message || "Unknown error"}`;
    await supabase
      .from("marketplace_connections")
      .update({
        status: "error",
        auth_error: authErr,
        last_error: authErr,
      })
      .eq("id", connectionId)
      .eq("business_id", businessId);
    return {
      ok: false,
      needsReconnect: Boolean(refreshed.error?.isAuthRevoked),
      error: authErr,
    };
  }

  await saveEncryptedCredentials(supabase, {
    businessId,
    connectionId,
    provider: "ebay",
    accessToken: refreshed.data.access_token,
    refreshToken: refreshed.data.refresh_token ?? refreshToken,
    tokenType: refreshed.data.token_type,
    scopes: cred.scopes ?? [],
    accessTokenExpiresInSec: refreshed.data.expires_in,
    refreshTokenExpiresInSec: refreshed.data.refresh_token_expires_in,
  });

  return {
    ok: true,
    accessToken: refreshed.data.access_token,
    refreshed: true,
  };
}

/**
 * Retrieves a valid decrypted Square access token for a connection.
 * Automatically refreshes using the encrypted refresh token when within 5 minutes of expiry.
 */
export async function getValidSquareAccessToken(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string,
  fetchImpl?: FetchLike
): Promise<{
  ok: boolean;
  accessToken?: string;
  refreshed?: boolean;
  error?: string;
  needsReconnect?: boolean;
}> {
  const { data: cred, error: fetchErr } = await supabase
    .from("marketplace_credentials")
    .select("*")
    .eq("connection_id", connectionId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (fetchErr || !cred) {
    return {
      ok: false,
      needsReconnect: true,
      error:
        "No Square OAuth credentials stored for this connection. Click Reconnect to authorize with Square.",
    };
  }

  let accessToken: string;
  try {
    accessToken = decryptMarketplaceToken(cred.encrypted_access_token);
  } catch {
    return {
      ok: false,
      needsReconnect: true,
      error:
        "Stored Square credentials could not be decrypted. Please reconnect your Square account.",
    };
  }

  const expiresAtMs = cred.access_token_expires_at
    ? new Date(cred.access_token_expires_at).getTime()
    : null;
  const bufferMs = 300 * 1000;
  const isExpired = expiresAtMs !== null && Date.now() >= expiresAtMs - bufferMs;

  if (!isExpired) {
    return { ok: true, accessToken, refreshed: false };
  }

  if (!cred.encrypted_refresh_token) {
    const authErr =
      "Square access token expired and no refresh token is available. Reconnect your Square account.";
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
      error:
        "Stored Square refresh token could not be decrypted. Please reconnect your Square account.",
    };
  }

  const refreshed = await refreshSquareAccessToken(refreshToken, fetchImpl);
  if (!refreshed.ok || !refreshed.data?.access_token) {
    const authErr = refreshed.error?.isAuthRevoked
      ? "Square authorization was revoked or expired. Click Reconnect to re-authorize DeckLedger."
      : `Failed to refresh Square token: ${refreshed.error?.message || "Unknown error"}`;
    await supabase
      .from("marketplace_connections")
      .update({
        status: "error",
        auth_error: authErr,
        last_error: authErr,
      })
      .eq("id", connectionId)
      .eq("business_id", businessId);
    return {
      ok: false,
      needsReconnect: Boolean(refreshed.error?.isAuthRevoked),
      error: authErr,
    };
  }

  const expiresInSec = refreshed.data.expires_at
    ? Math.max(
        60,
        Math.floor(
          (new Date(refreshed.data.expires_at).getTime() - Date.now()) / 1000
        )
      )
    : 30 * 24 * 3600;

  await saveEncryptedCredentials(supabase, {
    businessId,
    connectionId,
    provider: "square",
    accessToken: refreshed.data.access_token,
    refreshToken: refreshed.data.refresh_token ?? refreshToken,
    tokenType: refreshed.data.token_type || "Bearer",
    scopes: cred.scopes ?? [],
    accessTokenExpiresInSec: expiresInSec,
  });

  return {
    ok: true,
    accessToken: refreshed.data.access_token,
    refreshed: true,
  };
}

/**
 * Retrieves a decrypted Whatnot Seller API Personal Access Token (PAT) for a connection.
 */
export async function getValidWhatnotAccessToken(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string
): Promise<{
  ok: boolean;
  accessToken?: string;
  error?: string;
  needsReconnect?: boolean;
}> {
  const { data: cred, error: fetchErr } = await supabase
    .from("marketplace_credentials")
    .select("encrypted_access_token")
    .eq("connection_id", connectionId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (fetchErr || !cred) {
    return {
      ok: false,
      needsReconnect: true,
      error:
        "No Whatnot Seller API token stored for this connection. Add your Personal Access Token in Marketplaces.",
    };
  }

  try {
    const accessToken = decryptMarketplaceToken(cred.encrypted_access_token);
    return { ok: true, accessToken };
  } catch {
    return {
      ok: false,
      needsReconnect: true,
      error:
        "Stored Whatnot token could not be decrypted. Please reconnect your Whatnot account.",
    };
  }
}

/**
 * Retrieves decrypted Wix credentials (OAuth access token with auto-refresh,
 * or API Key + Site ID). For OAuth connections, siteId is optional because the
 * OAuth access token is already scoped to the installed Wix site instance.
 */
export async function getValidWixCredentials(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string,
  settings?: Record<string, unknown> | null,
  fetchImpl?: FetchLike
): Promise<{
  ok: boolean;
  apiKey?: string;
  siteId?: string | null;
  error?: string;
  needsReconnect?: boolean;
}> {
  const { data: cred, error: fetchErr } = await supabase
    .from("marketplace_credentials")
    .select("*")
    .eq("connection_id", connectionId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (fetchErr || !cred) {
    return {
      ok: false,
      needsReconnect: true,
      error:
        "No Wix credentials stored for this connection. Reconnect your Wix store in Marketplaces.",
    };
  }

  const isOAuth =
    settings?.authMode === "oauth" || cred.token_type === "WixOAuth";
  const siteId =
    typeof settings?.wixSiteId === "string" && settings.wixSiteId.trim()
      ? settings.wixSiteId.trim()
      : null;

  if (!isOAuth && !siteId) {
    return {
      ok: false,
      needsReconnect: true,
      error:
        "Wix Site ID is missing. Reconnect your Wix store with your Site ID or via Wix OAuth.",
    };
  }

  let accessToken: string;
  try {
    accessToken = decryptMarketplaceToken(cred.encrypted_access_token);
  } catch {
    return {
      ok: false,
      needsReconnect: true,
      error:
        "Stored Wix credentials could not be decrypted. Please reconnect your Wix store.",
    };
  }

  if (!isOAuth) {
    return { ok: true, apiKey: accessToken, siteId };
  }

  const expiresAtMs = cred.access_token_expires_at
    ? new Date(cred.access_token_expires_at).getTime()
    : null;
  const isExpired =
    expiresAtMs !== null && Date.now() >= expiresAtMs - 120 * 1000;

  if (!isExpired) {
    return { ok: true, apiKey: accessToken, siteId: null };
  }

  // Modern Wix OAuth (`client_credentials` using stored wixInstanceId)
  const wixInstanceId =
    typeof settings?.wixInstanceId === "string" && settings.wixInstanceId.trim()
      ? settings.wixInstanceId.trim()
      : null;

  let clientCredentialsError: string | null = null;
  if (wixInstanceId) {
    const fresh = await fetchWixClientCredentialsToken(wixInstanceId, fetchImpl);
    if (fresh.ok && fresh.data?.access_token) {
      await saveEncryptedCredentials(supabase, {
        businessId,
        connectionId,
        provider: "wix",
        accessToken: fresh.data.access_token,
        tokenType: "WixOAuth",
        scopes: cred.scopes ?? [],
        accessTokenExpiresInSec: fresh.data.expires_in ?? 14400,
      });
      return { ok: true, apiKey: fresh.data.access_token, siteId: null };
    }
    clientCredentialsError =
      fresh.error?.message || "Wix client_credentials token refresh failed.";
  }

  if (!cred.encrypted_refresh_token) {
    const authErr = `Wix OAuth token expired and could not be refreshed: ${
      clientCredentialsError ||
      "No Wix instance ID or refresh token is stored. Reconnect your Wix store."
    }`;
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
      error:
        "Stored Wix refresh token could not be decrypted. Please reconnect your Wix store.",
    };
  }

  const refreshed = await refreshWixAccessToken(refreshToken, fetchImpl);
  if (!refreshed.ok || !refreshed.data?.access_token) {
    const authErr = `Failed to refresh Wix OAuth token: ${refreshed.error?.message || "Unknown error"}`;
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
    provider: "wix",
    accessToken: refreshed.data.access_token,
    refreshToken: refreshed.data.refresh_token ?? refreshToken,
    tokenType: "WixOAuth",
    scopes: cred.scopes ?? [],
    accessTokenExpiresInSec: refreshed.data.expires_in ?? 600,
  });

  return { ok: true, apiKey: refreshed.data.access_token, siteId: null };
}

/**
 * Retrieves decrypted WooCommerce REST API v3 credentials (storeUrl, consumerKey, consumerSecret).
 */
export async function getValidWooCommerceCredentials(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string,
  shopDomain?: string | null,
  settings?: Record<string, unknown> | null
): Promise<{
  ok: boolean;
  storeUrl?: string;
  consumerKey?: string;
  consumerSecret?: string;
  error?: string;
  needsReconnect?: boolean;
}> {
  const { data: cred, error: fetchErr } = await supabase
    .from("marketplace_credentials")
    .select("encrypted_access_token, encrypted_refresh_token")
    .eq("connection_id", connectionId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (fetchErr || !cred || !cred.encrypted_refresh_token) {
    return {
      ok: false,
      needsReconnect: true,
      error:
        "No WooCommerce REST API credentials stored for this connection. Reconnect your WooCommerce store in Marketplaces.",
    };
  }

  const storeUrl =
    (typeof settings?.storeUrl === "string" && settings.storeUrl.trim()) ||
    shopDomain?.trim() ||
    null;

  if (!storeUrl) {
    return {
      ok: false,
      needsReconnect: true,
      error: "WooCommerce store URL is missing. Reconnect your WooCommerce store.",
    };
  }

  try {
    const consumerKey = decryptMarketplaceToken(cred.encrypted_access_token);
    const consumerSecret = decryptMarketplaceToken(cred.encrypted_refresh_token);
    return { ok: true, storeUrl, consumerKey, consumerSecret };
  } catch {
    return {
      ok: false,
      needsReconnect: true,
      error:
        "Stored WooCommerce keys could not be decrypted. Please reconnect your WooCommerce store.",
    };
  }
}
