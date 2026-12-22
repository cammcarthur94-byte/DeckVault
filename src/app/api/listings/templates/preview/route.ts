import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { templateFieldsSchema } from "@/app/api/listings/templates/route";
import {
  generateListingFromTemplate,
  normalizeSavedTemplate,
  type SavedListingTemplate,
} from "@/lib/listings/templates";

const previewSchema = z.object({
  template: templateFieldsSchema,
  inventoryItemId: z.string().uuid().optional(),
  connectionId: z.string().uuid().optional(),
});

/** Renders an unsaved template against a real inventory record. Never writes data. */
export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = previewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid template preview request.", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const businessId = tenant.activeBusiness.id;
  const input = parsed.data.template;
  const template: SavedListingTemplate = normalizeSavedTemplate({
    ...input,
    id: "preview",
    name: input.name,
    isDefault: false,
    isBuiltin: false,
  });

  const effectiveConnectionId =
    parsed.data.connectionId ||
    (template.connectionId && template.connectionId !== "all"
      ? template.connectionId
      : null);

  let provider =
    template.marketplace !== "all" ? template.marketplace.toLowerCase() : "ebay";
  let connectionLabel: string | null = null;

  if (effectiveConnectionId) {
    const { data: conn } = await supabase
      .from("marketplace_connections")
      .select("id, provider, account_identifier, shop_domain, region, status")
      .eq("id", effectiveConnectionId)
      .eq("business_id", businessId)
      .maybeSingle();
    if (conn) {
      provider = String(conn.provider ?? provider).toLowerCase();
      connectionLabel =
        (conn.account_identifier as string | null) ||
        (conn.shop_domain as string | null) ||
        (conn.region as string | null) ||
        provider;
    }
  }

  let query = supabase
    .from("inventory_items")
    .select(
      "id, sku, card_name, game_slug, set_name, card_number, rarity, finish, printing, edition, language, condition, quantity, estimated_market_value, listing_price, currency, image_url, card_catalog:card_catalog(image_url)",
      { count: "exact" }
    )
    .eq("business_id", businessId)
    .gt("quantity", 0);

  if (parsed.data.inventoryItemId) {
    query = query.eq("id", parsed.data.inventoryItemId);
  } else {
    if (template.gameSlug !== "all") query = query.eq("game_slug", template.gameSlug);
    if (template.setName && template.setName !== "all") {
      query = query.eq("set_name", template.setName);
    }
    if (template.rarity && template.rarity !== "all") {
      query = query.eq("rarity", template.rarity);
    }
    if (template.finish && template.finish !== "all") {
      query = query.eq("finish", template.finish);
    }
    if (template.condition !== "all") query = query.eq("condition", template.condition);
  }

  const { data: rows, count, error } = await query
    .order("updated_at", { ascending: false })
    .limit(1);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const item = rows?.[0];
  if (!item) {
    return NextResponse.json({
      preview: null,
      matchCount: 0,
      message:
        "No in-stock inventory item matches this template's conditions yet. Add inventory or broaden the scope to preview a real card.",
    });
  }

  const cat = Array.isArray(item.card_catalog)
    ? item.card_catalog[0]
    : item.card_catalog;
  const catalogImageUrl =
    cat && typeof cat === "object" && "image_url" in cat
      ? ((cat.image_url as string | null) ?? null)
      : null;

  const generated = generateListingFromTemplate(
    {
      sku: item.sku,
      card_name: item.card_name,
      game_slug: item.game_slug,
      set_name: item.set_name,
      card_number: item.card_number,
      rarity: item.rarity,
      finish: item.finish,
      printing: item.printing,
      edition: item.edition,
      language: item.language,
      condition: item.condition,
      quantity: Number(item.quantity ?? 0),
      listing_price:
        item.listing_price !== null ? Number(item.listing_price) : null,
      estimated_market_value:
        item.estimated_market_value !== null
          ? Number(item.estimated_market_value)
          : null,
      currency: item.currency || tenant.activeBusiness.base_currency || "USD",
      scannedImageUrl: (item.image_url as string | null) ?? null,
      catalogImageUrl,
      imageUrl: (item.image_url as string | null) ?? null,
    },
    provider,
    template
  );

  return NextResponse.json({
    preview: {
      provider,
      connectionLabel,
      templateName: template.name,
      generated,
      item: {
        id: item.id,
        sku: item.sku,
        card_name: item.card_name,
        game_slug: item.game_slug,
        set_name: item.set_name,
        card_number: item.card_number,
        rarity: item.rarity,
        finish: item.finish,
        condition: item.condition,
        language: item.language,
        quantity: Number(item.quantity ?? 0),
        imageUrl:
          generated.imageUrls[0] ??
          (item.image_url as string | null) ??
          catalogImageUrl,
      },
    },
    matchCount: count ?? 1,
    message: null,
  });
}
