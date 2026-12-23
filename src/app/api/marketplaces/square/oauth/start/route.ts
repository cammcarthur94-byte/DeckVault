import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import {
  buildSquareAuthorizationUrl,
  getSquareConfig,
} from "@/lib/marketplaces/square";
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
  if (!cfg.redirectUriValid) {
    return NextResponse.json(
      {
        error: `Square OAuth configuration error: ${cfg.redirectUriError ?? "Invalid redirect URI."} Callback URL: ${cfg.redirectUri}. Register this exact URL as the Redirect URL in the Square Developer Dashboard for the ${cfg.environment} app.`,
        redirectUri: cfg.redirectUri,
      },
      { status: 503 }
    );
  }

  const { searchParams } = new URL(request.url);
  const region = (searchParams.get("region") || "US").trim().toUpperCase();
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
    provider: "square",
    state,
    businessId: tenant.activeBusiness.id,
    userId: tenant.user.id,
    region,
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
    "square_oauth_state",
    signedState,
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 600,
      path: "/",
    }
  );

  return NextResponse.redirect(buildSquareAuthorizationUrl(cfg, state));
}
