import type { SupabaseClient } from "@supabase/supabase-js";
import type { CatalogCardResult } from "@/lib/scanning/types";

/** Shared catalog metadata stays fresh for 7 days; prices expire after 24 hours. */
export const CATALOG_METADATA_TTL_HOURS = 7 * 24;
export const CATALOG_PRICING_TTL_HOURS = 24;

interface CatalogRow {
  id: string;
  game_slug: string;
  external_provider: string;
  external_id: string;
  card_name: string;
  set_name: string;
  set_code: string | null;
  set_symbol_url: string | null;
  card_number: string | null;
  rarity: string | null;
  rarity_symbol: string | null;
  language: string;
  printing: string | null;
  finish: string | null;
  edition: string | null;
  image_url: string | null;
  metadata: Record<string, unknown> | null;
  updated_at: string;
}

/**
 * Look up fresh cached catalog entries from the shared Supabase `card_catalog`
 * table before making external API requests. Identifier lookups (set + number)
 * use the indexed set/number path before falling back to a broad name search.
 */
export async function lookupLocalCatalogCache(
  supabase: SupabaseClient,
  params: {
    gameSlug: string;
    cardName?: string | null;
    cardNumber?: string | null;
    setCode?: string | null;
    language?: string | null;
    limit?: number;
  }
): Promise<CatalogCardResult[]> {
  const name = (params.cardName ?? "").trim();
  const rawNumber = (params.cardNumber ?? "").trim();
  const bareNum = rawNumber.split("/")[0].replace(/^0+(?=\d)/, "");
  const setCode = (params.setCode ?? "").trim();
  if (!name && !bareNum) return [];

  const cutoffIso = new Date(
    Date.now() - CATALOG_METADATA_TTL_HOURS * 60 * 60 * 1000
  ).toISOString();
  const priceCutoffIso = new Date(
    Date.now() - CATALOG_PRICING_TTL_HOURS * 60 * 60 * 1000
  ).toISOString();
  const limit = params.limit ?? 10;
  const language = params.language?.trim().toLowerCase();

  let rows: CatalogRow[] = [];

  // 1. Indexed identifier path: game + set code + exact collector number.
  if (setCode && rawNumber) {
    let query = supabase
      .from("card_catalog")
      .select("*")
      .eq("game_slug", params.gameSlug)
      .eq("set_code", setCode)
      .eq("card_number", rawNumber)
      .gte("updated_at", cutoffIso)
      .limit(limit);
    if (language && language !== "all") query = query.eq("language", language);
    const { data, error } = await query;
    if (!error && data) rows = data as CatalogRow[];
  }

  // 2. Set + number prefix (handles cards stored without leading zeros).
  if (rows.length === 0 && setCode && bareNum) {
    let query = supabase
      .from("card_catalog")
      .select("*")
      .eq("game_slug", params.gameSlug)
      .eq("set_code", setCode)
      .ilike("card_number", `${bareNum}%`)
      .gte("updated_at", cutoffIso)
      .limit(limit);
    if (language && language !== "all") query = query.eq("language", language);
    const { data, error } = await query;
    if (!error && data) rows = data as CatalogRow[];
  }

  // 3. Broad name fallback when identifiers are missing or not cached yet.
  if (rows.length === 0 && name) {
    let query = supabase
      .from("card_catalog")
      .select("*")
      .eq("game_slug", params.gameSlug)
      .ilike("card_name", `%${name}%`)
      .gte("updated_at", cutoffIso)
      .limit(limit);
    if (language && language !== "all") query = query.eq("language", language);
    if (setCode) query = query.ilike("set_code", setCode);
    const { data, error } = await query;
    if (!error && data) rows = data as CatalogRow[];
  }

  if (rows.length === 0) return [];

  const normalizedBareNum = bareNum.toLowerCase();
  const filtered = normalizedBareNum
    ? rows.filter((r) => {
        const cn = (r.card_number ?? "")
          .trim()
          .split("/")[0]
          .replace(/^0+(?=\d)/, "")
          .toLowerCase();
        return (
          !cn ||
          cn === normalizedBareNum ||
          (r.card_number ?? "").toLowerCase().includes(normalizedBareNum)
        );
      })
    : rows;

  if (filtered.length === 0) return [];

  // Fetch latest cached market prices for matched catalog IDs in one query.
  const ids = filtered.map((r) => r.id);
  const { data: priceRows } = await supabase
    .from("market_prices")
    .select("card_catalog_id, market_value, currency, price_source, retrieved_at")
    .in("card_catalog_id", ids)
    .gte("retrieved_at", priceCutoffIso)
    .order("retrieved_at", { ascending: false });

  const latestPriceMap = new Map<
    string,
    {
      market_value: number;
      currency: string;
      price_source: string;
      retrieved_at: string;
    }
  >();
  for (const p of priceRows ?? []) {
    if (!latestPriceMap.has(p.card_catalog_id)) {
      latestPriceMap.set(p.card_catalog_id, {
        market_value: Number(p.market_value),
        currency: p.currency,
        price_source: p.price_source,
        retrieved_at: p.retrieved_at,
      });
    }
  }

  return filtered.map((r) => {
    const price = latestPriceMap.get(r.id);
    const meta = r.metadata ?? {};
    const releaseYear =
      typeof meta.releaseYear === "number" ? meta.releaseYear : null;

    return {
      gameSlug: r.game_slug,
      externalProvider: r.external_provider,
      externalId: r.external_id,
      cardName: r.card_name,
      setName: r.set_name,
      setCode: r.set_code,
      setSymbolUrl: r.set_symbol_url,
      cardNumber: r.card_number,
      rarity: r.rarity,
      raritySymbol: r.rarity_symbol,
      language: r.language,
      printing: r.printing,
      finish: r.finish,
      edition: r.edition,
      imageUrl: r.image_url,
      releaseYear,
      marketValue: price ? price.market_value : null,
      currency: price ? price.currency : null,
      priceSource: price ? price.price_source : null,
      priceRetrievedAt: price ? price.retrieved_at : null,
      metadata: meta,
    };
  });
}
