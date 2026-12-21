import { NextResponse } from "next/server";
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

const VALID_PROVIDERS = new Set<MarketplaceProvider>([
  "ebay",
  "tcgplayer",
  "shopify",
  "whatnot",
  "mana_pool",
  "misprint",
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
