import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  normalizeWooCommerceStoreUrl,
  verifyWooCommerceAuthState,
} from "@/lib/marketplaces/woocommerce";
import { saveEncryptedCredentials } from "@/lib/marketplaces/credentials";
import { getMarketplaceDefinition } from "@/lib/marketplaces/registry";

/**
 * Server-to-server callback POSTed by WooCommerce after the merchant clicks Approve
 * on `/wc-auth/v1/authorize`. Receives { key_id, user_id, consumer_key, consumer_secret, key_permissions }.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    key_id?: number;
    user_id?: string;
    consumer_key?: string;
    consumer_secret?: string;
    key_permissions?: string;
  } | null;

  if (!body?.user_id || !body?.consumer_key || !body?.consumer_secret) {
    return NextResponse.json(
      { error: "Missing WooCommerce callback payload fields." },
      { status: 400 }
    );
  }

  const state = verifyWooCommerceAuthState(body.user_id);
  const storeUrl = state ? normalizeWooCommerceStoreUrl(state.storeUrl) : null;
  if (!state || !storeUrl) {
    return NextResponse.json(
      { error: "Invalid or expired WooCommerce auth state." },
      { status: 401 }
    );
  }
  const keyPermissions =
    body.key_permissions === "read" || body.key_permissions === "read_write"
      ? body.key_permissions
      : "read_write";

  const supabase = createSupabaseAdminClient();
  const def = getMarketplaceDefinition("woocommerce");
  if (!supabase || !def) {
    return NextResponse.json(
      { error: "Server Supabase admin client not configured." },
      { status: 503 }
    );
  }

  const hostname = new URL(storeUrl).hostname;
  const accountKey = `woocommerce:${hostname}`;
  const nowIso = new Date().toISOString();
  let connectionId = state.connectionId || null;

  const nextSettings = {
    storeUrl,
    keyId: body.key_id ?? null,
    keyPermissions,
    authMode: "wc_auth",
  };

  if (connectionId) {
    const { data: existing } = await supabase
      .from("marketplace_connections")
      .select("id, settings")
      .eq("id", connectionId)
      .eq("business_id", state.businessId)
      .maybeSingle();

    if (existing) {
      await supabase
        .from("marketplace_connections")
        .update({
          status: "connected",
          account_key: accountKey,
          account_identifier: hostname,
          shop_domain: storeUrl,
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
      .eq("business_id", state.businessId)
      .eq("provider", "woocommerce")
      .eq("account_key", accountKey)
      .maybeSingle();

    if (existingByKey) {
      connectionId = existingByKey.id;
      await supabase
        .from("marketplace_connections")
        .update({
          status: "connected",
          account_identifier: hostname,
          shop_domain: storeUrl,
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
          business_id: state.businessId,
          provider: "woocommerce",
          region: "US",
          environment: "production",
          account_key: accountKey,
          account_identifier: hostname,
          shop_domain: storeUrl,
          currency: "USD",
          status: "connected",
          capabilities: def.capabilities,
          policies: {},
          settings: nextSettings,
          last_synced_at: nowIso,
        })
        .select("id")
        .single();

      if (createErr || !created) {
        return NextResponse.json(
          { error: createErr?.message || "Could not save WooCommerce connection." },
          { status: 500 }
        );
      }
      connectionId = created.id;
    }
  }

  const credSave = await saveEncryptedCredentials(supabase, {
    businessId: state.businessId,
    connectionId: connectionId!,
    provider: "woocommerce",
    accessToken: body.consumer_key,
    refreshToken: body.consumer_secret,
    tokenType: "WooBasicAuth",
    scopes: [keyPermissions],
  });

  if (!credSave.ok) {
    return NextResponse.json(
      { error: credSave.error || "Could not store WooCommerce keys." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, connectionId });
}
