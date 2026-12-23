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
  SQUARE_OAUTH_SCOPES_LIST,
  getSquareConfig,
} from "@/lib/marketplaces/square";
import {
  exchangeSquareAuthorizationCode,
  fetchSquareLocations,
  fetchSquareMerchant,
} from "@/lib/marketplaces/square-api";
import { saveEncryptedCredentials } from "@/lib/marketplaces/credentials";
import { getMarketplaceDefinition } from "@/lib/marketplaces/registry";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const returnedState = searchParams.get("state");
  const oauthError = searchParams.get("error");

  const cookieStore = await cookies();
  const stateCookie = cookieStore.get("square_oauth_state")?.value;
  cookieStore.delete("square_oauth_state");

  if (oauthError) {
    const desc = encodeURIComponent(
      searchParams.get("error_description") || oauthError
    );
    return NextResponse.redirect(
      `${origin}/marketplaces?error=square_oauth_denied&detail=${desc}`
    );
  }

  if (!code || !returnedState || !stateCookie) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=square_oauth_invalid_state`
    );
  }

  const parsedState = verifyOAuthState(stateCookie, "square");
  if (!parsedState) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=square_oauth_invalid_state`
    );
  }

  if (!oauthStateStringsMatch(parsedState.state, returnedState)) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=square_oauth_state_mismatch`
    );
  }

  const tenant = await getTenantContext();
  if (
    tenant.status !== "ready" ||
    !tenant.user ||
    tenant.user.id !== parsedState.userId
  ) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=square_oauth_user_mismatch`
    );
  }
  const membership = tenant.memberships.find(
    (m) => m.business_id === parsedState.businessId
  );
  if (!membership || !canManageBusinessSettings(membership.role)) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=square_oauth_unauthorized`
    );
  }

  const cfg = getSquareConfig();
  if (!cfg.isConfigured || !cfg.redirectUriValid) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=square_not_configured`
    );
  }

  const tokenRes = await exchangeSquareAuthorizationCode(code);
  if (!tokenRes.ok || !tokenRes.data?.access_token) {
    const detail = encodeURIComponent(
      tokenRes.error?.message || "Square token exchange failed"
    );
    return NextResponse.redirect(
      `${origin}/marketplaces?error=square_token_exchange_failed&detail=${detail}`
    );
  }

  const accessToken = tokenRes.data.access_token;
  const merchantId = tokenRes.data.merchant_id || "me";

  const [merchantRes, locRes] = await Promise.all([
    fetchSquareMerchant(accessToken, merchantId),
    fetchSquareLocations(accessToken),
  ]);

  const merchantName =
    merchantRes.ok && merchantRes.data?.business_name
      ? merchantRes.data.business_name
      : `Square (${merchantId})`;
  const country =
    merchantRes.ok && merchantRes.data?.country
      ? merchantRes.data.country
      : parsedState.region || "US";
  const locations = locRes.ok && locRes.data ? locRes.data : [];
  const activeLocs = locations.filter((l) => l.status === "ACTIVE");
  const defaultLocationId = activeLocs[0]?.id ?? locations[0]?.id ?? null;
  const currency =
    merchantRes.ok && merchantRes.data?.currency
      ? merchantRes.data.currency
      : activeLocs[0]?.currency || "USD";

  const supabase = await createSupabaseServerClient();
  const def = getMarketplaceDefinition("square");
  if (!supabase || !def) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=server_not_configured`
    );
  }

  const accountKey = `square:${cfg.environment}:${merchantId}`;
  const nowIso = new Date().toISOString();
  let connectionId = parsedState.reconnectConnectionId || null;

  const nextSettings = {
    merchantId,
    merchantName,
    squareEnvironment: cfg.environment,
    squareLocations: locations,
    defaultLocationId,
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
          region: country,
          environment: cfg.environment,
          account_identifier: merchantName,
          account_key: accountKey,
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
      .eq("provider", "square")
      .eq("account_key", accountKey)
      .maybeSingle();

    if (existingByKey) {
      connectionId = existingByKey.id;
      await supabase
        .from("marketplace_connections")
        .update({
          status: "connected",
          region: country,
          environment: cfg.environment,
          account_identifier: merchantName,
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
          provider: "square",
          region: country,
          environment: cfg.environment,
          account_key: accountKey,
          account_identifier: merchantName,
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
          `${origin}/marketplaces?error=square_save_failed`
        );
      }
      connectionId = created.id;
    }
  }

  const expiresInSec = tokenRes.data.expires_at
    ? Math.max(
        60,
        Math.floor(
          (new Date(tokenRes.data.expires_at).getTime() - Date.now()) / 1000
        )
      )
    : 30 * 24 * 3600;

  const credSave = await saveEncryptedCredentials(supabase, {
    businessId: parsedState.businessId,
    connectionId: connectionId!,
    provider: "square",
    accessToken,
    refreshToken: tokenRes.data.refresh_token ?? null,
    tokenType: tokenRes.data.token_type || "Bearer",
    scopes: [...SQUARE_OAUTH_SCOPES_LIST],
    accessTokenExpiresInSec: expiresInSec,
  });

  if (!credSave.ok) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=square_credentials_save_failed`
    );
  }

  return NextResponse.redirect(
    `${origin}/marketplaces?connected=square&connectionId=${connectionId}`
  );
}
