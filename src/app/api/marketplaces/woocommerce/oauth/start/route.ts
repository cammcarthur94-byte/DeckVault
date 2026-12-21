import { NextResponse } from "next/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import {
  getWooCommerceAppUrl,
  normalizeWooCommerceStoreUrl,
  signWooCommerceAuthState,
} from "@/lib/marketplaces/woocommerce";

/**
 * Initiates WooCommerce's built-in 1-click REST API approval flow (`/wc-auth/v1/authorize`).
 * No developer app registration is required — any WordPress/WooCommerce store owner
 * simply enters their store URL and clicks Approve.
 */
export async function GET(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required to connect WooCommerce." },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(request.url);
  const storeUrl = normalizeWooCommerceStoreUrl(searchParams.get("storeUrl"));
  if (!storeUrl) {
    return NextResponse.json(
      { error: "Enter a valid HTTPS WooCommerce store URL (e.g. https://yourstore.com)." },
      { status: 400 }
    );
  }

  const connectionId = searchParams.get("connectionId")?.trim() || null;
  const appUrl = getWooCommerceAppUrl();
  const signedState = signWooCommerceAuthState({
    businessId: tenant.activeBusiness.id,
    storeUrl,
    connectionId,
  });

  const authUrl = new URL(`${storeUrl}/wc-auth/v1/authorize`);
  authUrl.searchParams.set("app_name", "DeckLedger");
  authUrl.searchParams.set("scope", "read_write");
  authUrl.searchParams.set("user_id", signedState);
  authUrl.searchParams.set(
    "return_url",
    `${appUrl}/marketplaces?connected=woocommerce`
  );
  authUrl.searchParams.set(
    "callback_url",
    `${appUrl}/api/marketplaces/woocommerce/oauth/callback`
  );

  return NextResponse.redirect(authUrl.toString());
}
