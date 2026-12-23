import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import { normalizeWooCommerceStoreUrl } from "@/lib/marketplaces/woocommerce";
import { verifyWooCommerceCredentials } from "@/lib/marketplaces/woocommerce-api";
import { saveEncryptedCredentials } from "@/lib/marketplaces/credentials";
import { getMarketplaceDefinition } from "@/lib/marketplaces/registry";
import { checkMarketplaceConnectionAllowance } from "@/lib/entitlements";

const connectSchema = z.object({
  storeUrl: z.string().trim().min(4),
  consumerKey: z.string().trim().min(8),
  consumerSecret: z.string().trim().min(8),
  storeLabel: z.string().trim().max(100).optional(),
  currency: z.string().trim().length(3).optional(),
  connectionId: z.string().uuid().optional(),
});

export async function POST(request: Request) {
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

  const body = await request.json().catch(() => null);
  const parsed = connectSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Enter a valid store URL, Consumer Key, and Consumer Secret." },
      { status: 400 }
    );
  }

  const storeUrl = normalizeWooCommerceStoreUrl(parsed.data.storeUrl);
  if (!storeUrl) {
    return NextResponse.json(
      { error: "Enter a valid public HTTPS WooCommerce store URL." },
      { status: 400 }
    );
  }

  const verifyRes = await verifyWooCommerceCredentials({
    storeUrl,
    consumerKey: parsed.data.consumerKey,
    consumerSecret: parsed.data.consumerSecret,
  });

  if (!verifyRes.ok) {
    return NextResponse.json(
      {
        error:
          verifyRes.error?.message ||
          "Could not verify WooCommerce REST API keys. Ensure Permalinks are enabled and keys have Read/Write access.",
      },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  const def = getMarketplaceDefinition("woocommerce");
  if (!supabase || !def) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const hostname = new URL(storeUrl).hostname;
  const displayName = parsed.data.storeLabel?.trim() || hostname;
  const accountKey = `woocommerce:${hostname}`;
  const currency = (parsed.data.currency || "USD").toUpperCase();
  const nowIso = new Date().toISOString();

  let connectionId: string | null = parsed.data.connectionId ?? null;

  if (!connectionId) {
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

  if (connectionId) {
    const { data: existing } = await supabase
      .from("marketplace_connections")
      .select("id, settings")
      .eq("id", connectionId)
      .eq("business_id", tenant.activeBusiness.id)
      .eq("provider", "woocommerce")
      .maybeSingle();

    if (existing) {
      await supabase
        .from("marketplace_connections")
        .update({
          status: "connected",
          account_key: accountKey,
          account_identifier: displayName,
          shop_domain: storeUrl,
          currency,
          capabilities: def.capabilities,
          settings: {
            ...((existing.settings as Record<string, unknown>) ?? {}),
            storeUrl,
            authMode: "manual_keys",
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
      .eq("business_id", tenant.activeBusiness.id)
      .eq("provider", "woocommerce")
      .eq("account_key", accountKey)
      .maybeSingle();

    if (existingByKey) {
      connectionId = existingByKey.id;
      await supabase
        .from("marketplace_connections")
        .update({
          status: "connected",
          account_identifier: displayName,
          shop_domain: storeUrl,
          currency,
          capabilities: def.capabilities,
          settings: {
            ...((existingByKey.settings as Record<string, unknown>) ?? {}),
            storeUrl,
            authMode: "manual_keys",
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
          business_id: tenant.activeBusiness.id,
          provider: "woocommerce",
          region: "US",
          environment: "production",
          account_key: accountKey,
          account_identifier: displayName,
          shop_domain: storeUrl,
          currency,
          status: "connected",
          capabilities: def.capabilities,
          policies: {},
          settings: {
            storeUrl,
            authMode: "manual_keys",
          },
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
    businessId: tenant.activeBusiness.id,
    connectionId: connectionId!,
    provider: "woocommerce",
    accessToken: parsed.data.consumerKey,
    refreshToken: parsed.data.consumerSecret,
    tokenType: "WooBasicAuth",
    scopes: ["read_write"],
  });

  if (!credSave.ok) {
    return NextResponse.json(
      { error: credSave.error || "Could not save encrypted WooCommerce keys." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    connectionId,
    storeLabel: displayName,
  });
}
