import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  DEFAULT_SMART_PRICING_DEFAULTS,
  SMART_PRICING_DEFAULTS_METADATA_KEY,
  normalizeSmartPricingDefaults,
  type SavedSmartPricingDefaults,
} from "@/lib/listings/pricing-defaults";

const saveSchema = z.object({
  strategy: z.enum([
    "match_market",
    "percent_markup",
    "percent_discount",
    "fixed_markup",
    "fixed_discount",
    "profit_margin",
  ]),
  adjustmentValue: z.number().min(-100000).max(100000).default(0),
  minPrice: z.number().min(0).max(1000000).nullable().optional(),
  roundToCents: z.enum(["none", "99", "95"]).default("none"),
});

function extractDefaults(
  userMetadata: Record<string, unknown> | undefined,
  businessId: string
): SavedSmartPricingDefaults {
  const all = userMetadata?.[SMART_PRICING_DEFAULTS_METADATA_KEY];
  if (!all || typeof all !== "object") {
    return { ...DEFAULT_SMART_PRICING_DEFAULTS };
  }
  return normalizeSmartPricingDefaults(
    (all as Record<string, unknown>)[businessId]
  );
}

export async function GET() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ defaults: DEFAULT_SMART_PRICING_DEFAULTS });
  }

  const { data: userRes } = await supabase.auth.getUser();
  const defaults = extractDefaults(
    userRes.user?.user_metadata as Record<string, unknown> | undefined,
    tenant.activeBusiness.id
  );

  return NextResponse.json({ defaults });
}

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = saveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid smart pricing defaults.", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { data: userRes } = await supabase.auth.getUser();
  const existingMeta = (userRes.user?.user_metadata ?? {}) as Record<
    string,
    unknown
  >;
  const existingMap =
    existingMeta[SMART_PRICING_DEFAULTS_METADATA_KEY] &&
    typeof existingMeta[SMART_PRICING_DEFAULTS_METADATA_KEY] === "object"
      ? {
          ...(existingMeta[SMART_PRICING_DEFAULTS_METADATA_KEY] as Record<
            string,
            unknown
          >),
        }
      : {};

  const saved = normalizeSmartPricingDefaults(parsed.data);
  existingMap[tenant.activeBusiness.id] = saved;

  const { error } = await supabase.auth.updateUser({
    data: { [SMART_PRICING_DEFAULTS_METADATA_KEY]: existingMap },
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ defaults: saved });
}
