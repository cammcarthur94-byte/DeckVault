import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import { verifyShopifyConnectionReadiness } from "@/lib/marketplaces/shopify-workflows";

const verifySchema = z.object({
  connectionId: z.string().uuid(),
  action: z.enum(["verify", "register_missing"]).default("verify"),
});

async function requireAdmin() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return {
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return {
      error: NextResponse.json(
        { error: "Admin or Owner role required to verify or register Shopify webhooks." },
        { status: 403 }
      ),
    };
  }
  return { tenant };
}

async function loadShopifyConnection(
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>,
  businessId: string,
  connectionId: string
) {
  const { data } = await supabase
    .from("marketplace_connections")
    .select("id, provider")
    .eq("id", connectionId)
    .eq("business_id", businessId)
    .eq("provider", "shopify")
    .maybeSingle();
  return data;
}

/**
 * Admin-only cached verification status. Does not call Shopify.
 */
export async function GET(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  const { tenant } = auth;

  const url = new URL(request.url);
  const parsed = verifySchema.safeParse({
    connectionId: url.searchParams.get("connectionId"),
    action: "verify",
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: "A valid Shopify connectionId is required." },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const businessId = tenant.activeBusiness!.id;
  const conn = await loadShopifyConnection(
    supabase,
    businessId,
    parsed.data.connectionId
  );
  if (!conn) {
    return NextResponse.json(
      { error: "Shopify connection not found." },
      { status: 404 }
    );
  }

  const { data: full } = await supabase
    .from("marketplace_connections")
    .select(
      "id, webhook_verified_at, webhook_status, last_webhook_delivery_at, last_webhook_topic, settings"
    )
    .eq("id", parsed.data.connectionId)
    .eq("business_id", businessId)
    .maybeSingle();

  return NextResponse.json({
    verification: {
      webhookVerifiedAt: full?.webhook_verified_at ?? null,
      webhookStatus: full?.webhook_status ?? {},
      lastWebhookDeliveryAt: full?.last_webhook_delivery_at ?? null,
      lastWebhookTopic: full?.last_webhook_topic ?? null,
      scopeVerification:
        (full?.settings as Record<string, unknown> | null)?.scopeVerification ??
        null,
    },
  });
}

/**
 * Admin-only live verification through Shopify. The POST action
 * "register_missing" creates missing required webhook subscriptions and fixes
 * subscriptions that point to the wrong callback URL. It does not create or
 * change products or listings.
 */
export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  const { tenant } = auth;

  const body = await request.json().catch(() => null);
  const parsed = verifySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid Shopify webhook verification request." },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const businessId = tenant.activeBusiness!.id;
  const conn = await loadShopifyConnection(
    supabase,
    businessId,
    parsed.data.connectionId
  );
  if (!conn) {
    return NextResponse.json(
      { error: "Shopify connection not found." },
      { status: 404 }
    );
  }

  const result = await verifyShopifyConnectionReadiness(
    supabase,
    businessId,
    parsed.data.connectionId,
    { registerMissing: parsed.data.action === "register_missing" }
  );

  if (result.error && !result.shopDomain) {
    return NextResponse.json(
      { ok: false, error: result.error, verification: result },
      { status: 422 }
    );
  }

  return NextResponse.json(
    {
      ok: result.ok,
      action: parsed.data.action,
      verification: result,
      ...(result.ok
        ? {}
        : {
            error:
              result.error ||
              "Shopify verification found missing scopes or webhook subscriptions.",
          }),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
