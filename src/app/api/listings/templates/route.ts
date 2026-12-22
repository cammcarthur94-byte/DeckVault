import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  BUILTIN_STUDIO_TEMPLATES,
  type SavedListingTemplate,
} from "@/lib/listings/templates";

const TEMPLATES_METADATA_KEY = "deckledger_listing_templates";

const saveTemplateSchema = z.object({
  id: z.string().trim().max(80).optional(),
  name: z.string().trim().min(2, "Template name is required").max(80),
  gameSlug: z.string().trim().min(1).max(40).default("all"),
  marketplace: z.string().trim().min(1).max(40).default("all"),
  condition: z.string().trim().min(1).max(30).default("all"),
  listingType: z.enum(["fixed_price", "auction", "storefront"]).default("fixed_price"),
  titlePattern: z.string().trim().min(3).max(200),
  descriptionTemplate: z.string().trim().max(1000).default(""),
  pricingStrategy: z
    .enum([
      "match_market",
      "percent_markup",
      "percent_discount",
      "fixed_markup",
      "fixed_discount",
      "profit_margin",
    ])
    .default("match_market"),
  pricingAdjustment: z.number().min(-95).max(500).default(0),
  minPrice: z.number().min(0).max(100000).nullable().optional(),
  shippingNote: z.string().trim().max(300).default(""),
  returnPolicy: z.string().trim().max(300).default(""),
  categoryHint: z.string().trim().max(120).default("Trading Card Singles"),
  imagePreference: z
    .enum(["scanned_first", "catalog_first", "both"])
    .default("scanned_first"),
});

function extractBusinessTemplates(
  userMetadata: Record<string, unknown> | undefined,
  businessId: string
): SavedListingTemplate[] {
  const all = userMetadata?.[TEMPLATES_METADATA_KEY];
  if (!all || typeof all !== "object") return [];
  const list = (all as Record<string, unknown>)[businessId];
  if (!Array.isArray(list)) return [];
  return list.filter(
    (t): t is SavedListingTemplate =>
      Boolean(t && typeof t === "object" && typeof (t as SavedListingTemplate).id === "string")
  );
}

export async function GET() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({
      templates: [...BUILTIN_STUDIO_TEMPLATES],
      customTemplates: [],
    });
  }

  const { data: userRes } = await supabase.auth.getUser();
  const custom = extractBusinessTemplates(
    userRes.user?.user_metadata as Record<string, unknown> | undefined,
    tenant.activeBusiness.id
  );

  return NextResponse.json({
    templates: [...custom, ...BUILTIN_STUDIO_TEMPLATES],
    customTemplates: custom,
  });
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
  const parsed = saveTemplateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid template fields.", issues: parsed.error.flatten() },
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
    existingMeta[TEMPLATES_METADATA_KEY] &&
    typeof existingMeta[TEMPLATES_METADATA_KEY] === "object"
      ? ({
          ...(existingMeta[TEMPLATES_METADATA_KEY] as Record<string, unknown>),
        } as Record<string, SavedListingTemplate[]>)
      : {};

  const currentList = extractBusinessTemplates(
    existingMeta,
    tenant.activeBusiness.id
  );

  const templateId =
    parsed.data.id && !parsed.data.id.startsWith("builtin_")
      ? parsed.data.id
      : `tpl_${randomUUID().slice(0, 12)}`;

  const saved: SavedListingTemplate = {
    id: templateId,
    name: parsed.data.name,
    gameSlug: parsed.data.gameSlug,
    marketplace: parsed.data.marketplace,
    condition: parsed.data.condition,
    listingType: parsed.data.listingType,
    titlePattern: parsed.data.titlePattern,
    descriptionTemplate: parsed.data.descriptionTemplate,
    pricingStrategy: parsed.data.pricingStrategy,
    pricingAdjustment: parsed.data.pricingAdjustment,
    minPrice: parsed.data.minPrice ?? null,
    shippingNote: parsed.data.shippingNote,
    returnPolicy: parsed.data.returnPolicy,
    categoryHint: parsed.data.categoryHint,
    imagePreference: parsed.data.imagePreference,
    isDefault: false,
    createdAt: new Date().toISOString(),
  };

  const nextList = [
    saved,
    ...currentList.filter((t) => t.id !== templateId),
  ].slice(0, 40);

  existingMap[tenant.activeBusiness.id] = nextList;

  const { error } = await supabase.auth.updateUser({
    data: {
      [TEMPLATES_METADATA_KEY]: existingMap,
    },
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(
    {
      template: saved,
      templates: [...nextList, ...BUILTIN_STUDIO_TEMPLATES],
    },
    { status: 201 }
  );
}

export async function DELETE(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const templateId = (searchParams.get("id") || "").trim();
  if (!templateId || templateId.startsWith("builtin_")) {
    return NextResponse.json(
      { error: "Built-in templates cannot be deleted." },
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
    existingMeta[TEMPLATES_METADATA_KEY] &&
    typeof existingMeta[TEMPLATES_METADATA_KEY] === "object"
      ? ({
          ...(existingMeta[TEMPLATES_METADATA_KEY] as Record<string, unknown>),
        } as Record<string, SavedListingTemplate[]>)
      : {};

  const currentList = extractBusinessTemplates(
    existingMeta,
    tenant.activeBusiness.id
  );
  const nextList = currentList.filter((t) => t.id !== templateId);
  existingMap[tenant.activeBusiness.id] = nextList;

  const { error } = await supabase.auth.updateUser({
    data: {
      [TEMPLATES_METADATA_KEY]: existingMap,
    },
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    deletedId: templateId,
    templates: [...nextList, ...BUILTIN_STUDIO_TEMPLATES],
  });
}
