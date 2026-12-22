import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  BUILTIN_STUDIO_TEMPLATES,
  isBuiltinTemplate,
  type SavedListingTemplate,
} from "@/lib/listings/templates";
import {
  TEMPLATES_METADATA_KEY,
  duplicateTemplateRecord,
  extractBusinessTemplatesFromMeta,
  insertTemplateRecord,
  restoreTemplateVersionRecord,
  setDefaultTemplateRecord,
  updateTemplateRecord,
} from "@/lib/listings/template-store";

const itemSpecificSchema = z.object({
  name: z.string().trim().min(1).max(80),
  value: z.string().trim().min(1).max(300),
});

export const templateFieldsSchema = z.object({
  name: z.string().trim().min(2, "Template name is required").max(80),
  gameSlug: z.string().trim().min(1).max(40).default("all"),
  marketplace: z.string().trim().min(1).max(40).default("all"),
  condition: z.string().trim().min(1).max(30).default("all"),
  listingType: z.enum(["fixed_price", "auction", "storefront"]).default("fixed_price"),
  titlePattern: z.string().trim().min(3, "Title template is required").max(300),
  descriptionTemplate: z.string().trim().max(5000).default(""),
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
  shippingNote: z.string().trim().max(500).default(""),
  returnPolicy: z.string().trim().max(500).default(""),
  categoryHint: z.string().trim().max(120).default("Trading Card Singles"),
  imagePreference: z
    .enum(["scanned_first", "catalog_first", "both"])
    .default("scanned_first"),

  connectionId: z.string().trim().max(80).default("all"),
  setName: z.string().trim().max(160).default("all"),
  rarity: z.string().trim().max(100).default("all"),
  finish: z.string().trim().max(100).default("all"),
  priority: z.number().int().min(1).max(10000).default(100),

  descriptionFormat: z.enum(["plain", "html"]).default("plain"),
  itemSpecifics: z.array(itemSpecificSchema).max(30).default([]),
  conditionDescription: z.string().trim().max(500).default(""),
  shippingPolicyId: z.string().trim().max(160).default(""),
  returnPolicyId: z.string().trim().max(160).default(""),
  paymentPolicyId: z.string().trim().max(160).default(""),
  listingFormat: z.enum(["fixed_price", "auction", "storefront"]).optional(),
  productType: z.string().trim().max(160).default(""),
  vendor: z.string().trim().max(160).default(""),
  templateTags: z.array(z.string().trim().min(1).max(80)).max(40).default([]),
  collections: z.array(z.string().trim().min(1).max(80)).max(40).default([]),
  seoTitleTemplate: z.string().trim().max(300).default(""),
  seoDescriptionTemplate: z.string().trim().max(500).default(""),
  productStatus: z.enum(["active", "draft"]).default("active"),
  inventoryTracking: z.boolean().default(true),
  isDefault: z.boolean().default(false),
});

const patchSchema = z.object({
  id: z.string().trim().min(1).max(80),
  action: z
    .enum(["update", "duplicate", "set_default", "restore_version"])
    .default("update"),
  template: templateFieldsSchema.partial().optional(),
  version: z.number().int().min(1).optional(),
});

function responsePayload(customTemplates: SavedListingTemplate[], template?: SavedListingTemplate | null) {
  return {
    ...(template ? { template } : {}),
    templates: [...customTemplates, ...BUILTIN_STUDIO_TEMPLATES],
    customTemplates,
  };
}

async function loadUserTemplates(
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>,
  businessId: string
): Promise<{
  meta: Record<string, unknown>;
  templates: SavedListingTemplate[];
  error?: string;
}> {
  const { data: userRes, error: userError } = await supabase.auth.getUser();
  if (userError || !userRes.user) {
    return {
      meta: {},
      templates: [],
      error: "Could not read the signed-in user for template storage.",
    };
  }
  const meta = (userRes.user.user_metadata ?? {}) as Record<string, unknown>;
  return {
    meta,
    templates: extractBusinessTemplatesFromMeta(meta, businessId),
  };
}

async function persistUserTemplates(
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>,
  meta: Record<string, unknown>,
  businessId: string,
  templates: SavedListingTemplate[]
): Promise<string | null> {
  const existingMap =
    meta[TEMPLATES_METADATA_KEY] && typeof meta[TEMPLATES_METADATA_KEY] === "object"
      ? { ...(meta[TEMPLATES_METADATA_KEY] as Record<string, unknown>) }
      : {};
  existingMap[businessId] = templates;
  const { error } = await supabase.auth.updateUser({
    data: { [TEMPLATES_METADATA_KEY]: existingMap },
  });
  return error ? error.message : null;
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
      connections: [],
    });
  }

  const loaded = await loadUserTemplates(supabase, tenant.activeBusiness.id);
  const custom = loaded.templates;

  const { data: connectionRows } = await supabase
    .from("marketplace_connections")
    .select("id, provider, region, status, account_identifier, shop_domain")
    .eq("business_id", tenant.activeBusiness.id)
    .order("provider", { ascending: true });

  return NextResponse.json({
    ...responsePayload(custom),
    connections: (connectionRows ?? []).map((c) => ({
      id: c.id as string,
      provider: String(c.provider ?? "").toLowerCase(),
      label:
        (c.account_identifier as string | null) ||
        (c.shop_domain as string | null) ||
        (c.region as string | null) ||
        String(c.provider ?? "Account"),
      status: String(c.status ?? "disconnected"),
    })),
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
  const parsed = templateFieldsSchema.safeParse(body);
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

  const loaded = await loadUserTemplates(supabase, tenant.activeBusiness.id);
  if (loaded.error) {
    return NextResponse.json({ error: loaded.error }, { status: 500 });
  }

  const nowIso = new Date().toISOString();
  const templateId = `tpl_${randomUUID().slice(0, 12)}`;
  const result = insertTemplateRecord(
    loaded.templates,
    { ...parsed.data, id: templateId },
    nowIso
  );
  const persistError = await persistUserTemplates(
    supabase,
    loaded.meta,
    tenant.activeBusiness.id,
    result.templates
  );
  if (persistError) {
    return NextResponse.json({ error: persistError }, { status: 500 });
  }

  return NextResponse.json(responsePayload(result.templates, result.template), { status: 201 });
}

export async function PATCH(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid template update.", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const loaded = await loadUserTemplates(supabase, tenant.activeBusiness.id);
  if (loaded.error) {
    return NextResponse.json({ error: loaded.error }, { status: 500 });
  }

  const nowIso = new Date().toISOString();
  let result: { templates: SavedListingTemplate[]; template: SavedListingTemplate | null; error?: string };

  if (parsed.data.action === "duplicate") {
    result = duplicateTemplateRecord(
      loaded.templates,
      parsed.data.id,
      `tpl_${randomUUID().slice(0, 12)}`,
      nowIso,
      BUILTIN_STUDIO_TEMPLATES
    );
  } else if (parsed.data.action === "set_default") {
    result = setDefaultTemplateRecord(loaded.templates, parsed.data.id, nowIso);
  } else if (parsed.data.action === "restore_version") {
    if (!parsed.data.version) {
      return NextResponse.json({ error: "Version number is required." }, { status: 400 });
    }
    result = restoreTemplateVersionRecord(
      loaded.templates,
      parsed.data.id,
      parsed.data.version,
      nowIso
    );
  } else {
    if (!parsed.data.template) {
      return NextResponse.json({ error: "Template fields are required for update." }, { status: 400 });
    }
    if (isBuiltinTemplate({ id: parsed.data.id, isBuiltin: parsed.data.id.startsWith("builtin_") })) {
      return NextResponse.json(
        { error: "Built-in templates are read-only. Duplicate this template to customize it." },
        { status: 400 }
      );
    }
    result = updateTemplateRecord(
      loaded.templates,
      parsed.data.id,
      parsed.data.template,
      nowIso
    );
  }

  if (result.error || !result.template) {
    return NextResponse.json({ error: result.error || "Template action failed." }, { status: 404 });
  }

  const persistError = await persistUserTemplates(
    supabase,
    loaded.meta,
    tenant.activeBusiness.id,
    result.templates
  );
  if (persistError) {
    return NextResponse.json({ error: persistError }, { status: 500 });
  }

  return NextResponse.json(responsePayload(result.templates, result.template));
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

  const loaded = await loadUserTemplates(supabase, tenant.activeBusiness.id);
  if (loaded.error) {
    return NextResponse.json({ error: loaded.error }, { status: 500 });
  }

  const nextList = loaded.templates.filter((t) => t.id !== templateId);
  const persistError = await persistUserTemplates(
    supabase,
    loaded.meta,
    tenant.activeBusiness.id,
    nextList
  );
  if (persistError) {
    return NextResponse.json({ error: persistError }, { status: 500 });
  }

  return NextResponse.json({
    deletedId: templateId,
    ...responsePayload(nextList),
  });
}
