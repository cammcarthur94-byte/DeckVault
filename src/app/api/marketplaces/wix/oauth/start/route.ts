import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import { WIX_INSTALLER_URL, getWixConfig } from "@/lib/marketplaces/wix";

export async function GET(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required to connect a Wix store." },
      { status: 403 }
    );
  }

  const cfg = getWixConfig();
  if (!cfg.isConfigured || !cfg.appId) {
    return NextResponse.json(
      {
        error:
          "Wix OAuth credentials are not configured on this server. Set WIX_APP_ID and WIX_APP_SECRET in environment variables.",
      },
      { status: 503 }
    );
  }

  const { searchParams } = new URL(request.url);
  const reconnectConnectionId = searchParams.get("connectionId")?.trim() || null;
  const state = randomBytes(24).toString("hex");

  const cookieStore = await cookies();
  cookieStore.set(
    "wix_oauth_state",
    JSON.stringify({
      state,
      businessId: tenant.activeBusiness.id,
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

  // Modern Wix external install flow (`wix.com/app-installer`)
  // Wix matches scheme, host, and path of `postInstallationUrl` and preserves query params.
  const callbackWithState = `${cfg.redirectUri}?state=${encodeURIComponent(state)}`;
  const authUrl = new URL(WIX_INSTALLER_URL);
  authUrl.searchParams.set("appId", cfg.appId);
  authUrl.searchParams.set("postInstallationUrl", callbackWithState);
  if (cfg.shareUrlId) {
    authUrl.searchParams.set("shareUrlId", cfg.shareUrlId);
  }

  return NextResponse.redirect(authUrl.toString());
}
