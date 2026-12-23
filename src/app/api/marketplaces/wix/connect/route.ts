import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import { verifyWixCredentials } from "@/lib/marketplaces/wix-api";
import { saveEncryptedCredentials } from "@/lib/marketplaces/credentials";
import { getMarketplaceDefinition } from "@/lib/marketplaces/registry";
import { checkMarketplaceConnectionAllowance } from "@/lib/entitlements";

const connectSchema = z.object({
  apiKey: z.string().trim().min(10, "Enter a valid Wix API Key"),
  siteId: z.string().trim().min(6, "Enter your Wix Site ID"),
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
      { error: "Admin or Owner role required to connect Wix." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = connectSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Enter a valid Wix API Key and Wix Site ID." },
      { status: 400 }
    );
  }

  const {
    apiKey,
    siteId,
    storeLabel,
    currency,
    connectionId: existingConnId,
  } = parsed.data;

  // Verify live against Wix Stores API
  const verifyRes = await verifyWixCredentials(apiKey, siteId);
  if (!verifyRes.ok) {
    return NextResponse.json(
      {
        error:
          verifyRes.error?.message ||
          "Could not verify Wix API Key & Site ID. Make sure your API Key has Wix Stores & eCommerce permissions.",
      },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  const def = getMarketplaceDefinition("wix");
  if (!supabase || !def) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const displayName = storeLabel?.trim() || `Wix Store (${siteId.slice(0, 8)})`;
  const accountKey = `wix:${siteId}`;
  const resolvedCurrency = (currency || "USD").toUpperCase();
  const nowIso = new Date().toISOString();

  let connectionId: string | null = existingConnId ?? null;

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
      .eq("provider", "wix")
      .maybeSingle();

    if (existing) {
      await supabase
        .from("marketplace_connections")
        .update({
          status: "connected",
          account_key: accountKey,
          account_identifier: displayName,
          currency: resolvedCurrency,
          capabilities: def.capabilities,
          settings: {
            ...((existing.settings as Record<string, unknown>) ?? {}),
            wixSiteId: siteId,
            authMode: "api_key",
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
      .eq("provider", "wix")
      .eq("account_key", accountKey)
      .maybeSingle();

    if (existingByKey) {
      connectionId = existingByKey.id;
      await supabase
        .from("marketplace_connections")
        .update({
          status: "connected",
          account_identifier: displayName,
          currency: resolvedCurrency,
          capabilities: def.capabilities,
          settings: {
            ...((existingByKey.settings as Record<string, unknown>) ?? {}),
            wixSiteId: siteId,
            authMode: "api_key",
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
          provider: "wix",
          region: "US",
          environment: "production",
          account_key: accountKey,
          account_identifier: displayName,
          currency: resolvedCurrency,
          status: "connected",
          capabilities: def.capabilities,
          policies: {},
          settings: {
            wixSiteId: siteId,
            authMode: "api_key",
          },
          last_synced_at: nowIso,
        })
        .select("id")
        .single();

      if (createErr || !created) {
        return NextResponse.json(
          { error: createErr?.message || "Could not save Wix connection." },
          { status: 500 }
        );
      }
      connectionId = created.id;
    }
  }

  try {
    const credSave = await saveEncryptedCredentials(supabase, {
      businessId: tenant.activeBusiness.id,
      connectionId: connectionId!,
      provider: "wix",
      accessToken: apiKey,
      tokenType: "ApiKey",
      scopes: ["wix_stores", "wix_ecom"],
    });
    if (!credSave.ok) {
      return NextResponse.json(
        { error: credSave.error || "Could not save encrypted Wix API Key." },
        { status: 500 }
      );
    }
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to encrypt Wix API Key.",
      },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    connectionId,
    storeLabel: displayName,
    totalProducts: verifyRes.data?.totalProducts ?? 0,
  });
}
