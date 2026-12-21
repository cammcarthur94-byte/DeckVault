import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import {
  SHOPIFY_OAUTH_SCOPES,
  getShopifyConfig,
  normalizeShopifyDomain,
} from "@/lib/marketplaces/shopify";

export async function GET(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required to connect a Shopify store." },
      { status: 403 }
    );
  }

  const cfg = getShopifyConfig();
  if (!cfg.isConfigured || !cfg.clientId) {
    return NextResponse.json(
      {
        error:
          "Shopify OAuth credentials are not configured on this server. Set SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET in environment variables.",
      },
      { status: 503 }
    );
  }

  const { searchParams } = new URL(request.url);
  const shopDomain = normalizeShopifyDomain(searchParams.get("shop"));
  if (!shopDomain) {
    return NextResponse.json(
      {
        error:
          "Enter a valid Shopify store domain (e.g. your-store.myshopify.com).",
      },
      { status: 400 }
    );
  }

  const reconnectConnectionId = searchParams.get("connectionId")?.trim() || null;
  const state = randomBytes(24).toString("hex");

  const cookieStore = await cookies();
  cookieStore.set(
    "shopify_oauth_state",
    JSON.stringify({
      state,
      businessId: tenant.activeBusiness.id,
      shopDomain,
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

  const authUrl = new URL(`https://${shopDomain}/admin/oauth/authorize`);
  authUrl.searchParams.set("client_id", cfg.clientId);
  authUrl.searchParams.set("scope", SHOPIFY_OAUTH_SCOPES);
  authUrl.searchParams.set("redirect_uri", cfg.redirectUri);
  authUrl.searchParams.set("state", state);

  return NextResponse.redirect(authUrl.toString());
}
