import { createHmac } from "crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import {
  oauthStateStringsMatch,
  verifyOAuthState,
} from "@/lib/marketplaces/oauth-state";
import {
  getMissingShopifyScopes,
  getShopifyConfig,
  normalizeShopifyDomain,
  parseShopifyScopes,
  verifyShopifyOAuthHmac,
} from "@/lib/marketplaces/shopify";
import {
  exchangeShopifyAuthorizationCode,
  fetchShopifyAccessScopes,
  fetchShopifyLocations,
  fetchShopifyPublications,
  fetchShopifyShopInfo,
} from "@/lib/marketplaces/shopify-api";
import { saveEncryptedCredentials } from "@/lib/marketplaces/credentials";
import { getMarketplaceDefinition } from "@/lib/marketplaces/registry";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const returnedState = searchParams.get("state");
  const returnedShop = normalizeShopifyDomain(searchParams.get("shop"));

  const cookieStore = await cookies();
  const stateCookie = cookieStore.get("shopify_oauth_state")?.value;
  cookieStore.delete("shopify_oauth_state");

  if (!code || !returnedState || !returnedShop || !stateCookie) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=shopify_oauth_invalid_state`
    );
  }

  const parsedState = verifyOAuthState(stateCookie, "shopify");
  if (!parsedState || parsedState.shopDomain !== returnedShop) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=shopify_oauth_invalid_state`
    );
  }

  if (!oauthStateStringsMatch(parsedState.state, returnedState)) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=shopify_oauth_state_mismatch`
    );
  }

  const tenant = await getTenantContext();
  if (
    tenant.status !== "ready" ||
    !tenant.user ||
    tenant.user.id !== parsedState.userId
  ) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=shopify_oauth_user_mismatch`
    );
  }
  const membership = tenant.memberships.find(
    (m) => m.business_id === parsedState.businessId
  );
  if (!membership || !canManageBusinessSettings(membership.role)) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=shopify_oauth_unauthorized`
    );
  }

  const cfg = getShopifyConfig();
  if (!cfg.isConfigured || !cfg.clientSecret) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=shopify_not_configured`
    );
  }

  if (!verifyShopifyOAuthHmac(searchParams, cfg.clientSecret)) {
    const received = (searchParams.get("hmac") ?? "").toLowerCase();
    const sign = (message: string) =>
      createHmac("sha256", cfg.clientSecret!)
        .update(message, "utf8")
        .digest("hex");
    const encodedParams = new URLSearchParams(searchParams);
    encodedParams.delete("hmac");
    encodedParams.delete("signature");
    encodedParams.sort();
    const encodedMessage = encodedParams.toString().replaceAll("+", "%20");
    const decodedMessage = Array.from(encodedParams.keys())
      .map((key) => `${key}=${encodedParams.get(key) ?? ""}`)
      .join("&");
    const rawQuery = new URL(request.url).search.replace(/^\?/, "");
    const rawPairs = rawQuery
      .split("&")
      .filter(Boolean)
      .map((pair) => {
        const idx = pair.indexOf("=");
        const rawKey = idx === -1 ? pair : pair.slice(0, idx);
        const rawValue = idx === -1 ? "" : pair.slice(idx + 1);
        return {
          key: decodeURIComponent(rawKey.replaceAll("+", " ")),
          raw: `${rawKey}=${rawValue}`,
        };
      })
      .filter((pair) => pair.key !== "hmac" && pair.key !== "signature")
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const rawMessage = rawPairs.map((pair) => pair.raw).join("&");
    const debug = {
      receivedLength: received.length,
      encodedMatch: sign(encodedMessage) === received,
      decodedMatch: sign(decodedMessage) === received,
      rawMatch: sign(rawMessage) === received,
      keys: Array.from(searchParams.keys()),
      rawHasEncodedEquals: rawQuery.includes("%3D"),
      hostEndsWithEquals: (searchParams.get("host") ?? "").endsWith("="),
      rawMessageLength: rawMessage.length,
      encodedMessageLength: encodedMessage.length,
      decodedMessageLength: decodedMessage.length,
      rawMessageTail: rawMessage.slice(-24),
      encodedMessageTail: encodedMessage.slice(-24),
      decodedMessageTail: decodedMessage.slice(-24),
    };
    const d = Buffer.from(JSON.stringify(debug), "utf8").toString("base64url");
    return NextResponse.redirect(
      `${origin}/marketplaces?error=shopify_hmac_invalid&d=${d}`
    );
  }

  const tokenRes = await exchangeShopifyAuthorizationCode(returnedShop, code);
  if (!tokenRes.ok || !tokenRes.data?.access_token) {
    const detail = encodeURIComponent(
      tokenRes.error?.message || "Shopify token exchange failed"
    );
    return NextResponse.redirect(
      `${origin}/marketplaces?error=shopify_token_exchange_failed&detail=${detail}`
    );
  }

  const accessToken = tokenRes.data.access_token;
  // Verify granted scopes against Shopify instead of assuming every requested
  // scope was granted when the token response omits the scope field.
  const [scopeRes, shopRes, locRes, pubRes] = await Promise.all([
    fetchShopifyAccessScopes(returnedShop, accessToken),
    fetchShopifyShopInfo(returnedShop, accessToken),
    fetchShopifyLocations(returnedShop, accessToken),
    fetchShopifyPublications(returnedShop, accessToken),
  ]);
  const tokenScopes = parseShopifyScopes(tokenRes.data.scope);
  const grantedScopes =
    scopeRes.ok && scopeRes.data
      ? scopeRes.data.map((scope) => scope.handle.trim()).filter(Boolean)
      : tokenScopes;
  const missingScopes = getMissingShopifyScopes(grantedScopes);
  const scopeVerification = {
    verifiedAt: scopeRes.ok ? new Date().toISOString() : null,
    verified: scopeRes.ok,
    grantedScopes,
    missingScopes,
    error: scopeRes.ok
      ? null
      : scopeRes.error?.message || "Could not verify granted scopes against Shopify.",
  };

  const shopName = shopRes.ok && shopRes.data?.name ? shopRes.data.name : returnedShop;
  const currency = shopRes.ok && shopRes.data?.currencyCode ? shopRes.data.currencyCode : "USD";
  const locations = locRes.ok && locRes.data ? locRes.data : [];
  const publications = pubRes.ok && pubRes.data ? pubRes.data : [];
  const publicationsScopeMissing =
    !pubRes.ok || missingScopes.includes("write_publications");
  const activeLocs = locations.filter((l) => l.isActive);
  const defaultLocationId =
    activeLocs.find((l) => l.fulfillsOnlineOrders)?.id ??
    activeLocs[0]?.id ??
    null;

  const supabase = await createSupabaseServerClient();
  const def = getMarketplaceDefinition("shopify");
  if (!supabase || !def) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=server_not_configured`
    );
  }

  const accountKey = `shopify:${returnedShop}`;
  const nowIso = new Date().toISOString();
  let connectionId = parsedState.reconnectConnectionId || null;

  const nextSettings = {
    shopName,
    shopDomain: returnedShop,
    primaryDomain: shopRes.data?.primaryDomain?.host ?? null,
    shopifyLocations: locations,
    defaultLocationId,
    shopifyPublications: publications,
    selectedPublicationIds: publications.map((p) => p.id),
    publicationsScopeMissing,
    scopeVerification,
    defaultProductStatus: "ACTIVE",
    autoSyncInventory: true,
  };

  if (connectionId) {
    const { data: existing } = await supabase
      .from("marketplace_connections")
      .select("id, settings")
      .eq("id", connectionId)
      .eq("business_id", parsedState.businessId)
      .maybeSingle();

    if (existing) {
      await supabase
        .from("marketplace_connections")
        .update({
          status: "connected",
          account_identifier: shopName,
          account_key: accountKey,
          shop_domain: returnedShop,
          currency,
          environment: "production",
          capabilities: def.capabilities,
          settings: {
            ...((existing.settings as Record<string, unknown>) ?? {}),
            ...nextSettings,
          },
          last_synced_at: nowIso,
          auth_error: null,
          last_error: null,
        })
        .eq("id", existing.id);
    } else {
      connectionId = null;
    }
  }

  if (!connectionId) {
    const { data: existingByKey } = await supabase
      .from("marketplace_connections")
      .select("id, settings")
      .eq("business_id", parsedState.businessId)
      .eq("provider", "shopify")
      .eq("account_key", accountKey)
      .maybeSingle();

    if (existingByKey) {
      connectionId = existingByKey.id;
      await supabase
        .from("marketplace_connections")
        .update({
          status: "connected",
          account_identifier: shopName,
          shop_domain: returnedShop,
          currency,
          environment: "production",
          capabilities: def.capabilities,
          settings: {
            ...((existingByKey.settings as Record<string, unknown>) ?? {}),
            ...nextSettings,
          },
          last_synced_at: nowIso,
          auth_error: null,
          last_error: null,
        })
        .eq("id", existingByKey.id);
    } else {
      const { data: created, error: createErr } = await supabase
        .from("marketplace_connections")
        .insert({
          business_id: parsedState.businessId,
          provider: "shopify",
          region: "GLOBAL",
          account_key: accountKey,
          account_identifier: shopName,
          shop_domain: returnedShop,
          currency,
          environment: "production",
          status: "connected",
          capabilities: def.capabilities,
          policies: {},
          settings: nextSettings,
          last_synced_at: nowIso,
        })
        .select("id")
        .single();

      if (createErr || !created) {
        return NextResponse.redirect(
          `${origin}/marketplaces?error=shopify_save_failed`
        );
      }
      connectionId = created.id;
    }
  }

  const credSave = await saveEncryptedCredentials(supabase, {
    businessId: parsedState.businessId,
    connectionId: connectionId!,
    provider: "shopify",
    accessToken,
    refreshToken: tokenRes.data.refresh_token ?? null,
    tokenType: "ShopifyOfflineExpiring",
    scopes: grantedScopes,
    accessTokenExpiresInSec: tokenRes.data.expires_in ?? null,
    refreshTokenExpiresInSec: tokenRes.data.refresh_token_expires_in ?? null,
  });

  if (!credSave.ok) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=shopify_credentials_save_failed`
    );
  }

  return NextResponse.redirect(
    `${origin}/marketplaces?connected=shopify&connectionId=${connectionId}`
  );
}
