import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  getConnectionListingLimitStatus,
  getListingLimitBlockMessage,
} from "@/lib/marketplaces/listing-limits";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

const recordSendSchema = z
  .object({
    connectionId: z.string().uuid().optional(),
    provider: z.string().trim().min(2).max(40).optional(),
    quantity: z.number().int().min(1).max(10000),
  })
  .refine((data) => Boolean(data.connectionId || data.provider), {
    message: "connectionId or provider is required",
  });

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = recordSendSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid listing send payload." },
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

  let connectionQuery = supabase
    .from("marketplace_connections")
    .select("id, provider, region, settings, account_identifier, shop_domain")
    .eq("business_id", tenant.activeBusiness.id);

  if (parsed.data.connectionId) {
    connectionQuery = connectionQuery.eq("id", parsed.data.connectionId);
  } else {
    connectionQuery = connectionQuery.eq("provider", parsed.data.provider!);
  }

  const { data: connection, error: connectionError } = await connectionQuery
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (connectionError) {
    return NextResponse.json({ error: connectionError.message }, { status: 500 });
  }
  if (!connection) {
    return NextResponse.json(
      { error: "Marketplace connection not found." },
      { status: 404 }
    );
  }

  const status = await getConnectionListingLimitStatus(
    supabase,
    tenant.activeBusiness.id,
    connection as Pick<
      MarketplaceConnectionRecord,
      "id" | "provider" | "region" | "settings" | "account_identifier" | "shop_domain"
    >
  );

  const allowed = status.effectiveRemaining;
  if (allowed !== null && parsed.data.quantity > allowed) {
    return NextResponse.json(
      {
        error:
          allowed <= 0
            ? getListingLimitBlockMessage(status)
            : `Only ${allowed} more listing${allowed === 1 ? "" : "s"} can be sent to ${status.provider}.`,
        limitStatus: status,
      },
      { status: 429 }
    );
  }

  const nowIso = new Date().toISOString();
  const { error: logError } = await supabase
    .from("marketplace_sync_logs")
    .insert({
      business_id: tenant.activeBusiness.id,
      connection_id: connection.id,
      provider: connection.provider,
      sync_type: "listings",
      status: "completed",
      items_processed: parsed.data.quantity,
      items_failed: 0,
      details: {
        kind: "csv_export",
        provider: connection.provider,
        quantity: parsed.data.quantity,
      },
      completed_at: nowIso,
    });

  if (logError) {
    return NextResponse.json({ error: logError.message }, { status: 500 });
  }

  const nextStatus = await getConnectionListingLimitStatus(
    supabase,
    tenant.activeBusiness.id,
    connection as Pick<
      MarketplaceConnectionRecord,
      "id" | "provider" | "region" | "settings" | "account_identifier" | "shop_domain"
    >
  );

  return NextResponse.json({
    recorded: parsed.data.quantity,
    limitStatus: nextStatus,
  });
}
