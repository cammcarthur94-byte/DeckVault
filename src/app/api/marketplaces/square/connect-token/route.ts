import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import {
  SQUARE_OAUTH_SCOPES_LIST,
  getSquareConfig,
} from "@/lib/marketplaces/square";
import {
  fetchSquareLocations,
  fetchSquareMerchant,
} from "@/lib/marketplaces/square-api";
import { saveEncryptedCredentials } from "@/lib/marketplaces/credentials";
import { getMarketplaceDefinition } from "@/lib/marketplaces/registry";

const connectTokenSchema = z.object({
  accessToken: z.string().trim().min(10, "Enter a valid Square access token"),
});

/**
 * Direct token connect for Square Sandbox (or personal access token) testing.
 * Verifies the token live against Square's Merchant & Locations APIs, encrypts it
 * in marketplace_credentials, and creates/updates the Square connection.
 */
export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required to connect Square." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = connectTokenSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Enter a valid Square access token." },
      { status: 400 }
    );
  }

  const accessToken = parsed.data.accessToken;
  const cfg = getSquareConfig();

  const [merchantRes, locRes] = await Promise.all([
    fetchSquareMerchant(accessToken, "me"),
    fetchSquareLocations(accessToken),
  ]);

  if (!locRes.ok) {
    return NextResponse.json(
      {
        error:
          locRes.error?.message ||
          "Could not verify Square access token. Make sure it matches your SQUARE_ENV (sandbox vs production).",
      },
      { status: 400 }
    );
  }

  const locations = locRes.data ?? [];
  const activeLocs = locations.filter((l) => l.status === "ACTIVE");
  const defaultLocationId = activeLocs[0]?.id ?? locations[0]?.id ?? null;
  const merchantId =
    merchantRes.ok && merchantRes.data?.id
      ? merchantRes.data.id
      : activeLocs[0]?.id || "sandbox-default";
  const merchantName =
    merchantRes.ok && merchantRes.data?.business_name
      ? merchantRes.data.business_name
      : activeLocs[0]?.name || `Square (${cfg.environment})`;
  const country =
    merchantRes.ok && merchantRes.data?.country
      ? merchantRes.data.country
      : activeLocs[0]?.country || "US";
  const currency =
    merchantRes.ok && merchantRes.data?.currency
      ? merchantRes.data.currency
      : activeLocs[0]?.currency || "USD";

  const supabase = await createSupabaseServerClient();
  const def = getMarketplaceDefinition("square");
  if (!supabase || !def) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const accountKey = `square:${cfg.environment}:${merchantId}`;
  const nowIso = new Date().toISOString();
  const nextSettings = {
    merchantId,
    merchantName,
    squareEnvironment: cfg.environment,
    squareLocations: locations,
    defaultLocationId,
    authMode: "access_token",
  };

  const { data: existing } = await supabase
    .from("marketplace_connections")
    .select("id, settings")
    .eq("business_id", tenant.activeBusiness.id)
    .eq("provider", "square")
    .eq("account_key", accountKey)
    .maybeSingle();

  let connectionId: string;
  if (existing) {
    connectionId = existing.id;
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
          ...((existing.settings as Record<string, unknown>) ?? {}),
          ...nextSettings,
        },
        last_synced_at: nowIso,
        auth_error: null,
        last_error: null,
      })
      .eq("id", existing.id);
  } else {
    const { data: created, error: createErr } = await supabase
      .from("marketplace_connections")
      .insert({
        business_id: tenant.activeBusiness.id,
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
      console.error("[square/connect-token] insert marketplace_connections failed:", createErr);
      return NextResponse.json(
        { error: createErr?.message || "Could not save Square connection." },
        { status: 500 }
      );
    }
    connectionId = created.id;
  }

  try {
    const credSave = await saveEncryptedCredentials(supabase, {
      businessId: tenant.activeBusiness.id,
      connectionId,
      provider: "square",
      accessToken,
      tokenType: "Bearer",
      scopes: [...SQUARE_OAUTH_SCOPES_LIST],
    });

    if (!credSave.ok) {
      console.error("[square/connect-token] saveEncryptedCredentials failed:", credSave.error);
      return NextResponse.json(
        { error: credSave.error || "Could not save encrypted Square token." },
        { status: 500 }
      );
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Encryption failed";
    console.error("[square/connect-token] saveEncryptedCredentials threw:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    connectionId,
    merchantName,
    locationsCount: locations.length,
  });
}
