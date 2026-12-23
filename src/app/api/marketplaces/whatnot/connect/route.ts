import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import {
  fetchWhatnotCurrentUser,
  verifyWhatnotToken,
} from "@/lib/marketplaces/whatnot-api";
import { saveEncryptedCredentials } from "@/lib/marketplaces/credentials";
import { getMarketplaceDefinition } from "@/lib/marketplaces/registry";
import { checkMarketplaceConnectionAllowance } from "@/lib/entitlements";

const connectSchema = z.object({
  accessToken: z
    .string()
    .trim()
    .min(10, "Enter a valid Whatnot Seller API Personal Access Token"),
  accountLabel: z.string().trim().max(100).optional(),
  connectionId: z.string().uuid().optional(),
});

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required to connect Whatnot." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = connectSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          "Enter a valid Whatnot Personal Access Token (starts with wn_pat_tk_).",
      },
      { status: 400 }
    );
  }

  const { accessToken, accountLabel, connectionId: existingConnId } =
    parsed.data;

  // Verify live against Whatnot Seller API REST v2 & fetch seller profile/currency
  const [userRes, verifyRes] = await Promise.all([
    fetchWhatnotCurrentUser(accessToken),
    verifyWhatnotToken(accessToken),
  ]);
  if (!verifyRes.ok && !userRes.ok) {
    return NextResponse.json(
      {
        error:
          userRes.error?.message ||
          verifyRes.error?.message ||
          "Could not verify Whatnot Personal Access Token. Make sure it was generated in Whatnot Seller Hub → Seller API.",
      },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  const def = getMarketplaceDefinition("whatnot");
  if (!supabase || !def) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  if (!existingConnId) {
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

  const detectedUsername = userRes.ok && userRes.data?.username
    ? `@${userRes.data.username}`
    : null;
  const detectedCurrency =
    userRes.ok && userRes.data?.seller_currency
      ? userRes.data.seller_currency.toUpperCase()
      : "USD";
  const detectedRegion =
    userRes.ok && userRes.data?.country_code
      ? userRes.data.country_code.toUpperCase()
      : "US";

  const displayName =
    accountLabel?.trim() || detectedUsername || "Whatnot Seller";
  const accountKey = `whatnot:${displayName.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "default"}`;
  const nowIso = new Date().toISOString();

  let connectionId: string | null = existingConnId ?? null;

  if (connectionId) {
    const { data: existing } = await supabase
      .from("marketplace_connections")
      .select("id, settings")
      .eq("id", connectionId)
      .eq("business_id", tenant.activeBusiness.id)
      .eq("provider", "whatnot")
      .maybeSingle();

    if (existing) {
      await supabase
        .from("marketplace_connections")
        .update({
          status: "connected",
          region: detectedRegion,
          currency: detectedCurrency,
          account_identifier: displayName,
          capabilities: def.capabilities,
          settings: {
            ...((existing.settings as Record<string, unknown>) ?? {}),
            authMode: "pat",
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
    const { data: existingRow } = await supabase
      .from("marketplace_connections")
      .select("id, settings")
      .eq("business_id", tenant.activeBusiness.id)
      .eq("provider", "whatnot")
      .limit(1)
      .maybeSingle();

    if (existingRow) {
      connectionId = existingRow.id;
      await supabase
        .from("marketplace_connections")
        .update({
          status: "connected",
          region: detectedRegion,
          currency: detectedCurrency,
          account_identifier: displayName,
          capabilities: def.capabilities,
          settings: {
            ...((existingRow.settings as Record<string, unknown>) ?? {}),
            authMode: "pat",
          },
          last_synced_at: nowIso,
          auth_error: null,
          last_error: null,
        })
        .eq("id", existingRow.id);
    } else {
      const { data: created, error: createErr } = await supabase
        .from("marketplace_connections")
        .insert({
          business_id: tenant.activeBusiness.id,
          provider: "whatnot",
          region: detectedRegion,
          environment: "production",
          account_key: accountKey,
          account_identifier: displayName,
          currency: detectedCurrency,
          status: "connected",
          capabilities: def.capabilities,
          policies: {},
          settings: { authMode: "pat" },
          last_synced_at: nowIso,
        })
        .select("id")
        .single();

      if (createErr || !created) {
        return NextResponse.json(
          { error: createErr?.message || "Could not save Whatnot connection." },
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
      provider: "whatnot",
      accessToken,
      tokenType: "Bearer",
      scopes: ["seller_api_v2"],
    });
    if (!credSave.ok) {
      return NextResponse.json(
        { error: credSave.error || "Could not save encrypted Whatnot token." },
        { status: 500 }
      );
    }
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to encrypt Whatnot token.",
      },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    connectionId,
    accountLabel: displayName,
  });
}
