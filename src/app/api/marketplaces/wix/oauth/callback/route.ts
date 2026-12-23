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
  getWixConfig,
  verifyAndDecodeWixSignedInstance,
} from "@/lib/marketplaces/wix";
import {
  exchangeWixAuthorizationCode,
  fetchWixAppInstance,
  fetchWixClientCredentialsToken,
} from "@/lib/marketplaces/wix-api";
import { saveEncryptedCredentials } from "@/lib/marketplaces/credentials";
import { getMarketplaceDefinition } from "@/lib/marketplaces/registry";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const signedInstance = searchParams.get("signedInstance") || searchParams.get("instance");
  const instanceIdParam = searchParams.get("instanceId");
  const code = searchParams.get("code");
  const returnedState = searchParams.get("state");
  const oauthError = searchParams.get("error");

  const cookieStore = await cookies();
  const stateCookie = cookieStore.get("wix_oauth_state")?.value;
  cookieStore.delete("wix_oauth_state");

  if (oauthError) {
    const desc = encodeURIComponent(
      searchParams.get("error_description") || oauthError
    );
    return NextResponse.redirect(
      `${origin}/marketplaces?error=wix_oauth_denied&detail=${desc}`
    );
  }

  if (!stateCookie || !returnedState) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=wix_oauth_invalid_state`
    );
  }

  const parsedState = verifyOAuthState(stateCookie, "wix");
  if (!parsedState) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=wix_oauth_invalid_state`
    );
  }

  if (!oauthStateStringsMatch(parsedState.state, returnedState)) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=wix_oauth_state_mismatch`
    );
  }

  const tenant = await getTenantContext();
  if (
    tenant.status !== "ready" ||
    !tenant.user ||
    tenant.user.id !== parsedState.userId
  ) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=wix_oauth_user_mismatch`
    );
  }
  const membership = tenant.memberships.find(
    (m) => m.business_id === parsedState.businessId
  );
  if (!membership || !canManageBusinessSettings(membership.role)) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=wix_oauth_unauthorized`
    );
  }

  const cfg = getWixConfig();
  if (!cfg.isConfigured || !cfg.appSecret) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=wix_not_configured`
    );
  }

  // Resolve instanceId from signedInstance (modern app-installer) or query param
  let resolvedInstanceId: string | null = instanceIdParam || null;
  if (signedInstance) {
    const verified = verifyAndDecodeWixSignedInstance(
      signedInstance,
      cfg.appSecret
    );
    if (!verified) {
      return NextResponse.redirect(
        `${origin}/marketplaces?error=wix_invalid_signed_instance`
      );
    }
    resolvedInstanceId = verified.instanceId;
  }

  let accessToken: string | null = null;
  let refreshToken: string | null = null;
  let expiresIn = 14400;

  if (resolvedInstanceId) {
    // Modern Wix OAuth 2.0 (`client_credentials` + `instance_id`)
    const tokenRes = await fetchWixClientCredentialsToken(resolvedInstanceId);
    if (!tokenRes.ok || !tokenRes.data?.access_token) {
      const detail = encodeURIComponent(
        tokenRes.error?.message || "Wix client_credentials token exchange failed"
      );
      return NextResponse.redirect(
        `${origin}/marketplaces?error=wix_token_exchange_failed&detail=${detail}`
      );
    }
    accessToken = tokenRes.data.access_token;
    expiresIn = tokenRes.data.expires_in ?? 14400;
  } else if (code) {
    // Legacy Wix authorization_code fallback
    const tokenRes = await exchangeWixAuthorizationCode(code);
    if (!tokenRes.ok || !tokenRes.data?.access_token) {
      const detail = encodeURIComponent(
        tokenRes.error?.message || "Wix token exchange failed"
      );
      return NextResponse.redirect(
        `${origin}/marketplaces?error=wix_token_exchange_failed&detail=${detail}`
      );
    }
    accessToken = tokenRes.data.access_token;
    refreshToken = tokenRes.data.refresh_token ?? null;
    expiresIn = tokenRes.data.expires_in ?? 600;
  } else {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=wix_missing_instance_id`
    );
  }

  const instanceRes = await fetchWixAppInstance(accessToken);
  const instanceId =
    resolvedInstanceId ||
    instanceRes.data?.instance?.instanceId ||
    instanceRes.data?.site?.siteId ||
    "default";
  const siteId = instanceRes.data?.site?.siteId || null;
  const siteName =
    instanceRes.data?.site?.siteDisplayName ||
    instanceRes.data?.site?.url ||
    `Wix Store (${instanceId.slice(0, 8)})`;
  const siteUrl = instanceRes.data?.site?.url || null;
  const currency =
    instanceRes.data?.site?.paymentCurrency?.toUpperCase() || "USD";

  const supabase = await createSupabaseServerClient();
  const def = getMarketplaceDefinition("wix");
  if (!supabase || !def) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=server_not_configured`
    );
  }

  const accountKey = `wix:${instanceId}`;
  const nowIso = new Date().toISOString();
  let connectionId = parsedState.reconnectConnectionId || null;

  const nextSettings = {
    wixInstanceId: instanceId,
    ...(siteId ? { wixSiteId: siteId } : {}),
    ...(siteUrl ? { siteUrl } : {}),
    authMode: "oauth",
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
          account_key: accountKey,
          account_identifier: siteName,
          shop_domain: siteUrl,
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
      .eq("provider", "wix")
      .eq("account_key", accountKey)
      .maybeSingle();

    if (existingByKey) {
      connectionId = existingByKey.id;
      await supabase
        .from("marketplace_connections")
        .update({
          status: "connected",
          account_identifier: siteName,
          shop_domain: siteUrl,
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
          provider: "wix",
          region: "GLOBAL",
          environment: "production",
          account_key: accountKey,
          account_identifier: siteName,
          shop_domain: siteUrl,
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
          `${origin}/marketplaces?error=wix_save_failed`
        );
      }
      connectionId = created.id;
    }
  }

  const credSave = await saveEncryptedCredentials(supabase, {
    businessId: parsedState.businessId,
    connectionId: connectionId!,
    provider: "wix",
    accessToken,
    refreshToken,
    tokenType: "WixOAuth",
    scopes: ["wix_stores", "wix_ecom"],
    accessTokenExpiresInSec: expiresIn,
  });

  if (!credSave.ok) {
    return NextResponse.redirect(
      `${origin}/marketplaces?error=wix_credentials_save_failed`
    );
  }

  return NextResponse.redirect(
    `${origin}/marketplaces?connected=wix&connectionId=${connectionId}`
  );
}
