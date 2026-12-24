import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  getMarketPrice,
  validateManualPriceInput,
} from "@/lib/pricing/effective-price";

const overrideSchema = z.object({
  target: z.enum(["scan_item", "inventory_item"]),
  id: z.string().uuid(),
  manual_price: z.union([z.number(), z.string()]).nullable(),
});

const TABLE_CONFIG = {
  scan_item: {
    table: "scan_items",
    legacyColumn: "market_price_snapshot",
    snapshotColumns: "id, market_price, manual_price, market_price_snapshot",
  },
  inventory_item: {
    table: "inventory_items",
    legacyColumn: "estimated_market_value",
    snapshotColumns: "id, market_price, manual_price, estimated_market_value",
  },
} as const;

export async function PATCH(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = overrideSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid price override payload." },
      { status: 400 }
    );
  }

  let manualPrice: number | null = null;
  if (parsed.data.manual_price !== null) {
    const validated = validateManualPriceInput(parsed.data.manual_price);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }
    manualPrice = validated.price;
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const config = TABLE_CONFIG[parsed.data.target];
  const businessId = tenant.activeBusiness.id;

  const { data: existing } = await supabase
    .from(config.table)
    .select(config.snapshotColumns)
    .eq("id", parsed.data.id)
    .eq("business_id", businessId)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Item not found." }, { status: 404 });
  }

  const marketPrice = getMarketPrice(existing as Record<string, unknown>);
  const effectivePrice = manualPrice ?? marketPrice;
  const priceStatus =
    manualPrice !== null ? "manual" : marketPrice !== null ? "market" : "unavailable";

  const { data: updated, error } = await supabase
    .from(config.table)
    .update({
      manual_price: manualPrice,
      price_status: priceStatus,
      [config.legacyColumn]: effectivePrice,
    })
    .eq("id", parsed.data.id)
    .eq("business_id", businessId)
    .select(config.snapshotColumns)
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: error.message || "Could not save price." },
      { status: 500 }
    );
  }
  if (!updated) {
    return NextResponse.json({ error: "Item not found." }, { status: 404 });
  }

  return NextResponse.json({
    id: parsed.data.id,
    target: parsed.data.target,
    manual_price: manualPrice,
    market_price: marketPrice,
    effective_price: effectivePrice,
    price_status: priceStatus,
  });
}
