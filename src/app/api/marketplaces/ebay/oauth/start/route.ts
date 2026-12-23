import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import {
  getEbayConfig,
  getEbayMarketplaceInfo,
  getEbayOAuthScopes,
} from "@/lib/marketplaces/ebay";
import { signOAuthState } from "@/lib/marketplaces/oauth-state";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { checkMarketplaceConnectionAllowance } from "@/lib/entitlements";

export async function GET(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required to connect eBay." },
      { status: 403 }
    );
  }

  const ebay = getEbayConfig();
  if (!ebay.isConfigured || !ebay.clientId || !ebay.ruName) {
    return NextResponse.json(
      {
        error:
          "eBay OAuth credentials are not configured on this server. Set EBAY_CLIENT_ID, EBAY_CLIENT_SECRET, EBAY_RU_NAME, and EBAY_ENV (sandbox or production) in .env.local.",
      },
      { status: 503 }
    );
  }

  const { searchParams } = new URL(request.url);
  const mpInfo = getEbayMarketplaceInfo(searchParams.get("region") || "US");
  const reconnectConnectionId = searchParams.get("connectionId")?.trim() || null;
  if (!reconnectConnectionId) {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      const allowance = await checkMarketplaceConnectionAllowance(supabase, {
        businessId: tenant.activeBusiness.id,
      });
      if (!allowance.allowed) {
        return NextResponse.json(
          {
            error: allowance.error ?? "Marketplace connection limit reached for this workspace plan.",
            code: "ENTITLEMENT_LIMIT_REACHED",
            current: allowance.current,
            limit: allowance.limit,
          },
          { status: 403 }
        );
      }
    }
  }
  const state = randomBytes(24).toString("hex");
  const signedState = signOAuthState({
    provider: "ebay",
    state,
    businessId: tenant.activeBusiness.id,
    userId: tenant.user.id,
    region: mpInfo.regionCode,
    marketplaceId: mpInfo.marketplaceId,
    reconnectConnectionId,
  });
  if (!signedState) {
    return NextResponse.json(
      { error: "OAuth state signing is not configured on this server." },
      { status: 503 }
    );
  }

  const cookieStore = await cookies();
  cookieStore.set(
    "ebay_oauth_state",
    signedState,
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 600,
      path: "/",
    }
  );

  const authUrl = new URL(ebay.authBaseUrl);
  authUrl.searchParams.set("client_id", ebay.clientId);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("redirect_uri", ebay.ruName);
  authUrl.searchParams.set("scope", getEbayOAuthScopes());
  authUrl.searchParams.set("state", state);
  if (reconnectConnectionId) {
    authUrl.searchParams.set("prompt", "login");
  }

  return NextResponse.redirect(authUrl.toString());
}
