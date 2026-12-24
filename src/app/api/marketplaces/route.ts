import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import {
  getMarketplaceDefinition,
  MARKETPLACE_REGISTRY,
} from "@/lib/marketplaces/registry";
import { getEbayConfig, getEbayMarketplaceInfo } from "@/lib/marketplaces/ebay";
import type { MarketplaceProvider } from "@/lib/marketplaces/types";
import { checkMarketplaceConnectionAllowance } from "@/lib/entitlements";

const upsertConnectionSchema = z.object({
  provider: z.enum([
    "ebay",
    "tcgplayer",
    "shopify",
    "whatnot",
    "mana_pool",
    "misprint",
    "cardmarket",
    "square",
    "wix",
    "woocommerce",
  ]),
  region: z.string().trim().min(2).max(10).default("US"),
  account_key: z.string().trim().max(120).optional(),
  account_identifier: z.string().trim().max(120).nullable().optional(),
  enabled_marketplaces: z.array(z.string().trim().max(24)).optional(),
  policies: z
    .object({
      shippingPolicyId: z.string().trim().max(80).optional(),
      returnPolicyId: z.string().trim().max(80).optional(),
      paymentPolicyId: z.string().trim().max(80).optional(),
      merchantLocationKey: z.string().trim().max(80).optional(),
      environment: z.enum(["sandbox", "production"]).optional(),
    })
    .optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
});

export async function GET() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const { data, error } = await supabase
    .from("marketplace_connections")
    .select("*")
    .eq("business_id", tenant.activeBusiness.id)
    .order("provider", { ascending: true })
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const ebay = getEbayConfig();

  return NextResponse.json({
    connections: data ?? [],
    registry: MARKETPLACE_REGISTRY,
    ebayOAuthReady: ebay.isConfigured,
    ebayEnvironment: ebay.environment,
  });
}

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required to configure marketplaces." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = upsertConnectionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid marketplace configuration." },
      { status: 400 }
    );
  }

  const def = getMarketplaceDefinition(
    parsed.data.provider as MarketplaceProvider
  );
  if (!def) {
    return NextResponse.json(
      { error: "Unsupported marketplace provider." },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const regionUpper = parsed.data.region.toUpperCase();
  const accountKey =
    parsed.data.account_key?.trim().toLowerCase() ||
    `${parsed.data.provider}:${regionUpper.toLowerCase()}`;

  const { data: existing } = await supabase
    .from("marketplace_connections")
    .select("id, status, policies, enabled_marketplaces, settings")
    .eq("business_id", tenant.activeBusiness.id)
    .eq("provider", parsed.data.provider)
    .eq("account_key", accountKey)
    .maybeSingle();

  if (!existing) {
    const allowance = await checkMarketplaceConnectionAllowance(supabase, {
      businessId: tenant.activeBusiness.id,
    });
    if (!allowance.allowed) {
      return NextResponse.json(
        {
          error:
            allowance.error ??
            "Marketplace connection limit reached for this workspace plan.",
          code: "ENTITLEMENT_LIMIT_REACHED",
          current: allowance.current,
          limit: allowance.limit,
        },
        { status: 403 }
      );
    }
  }

  const defaultStatus =
    def.capabilities.authentication === "csv_only"
      ? "csv_only"
      : existing?.status || "disconnected";

  const mpInfo =
    parsed.data.provider === "ebay"
      ? getEbayMarketplaceInfo(regionUpper)
      : null;

  const enabledMarketplaces =
    parsed.data.enabled_marketplaces ??
    existing?.enabled_marketplaces ??
    (mpInfo ? [mpInfo.marketplaceId] : []);

  const { data, error } = await supabase
    .from("marketplace_connections")
    .upsert(
      {
        business_id: tenant.activeBusiness.id,
        provider: parsed.data.provider,
        account_key: accountKey,
        region: regionUpper,
        currency:
          mpInfo?.currency ??
          (parsed.data.provider === "cardmarket" ? "EUR" : "USD"),
        enabled_marketplaces: enabledMarketplaces,
        status: defaultStatus,
        account_identifier: parsed.data.account_identifier ?? null,
        capabilities: def.capabilities,
        policies: {
          ...(existing?.policies ?? {}),
          ...(parsed.data.policies ?? {}),
        },
        settings: {
          ...((existing?.settings as Record<string, unknown> | null) ?? {}),
          ...(parsed.data.settings ?? {}),
        },
      },
      { onConflict: "business_id,provider,account_key" }
    )
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ connection: data }, { status: 201 });
}
