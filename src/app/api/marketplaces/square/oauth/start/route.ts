import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import {
  SQUARE_OAUTH_SCOPES,
  getSquareConfig,
} from "@/lib/marketplaces/square";

export async function GET(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required to connect a Square account." },
      { status: 403 }
    );
  }

  const cfg = getSquareConfig();
  if (!cfg.isConfigured || !cfg.appId) {
    return NextResponse.json(
      {
        error:
          "Square OAuth credentials are not configured on this server. Set SQUARE_APP_ID, SQUARE_APP_SECRET, and SQUARE_ENV in environment variables.",
      },
      { status: 503 }
    );
  }

  const { searchParams } = new URL(request.url);
  const region = (searchParams.get("region") || "US").trim().toUpperCase();
  const reconnectConnectionId = searchParams.get("connectionId")?.trim() || null;
  const state = randomBytes(24).toString("hex");

  const cookieStore = await cookies();
  cookieStore.set(
    "square_oauth_state",
    JSON.stringify({
      state,
      businessId: tenant.activeBusiness.id,
      region,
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

  const authUrl = new URL(cfg.authBaseUrl);
  authUrl.searchParams.set("client_id", cfg.appId);
  authUrl.searchParams.set("scope", SQUARE_OAUTH_SCOPES);
  authUrl.searchParams.set("redirect_uri", cfg.redirectUri);
  // In Square Sandbox, `session=false` breaks OAuth because Sandbox requires
  // reusing the open Sandbox Test Account browser session.
  if (cfg.environment === "production") {
    authUrl.searchParams.set("session", "false");
  }
  authUrl.searchParams.set("state", state);

  return NextResponse.redirect(authUrl.toString());
}
