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
  EBAY_OAUTH_SCOPES_LIST,
  getEbayConfig,
  getEbayMarketplaceInfo,
} from "@/lib/marketplaces/ebay";
import {
  exchangeEbayAuthorizationCode,
  fetchEbaySellerIdentity,
} from "@/lib/marketplaces/ebay-api";
import { saveEncryptedCredentials } from "@/lib/marketplaces/credentials";
import { syncEbayPoliciesToDb } from "@/lib/marketplaces/ebay-workflows";
import { getMarketplaceDefinition } from "@/lib/marketplaces/registry";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const returnedState = searchParams.get("state");
  const oauthError = searchParams.get("error");
  const oauthErrorDesc = searchParams.get("error_description");

  const cookieStore = await cookies();
  const stateCookie = cookieStore.get("ebay_oauth_state")?.value;
  cookieStore.delete("ebay_oauth_state");

  if (oauthError) {
    const msg = encodeURIComponent(oauthErrorDesc || oauthError);
    return NextResponse.redirect(
      `${origin}/marketplaces?error=ebay_oauth_denied&detail=${msg}`
    );
  }

  if (!code || !returnedState || !stateCookie) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=ebay_oauth_invalid_state`
    );
  }

  const parsedState = verifyOAuthState(stateCookie, "ebay");
  if (!parsedState) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=ebay_oauth_invalid_state`
    );
  }

  if (!oauthStateStringsMatch(parsedState.state, returnedState)) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=ebay_oauth_state_mismatch`
    );
  }

  const tenant = await getTenantContext();
  if (
    tenant.status !== "ready" ||
    !tenant.user ||
    tenant.user.id !== parsedState.userId
  ) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=ebay_oauth_user_mismatch`
    );
  }
  const membership = tenant.memberships.find(
    (m) => m.business_id === parsedState.businessId
  );
  if (!membership || !canManageBusinessSettings(membership.role)) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=ebay_oauth_unauthorized`
    );
  }

  const ebay = getEbayConfig();
  if (!ebay.isConfigured) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=ebay_not_configured`
    );
  }

  const tokenRes = await exchangeEbayAuthorizationCode(code);
  if (!tokenRes.ok || !tokenRes.data?.access_token) {
    const detail = encodeURIComponent(
      tokenRes.error?.message || "Token exchange failed"
    );
    return NextResponse.redirect(
      `${origin}/marketplaces?error=ebay_token_exchange_failed&detail=${detail}`
    );
  }

  // Verify seller identity via Commerce Identity API
  const identityRes = await fetchEbaySellerIdentity(tokenRes.data.access_token);
  const sellerUsername = identityRes.ok
    ? identityRes.data?.username || identityRes.data?.userId || null
    : null;

  const mpInfo = getEbayMarketplaceInfo(
    identityRes.data?.registrationMarketplaceId ||
      parsedState.marketplaceId ||
      parsedState.region
  );

  const supabase = await createSupabaseServerClient();
  const def = getMarketplaceDefinition("ebay");

  if (!supabase || !def) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=server_not_configured`
    );
  }

  const accountKey = sellerUsername
    ? `ebay:${sellerUsername.toLowerCase()}`
    : `ebay:${mpInfo.regionCode.toLowerCase()}`;
  const accountLabel = sellerUsername
    ? `${sellerUsername} (${ebay.environment})`
    : `eBay ${mpInfo.regionCode} (${ebay.environment})`;

  const nowIso = new Date().toISOString();
  let connectionId = parsedState.reconnectConnectionId || null;

  // Check if reconnecting an existing connection or upserting by account_key
  let existingEnabled: string[] = [mpInfo.marketplaceId];
  if (connectionId) {
    const { data: existing } = await supabase
      .from("marketplace_connections")
      .select("id, enabled_marketplaces, policies")
      .eq("id", connectionId)
      .eq("business_id", parsedState.businessId)
      .maybeSingle();

    if (existing) {
      existingEnabled = Array.from(
        new Set([...(existing.enabled_marketplaces ?? []), mpInfo.marketplaceId])
      );
      await supabase
        .from("marketplace_connections")
        .update({
          status: "connected",
          account_identifier: accountLabel,
          account_key: accountKey,
          region: mpInfo.regionCode,
          currency: mpInfo.currency,
          environment: ebay.environment,
          enabled_marketplaces: existingEnabled,
          capabilities: def.capabilities,
          policies: {
            ...(existing.policies ?? {}),
            environment: ebay.environment,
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
      .select("id, enabled_marketplaces, policies")
      .eq("business_id", parsedState.businessId)
      .eq("provider", "ebay")
      .eq("account_key", accountKey)
      .maybeSingle();

    existingEnabled = Array.from(
      new Set([
        ...(existingByKey?.enabled_marketplaces ?? []),
        mpInfo.marketplaceId,
      ])
    );

    const { data: upserted, error: upErr } = await supabase
      .from("marketplace_connections")
      .upsert(
        {
          business_id: parsedState.businessId,
          provider: "ebay",
          account_key: accountKey,
          region: mpInfo.regionCode,
          currency: mpInfo.currency,
          environment: ebay.environment,
          enabled_marketplaces: existingEnabled,
          status: "connected",
          account_identifier: accountLabel,
          capabilities: def.capabilities,
          policies: {
            ...(existingByKey?.policies ?? {}),
            environment: ebay.environment,
          },
          last_synced_at: nowIso,
          auth_error: null,
          last_error: null,
        },
        { onConflict: "business_id,provider,account_key" }
      )
      .select("id")
      .single();

    if (upErr || !upserted) {
      return NextResponse.redirect(
        `${origin}/marketplaces?error=ebay_connection_save_failed`
      );
    }
    connectionId = upserted.id;
  }

  // Encrypt & store OAuth tokens in marketplace_credentials
  const credSave = await saveEncryptedCredentials(supabase, {
    businessId: parsedState.businessId,
    connectionId: connectionId!,
    provider: "ebay",
    accessToken: tokenRes.data.access_token,
    refreshToken: tokenRes.data.refresh_token ?? null,
    tokenType: tokenRes.data.token_type,
    scopes: [...EBAY_OAUTH_SCOPES_LIST],
    accessTokenExpiresInSec: tokenRes.data.expires_in,
    refreshTokenExpiresInSec: tokenRes.data.refresh_token_expires_in,
  });

  if (!credSave.ok) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=ebay_credentials_save_failed`
    );
  }

  // Initial policy synchronization across enabled marketplaces (non-blocking on opt-in errors)
  await syncEbayPoliciesToDb(supabase, {
    businessId: parsedState.businessId,
    connectionId: connectionId!,
    marketplaceIds: existingEnabled,
  });

  return NextResponse.redirect(
    `${origin}/marketplaces?connected=ebay&connectionId=${connectionId}`
  );
}
