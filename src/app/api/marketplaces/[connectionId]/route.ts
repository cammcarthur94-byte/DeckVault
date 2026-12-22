import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import {
  deleteEncryptedCredentials,
  getValidEbayAccessToken,
} from "@/lib/marketplaces/credentials";
import { fetchEbaySellerIdentity } from "@/lib/marketplaces/ebay-api";
import { revalidateEbayConnectionListings } from "@/lib/marketplaces/ebay-workflows";
import {
  getConnectionListingLimitStatus,
  normalizeListingLimits,
} from "@/lib/marketplaces/listing-limits";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

const patchConnectionSchema = z.object({
  action: z.enum(["update", "refresh_health", "disconnect"]).default("update"),
  region: z.string().trim().min(2).max(10).optional(),
  account_identifier: z.string().trim().max(120).nullable().optional(),
  shop_domain: z.string().trim().max(200).nullable().optional(),
  enabled_marketplaces: z.array(z.string().trim().max(24)).optional(),
  policies: z.record(z.string(), z.unknown()).optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ connectionId: string }> }
) {
  const { connectionId } = await context.params;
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

  const [{ data: connection }, { data: policies }, { data: profiles }, { data: syncLogs }] =
    await Promise.all([
      supabase
        .from("marketplace_connections")
        .select("*")
        .eq("id", connectionId)
        .eq("business_id", tenant.activeBusiness.id)
        .maybeSingle(),
      supabase
        .from("ebay_business_policies")
        .select("*")
        .eq("connection_id", connectionId)
        .eq("business_id", tenant.activeBusiness.id)
        .order("marketplace_id", { ascending: true })
        .order("policy_type", { ascending: true })
        .order("name", { ascending: true }),
      supabase
        .from("ebay_selling_profiles")
        .select("*")
        .eq("connection_id", connectionId)
        .eq("business_id", tenant.activeBusiness.id)
        .order("is_archived", { ascending: true })
        .order("is_default", { ascending: false })
        .order("name", { ascending: true }),
      supabase
        .from("marketplace_sync_logs")
        .select("*")
        .eq("connection_id", connectionId)
        .eq("business_id", tenant.activeBusiness.id)
        .order("started_at", { ascending: false })
        .limit(25),
    ]);

  if (!connection) {
    return NextResponse.json(
      { error: "Marketplace connection not found." },
      { status: 404 }
    );
  }

  const listingLimitStatus = await getConnectionListingLimitStatus(
    supabase,
    tenant.activeBusiness.id,
    connection as Pick<
      MarketplaceConnectionRecord,
      "id" | "provider" | "region" | "settings" | "account_identifier" | "shop_domain"
    >
  );

  return NextResponse.json({
    connection,
    policies: policies ?? [],
    profiles: profiles ?? [],
    syncLogs: syncLogs ?? [],
    listingLimitStatus,
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ connectionId: string }> }
) {
  const { connectionId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = patchConnectionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid update payload." },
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

  const { data: existing } = await supabase
    .from("marketplace_connections")
    .select("*")
    .eq("id", connectionId)
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json(
      { error: "Marketplace connection not found." },
      { status: 404 }
    );
  }

  if (parsed.data.action === "disconnect") {
    await deleteEncryptedCredentials(
      supabase,
      tenant.activeBusiness.id,
      connectionId
    );
    const { data: updated, error } = await supabase
      .from("marketplace_connections")
      .update({
        status: "disconnected",
        token_expires_at: null,
        auth_error: null,
        last_error: null,
      })
      .eq("id", connectionId)
      .eq("business_id", tenant.activeBusiness.id)
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ connection: updated, disconnected: true });
  }

  if (parsed.data.action === "refresh_health" && existing.provider === "ebay") {
    const tokenRes = await getValidEbayAccessToken(
      supabase,
      tenant.activeBusiness.id,
      connectionId
    );
    const nowIso = new Date().toISOString();

    if (!tokenRes.ok || !tokenRes.accessToken) {
      await supabase.from("marketplace_sync_logs").insert({
        business_id: tenant.activeBusiness.id,
        connection_id: connectionId,
        provider: "ebay",
        sync_type: "health_check",
        status: "failed",
        error_message: tokenRes.error || "Token verification failed",
        completed_at: nowIso,
      });
      return NextResponse.json(
        {
          error: tokenRes.error || "eBay token refresh failed.",
          needsReconnect: Boolean(tokenRes.needsReconnect),
        },
        { status: 401 }
      );
    }

    const identity = await fetchEbaySellerIdentity(tokenRes.accessToken);
    const accountLabel = identity.ok
      ? identity.data?.username
        ? `${identity.data.username} (${existing.environment || "sandbox"})`
        : existing.account_identifier
      : existing.account_identifier;

    const { data: updated } = await supabase
      .from("marketplace_connections")
      .update({
        status: "connected",
        account_identifier: accountLabel,
        last_synced_at: nowIso,
        auth_error: null,
        last_error: null,
      })
      .eq("id", connectionId)
      .eq("business_id", tenant.activeBusiness.id)
      .select("*")
      .single();

    await supabase.from("marketplace_sync_logs").insert({
      business_id: tenant.activeBusiness.id,
      connection_id: connectionId,
      provider: "ebay",
      sync_type: "health_check",
      status: "completed",
      items_processed: 1,
      details: {
        tokenRefreshed: Boolean(tokenRes.refreshed),
        username: identity.data?.username ?? null,
      },
      completed_at: nowIso,
    });

    return NextResponse.json({
      connection: updated,
      healthy: true,
      tokenRefreshed: Boolean(tokenRes.refreshed),
    });
  }

  // Standard settings/preferences update
  const updates: Record<string, unknown> = {};
  if (parsed.data.region) updates.region = parsed.data.region.toUpperCase();
  if (parsed.data.account_identifier !== undefined) {
    updates.account_identifier =
      parsed.data.account_identifier?.trim() || null;
  }
  if (parsed.data.shop_domain !== undefined) {
    updates.shop_domain = parsed.data.shop_domain?.trim() || null;
  }
  if (parsed.data.enabled_marketplaces) {
    updates.enabled_marketplaces = parsed.data.enabled_marketplaces;
  }
  if (parsed.data.policies) {
    updates.policies = {
      ...(existing.policies ?? {}),
      ...parsed.data.policies,
    };
  }
  if (parsed.data.settings) {
    const nextSettings: Record<string, unknown> = {
      ...(existing.settings ?? {}),
      ...parsed.data.settings,
    };
    if (Object.prototype.hasOwnProperty.call(parsed.data.settings, "listingLimits")) {
      nextSettings.listingLimits = normalizeListingLimits(
        parsed.data.settings.listingLimits
      );
    }
    updates.settings = nextSettings;
  }

  const { data: updated, error } = await supabase
    .from("marketplace_connections")
    .update(updates)
    .eq("id", connectionId)
    .eq("business_id", tenant.activeBusiness.id)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  let revalidation:
    | Awaited<ReturnType<typeof revalidateEbayConnectionListings>>
    | null = null;
  if (
    existing.provider === "ebay" &&
    parsed.data.policies &&
    updated?.policies
  ) {
    revalidation = await revalidateEbayConnectionListings(supabase, {
      businessId: tenant.activeBusiness.id,
      connection: {
        id: connectionId,
        region: updated.region as string,
        policies: updated.policies as Record<string, unknown>,
      },
    });
  }

  return NextResponse.json({ connection: updated, revalidation });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ connectionId: string }> }
) {
  const { connectionId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required." },
      { status: 403 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  await deleteEncryptedCredentials(
    supabase,
    tenant.activeBusiness.id,
    connectionId
  );

  const { error } = await supabase
    .from("marketplace_connections")
    .delete()
    .eq("id", connectionId)
    .eq("business_id", tenant.activeBusiness.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ deleted: true });
}
