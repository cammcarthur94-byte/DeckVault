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

export async function GET(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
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
  const state = randomBytes(24).toString("hex");

  const cookieStore = await cookies();
  cookieStore.set(
    "ebay_oauth_state",
    JSON.stringify({
      state,
      businessId: tenant.activeBusiness.id,
      region: mpInfo.regionCode,
      marketplaceId: mpInfo.marketplaceId,
      reconnectConnectionId,
    }),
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
