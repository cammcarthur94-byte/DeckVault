import { NextResponse } from "next/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import {
  getWooCommerceAppUrl,
  normalizeWooCommerceStoreUrl,
  signWooCommerceAuthState,
} from "@/lib/marketplaces/woocommerce";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { checkMarketplaceConnectionAllowance } from "@/lib/entitlements";

/**
 * Initiates WooCommerce's built-in 1-click REST API approval flow (`/wc-auth/v1/authorize`).
 * No developer app registration is required — any WordPress/WooCommerce store owner
 * simply enters their store URL and clicks Approve.
 */
export async function GET(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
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
  if (!connectionId) {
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
  const appUrl = getWooCommerceAppUrl();
  const signedState = signWooCommerceAuthState({
    businessId: tenant.activeBusiness.id,
    userId: tenant.user.id,
    storeUrl,
    connectionId,
  });
  if (!signedState) {
    return NextResponse.json(
      { error: "OAuth state signing is not configured on this server." },
      { status: 503 }
    );
  }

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
