import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import {
  exportListingsForProvider,
  type ExportListingRow,
} from "@/lib/marketplaces/adapters";
import { generateEbayListingDescription } from "@/lib/marketplaces/ebay";
import type {
  MarketplaceConnectionRecord,
  MarketplaceProvider,
} from "@/lib/marketplaces/types";
import {
  getConnectionListingLimitStatus,
  getListingLimitBlockMessage,
} from "@/lib/marketplaces/listing-limits";
import {
  exportCardmarketCsv,
  parseCardmarketSettings,
  type CardmarketExportRow,
  type CardmarketSettings,
} from "@/lib/marketplaces/cardmarket";

const VALID_PROVIDERS = new Set<MarketplaceProvider>([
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
]);

export async function GET(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const providerRaw = (searchParams.get("provider") || "ebay").trim().toLowerCase();
  if (!VALID_PROVIDERS.has(providerRaw as MarketplaceProvider)) {
    return NextResponse.json(
      { error: `Unsupported marketplace provider: ${providerRaw}` },
      { status: 400 }
    );
  }
  const provider = providerRaw as MarketplaceProvider;

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  if (provider === "cardmarket") {
    return handleCardmarketExport(supabase, tenant.activeBusiness.id, searchParams);
  }

  const { data: listings, error } = await supabase
    .from("marketplace_listings")
    .select(
      `
      *,
      inventory_item:inventory_items(
        card_name,
        game_slug,
        set_name,
        card_number,
        rarity,
        finish,
        condition,
        language,
        estimated_market_value
      )
    `
    )
    .eq("business_id", tenant.activeBusiness.id)
    .order("created_at", { ascending: false })
    .limit(500);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const rows: ExportListingRow[] = (listings ?? []).map((l) => {
    const inv = Array.isArray(l.inventory_item)
      ? l.inventory_item[0]
      : l.inventory_item;
    const cardName = inv?.card_name ?? l.title;
    return {
      sku: l.sku,
      title: l.title,
      card_name: cardName,
      game_slug: inv?.game_slug ?? "pokemon",
      set_name: inv?.set_name ?? null,
      card_number: inv?.card_number ?? null,
      rarity: inv?.rarity ?? null,
      finish: inv?.finish ?? null,
      condition: inv?.condition ?? "near_mint",
      language: inv?.language ?? "en",
      quantity: Number(l.quantity ?? 0),
      listing_price: Number(l.listing_price ?? 0),
      estimated_market_value:
        inv?.estimated_market_value !== null &&
        inv?.estimated_market_value !== undefined
          ? Number(inv.estimated_market_value)
          : null,
      currency: l.currency || "USD",
      description: generateEbayListingDescription({
        sku: l.sku,
        cardName,
        gameSlug: inv?.game_slug ?? "pokemon",
        setName: inv?.set_name ?? null,
        cardNumber: inv?.card_number ?? null,
        rarity: inv?.rarity ?? null,
        finish: inv?.finish ?? null,
        condition: inv?.condition ?? "near_mint",
        language: inv?.language ?? "en",
        quantity: Number(l.quantity ?? 0),
        listingPrice: Number(l.listing_price ?? 0),
        currency: l.currency || "USD",
      }),
    };
  });

  const { data: connection } = await supabase
    .from("marketplace_connections")
    .select("id, provider, region, settings, account_identifier, shop_domain")
    .eq("business_id", tenant.activeBusiness.id)
    .eq("provider", provider)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  let exportRows = rows;
  let limitStatus = null;
  let trimmedFrom: number | null = null;

  if (connection) {
    limitStatus = await getConnectionListingLimitStatus(
      supabase,
      tenant.activeBusiness.id,
      connection as Pick<
        MarketplaceConnectionRecord,
        "id" | "provider" | "region" | "settings" | "account_identifier" | "shop_domain"
      >
    );
    const allowed = limitStatus.effectiveRemaining;
    if (allowed !== null) {
      if (allowed <= 0) {
        return NextResponse.json(
          {
            error: getListingLimitBlockMessage(limitStatus),
            limitStatus,
          },
          { status: 429 }
        );
      }
      if (rows.length > allowed) {
        trimmedFrom = rows.length;
        exportRows = rows.slice(0, allowed);
      }
    }
  }

  const { csv, filename } = exportListingsForProvider(provider, exportRows);

  if (connection && exportRows.length > 0) {
    await supabase.from("marketplace_sync_logs").insert({
      business_id: tenant.activeBusiness.id,
      connection_id: connection.id,
      provider,
      sync_type: "listings",
      status: "completed",
      items_processed: exportRows.length,
      items_failed: 0,
      details: {
        kind: "csv_export",
        provider,
        quantity: exportRows.length,
        requested: rows.length,
      },
      completed_at: new Date().toISOString(),
    });
  }

  const headers: Record<string, string> = {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${filename}"`,
  };
  if (trimmedFrom !== null) {
    headers["X-DeckLedger-Limit-Trimmed"] = "true";
    headers["X-DeckLedger-Limit-Exported"] = String(exportRows.length);
    headers["X-DeckLedger-Limit-Requested"] = String(trimmedFrom);
  }

  return new NextResponse(csv, { status: 200, headers });
}

function firstRelation<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function cleanString(value: unknown): string {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : "";
}

function positiveNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

async function handleCardmarketExport(
  supabase: SupabaseClient,
  businessId: string,
  searchParams: URLSearchParams
) {
  const { data: connection } = await supabase
    .from("marketplace_connections")
    .select("settings")
    .eq("business_id", businessId)
    .eq("provider", "cardmarket")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  // Query controls from the settings panel override saved settings.
  const overrides: Partial<CardmarketSettings> = {};
  const delimiter = searchParams.get("delimiter");
  if (delimiter === ";" || delimiter === ",") overrides.delimiter = delimiter;
  const language = searchParams.get("language");
  if (language) overrides.language = language.trim().toLowerCase();
  const pricingMode = searchParams.get("pricing_mode");
  if (pricingMode === "stored_eur" || pricingMode === "convert_usd") {
    overrides.pricingMode = pricingMode;
  }
  const fx = Number(searchParams.get("fx_rate"));
  if (searchParams.has("fx_rate") && Number.isFinite(fx)) {
    overrides.fxRate = fx;
  }
  const includeLocation = searchParams.get("include_location");
  if (includeLocation === "true" || includeLocation === "false") {
    overrides.includeLocation = includeLocation === "true";
  }
  const hpMapping = searchParams.get("hp_mapping");
  if (hpMapping === "LP" || hpMapping === "PL") overrides.hpMapping = hpMapping;

  const settings = parseCardmarketSettings({
    ...parseCardmarketSettings(connection?.settings ?? {}),
    ...overrides,
  });

  const { data: items, error } = await supabase
    .from("inventory_items")
    .select(
      "id, card_name, game_slug, set_name, card_number, printing, finish, condition, quantity, currency, manual_price, market_price, estimated_market_value, price_status, scryfall_id, location:inventory_locations(path, code), card_catalog(edition, external_provider, external_id, metadata)"
    )
    .eq("business_id", businessId)
    .is("archived_at", null)
    .is("merged_into_item_id", null)
    .gt("quantity", 0)
    .order("card_name", { ascending: true })
    .limit(5000);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const rows: CardmarketExportRow[] = ((items ?? []) as Array<
    Record<string, unknown>
  >).map((item) => {
    const location = firstRelation(
      item.location as { path?: string | null; code?: string | null } | null
    );
    const catalog = firstRelation(
      item.card_catalog as
        | {
            edition?: string | null;
            external_provider?: string | null;
            external_id?: string | null;
            metadata?: Record<string, unknown> | null;
          }
        | null
    );
    const metadata =
      catalog?.metadata && typeof catalog.metadata === "object"
        ? catalog.metadata
        : {};
    const externalProvider = cleanString(catalog?.external_provider).toLowerCase();
    const externalId = cleanString(catalog?.external_id);
    const cardmarketId =
      cleanString(metadata.cardmarket_id) || cleanString(metadata.cardmarketId);
    const scryfallId =
      cleanString(item.scryfall_id) ||
      cleanString(metadata.scryfall_id) ||
      cleanString(metadata.scryfallId) ||
      (externalProvider === "scryfall" ? externalId : "");
    const tcgplayerId =
      cleanString(metadata.tcgplayer_id) ||
      cleanString(metadata.tcgplayerId) ||
      (externalProvider === "tcgplayer" ? externalId : "");

    return {
      card_name: String(item.card_name ?? ""),
      game_slug: (item.game_slug as string | null) ?? null,
      set_name: (item.set_name as string | null) ?? null,
      card_number: (item.card_number as string | null) ?? null,
      finish: (item.finish as string | null) ?? null,
      edition:
        (catalog?.edition as string | null) ??
        (item.printing as string | null) ??
        null,
      condition: (item.condition as string | null) ?? null,
      quantity: Number(item.quantity ?? 0),
      currency: (item.currency as string | null) ?? "USD",
      manual_price: positiveNumber(item.manual_price),
      market_price: positiveNumber(item.market_price),
      estimated_market_value: positiveNumber(item.estimated_market_value),
      price_status: (item.price_status as string | null) ?? null,
      location_path: location?.path ?? null,
      location_code: location?.code ?? null,
      cardmarket_id: cardmarketId || null,
      scryfall_id: scryfallId || null,
      tcgplayer_id: tcgplayerId || null,
    };
  });

  const result = exportCardmarketCsv(rows, settings);

  return new NextResponse(result.csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${result.filename}"`,
      "X-DeckLedger-Export-Summary": result.summary.message,
    },
  });
}
