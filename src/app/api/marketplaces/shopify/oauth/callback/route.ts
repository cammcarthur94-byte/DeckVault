import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  SHOPIFY_OAUTH_SCOPES_LIST,
  getShopifyConfig,
  normalizeShopifyDomain,
  verifyShopifyOAuthHmac,
} from "@/lib/marketplaces/shopify";
import {
  exchangeShopifyAuthorizationCode,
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

  let parsedState: {
    state: string;
    businessId: string;
    shopDomain: string;
    reconnectConnectionId?: string | null;
  };
  try {
    parsedState = JSON.parse(stateCookie);
  } catch {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=shopify_oauth_corrupt_state`
    );
  }

  if (
    parsedState.state !== returnedState ||
    parsedState.shopDomain !== returnedShop
  ) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=shopify_oauth_state_mismatch`
    );
  }

  const cfg = getShopifyConfig();
  if (!cfg.isConfigured || !cfg.clientSecret) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=shopify_not_configured`
    );
  }

  if (!verifyShopifyOAuthHmac(searchParams, cfg.clientSecret)) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=shopify_hmac_invalid`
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
  const grantedScopes = tokenRes.data.scope
    ? tokenRes.data.scope.split(",").map((s) => s.trim()).filter(Boolean)
    : [...SHOPIFY_OAUTH_SCOPES_LIST];

  const [shopRes, locRes, pubRes] = await Promise.all([
    fetchShopifyShopInfo(returnedShop, accessToken),
    fetchShopifyLocations(returnedShop, accessToken),
    fetchShopifyPublications(returnedShop, accessToken),
  ]);

  const shopName = shopRes.ok && shopRes.data?.name ? shopRes.data.name : returnedShop;
  const currency = shopRes.ok && shopRes.data?.currencyCode ? shopRes.data.currencyCode : "USD";
  const locations = locRes.ok && locRes.data ? locRes.data : [];
  const publications = pubRes.ok && pubRes.data ? pubRes.data : [];
  const publicationsScopeMissing = !pubRes.ok;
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
