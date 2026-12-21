import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  refreshSquareConnectionMetadata,
  syncSquareOrdersToDb,
} from "@/lib/marketplaces/square-workflows";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

const syncSchema = z.object({
  connectionId: z.string().uuid(),
  syncType: z.enum(["metadata", "orders"]).default("metadata"),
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
  const parsed = syncSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid Square sync payload." },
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

  const { data: connection } = await supabase
    .from("marketplace_connections")
    .select("*")
    .eq("id", parsed.data.connectionId)
    .eq("business_id", tenant.activeBusiness.id)
    .eq("provider", "square")
    .maybeSingle();

  if (!connection) {
    return NextResponse.json(
      { error: "Square connection not found." },
      { status: 404 }
    );
  }

  if (parsed.data.syncType === "orders") {
    const res = await syncSquareOrdersToDb(supabase, {
      businessId: tenant.activeBusiness.id,
      connection: connection as MarketplaceConnectionRecord,
    });
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: 400 });
    }
    return NextResponse.json(res);
  }

  const res = await refreshSquareConnectionMetadata(supabase, {
    businessId: tenant.activeBusiness.id,
    connection: connection as MarketplaceConnectionRecord,
  });
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: 400 });
  }
  return NextResponse.json(res);
}
