import type { CatalogCardResult, CatalogSearchResponse } from "@/lib/scanning/types";
import { normalizeGameRarity, resolveSportsRarity } from "@/lib/scanning/game-rarity";

/**
 * Sports card catalog adapter.
 *
 * Provider order:
 * 1. CardSight AI catalog (`CARDSIGHT_API_KEY`), when configured.
 * 2. SportsCardsPro price guide (`SPORTSCARDSPRO_API_TOKEN`), when configured.
 * 3. eBay Browse API comps using application credentials (`EBAY_CLIENT_ID` +
 *    `EBAY_CLIENT_SECRET`).
 *
 * When no exact catalog record is found, up to 3 candidates are returned and
 * tagged `metadata.exactCatalogId = false` so review is required.
 */

export interface SportsCatalogSearchParams {
  query: string;
  cardNumber?: string | null;
  setName?: string | null;
  releaseYear?: number | null;
  page?: number;
  limit?: number;
  playerName?: string | null;
  brand?: string | null;
  parallelColor?: string | null;
  serialNumber?: string | null;
}

const REQUEST_TIMEOUT_MS = 9000;
const EBAY_TOKEN_SCOPE = "https://api.ebay.com/oauth/api_scope";

let cachedEbayAppToken: { token: string; expiresAt: number } | null = null;

export function clearSportsCatalogCachesForTests(): void {
  cachedEbayAppToken = null;
}

function getCardsightKey(): string | null {
  return (
    process.env.CARDSIGHT_API_KEY?.trim() ||
    process.env.CARD_SIGHT_API_KEY?.trim() ||
    null
  );
}

function getSportsCardsProToken(): string | null {
  return (
    process.env.SPORTSCARDSPRO_API_TOKEN?.trim() ||
    process.env.SPORTS_CARDS_PRO_API_TOKEN?.trim() ||
    process.env.SPORTSCARDSPRO_TOKEN?.trim() ||
    null
  );
}

function getEbayAppCredentials(): {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
} | null {
  const clientId = process.env.EBAY_CLIENT_ID?.trim();
  const clientSecret = process.env.EBAY_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  const production = (process.env.EBAY_ENV || "sandbox").trim().toLowerCase() === "production";
  return {
    clientId,
    clientSecret,
    baseUrl: production
      ? "https://api.ebay.com"
      : "https://api.sandbox.ebay.com",
  };
}

async function fetchJson(
  url: string,
  init: RequestInit = {}
): Promise<{ ok: boolean; status: number; data?: unknown; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init.headers ?? {}),
      },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as unknown;
    return { ok: true, status: res.status, data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : "Network error",
    };
  } finally {
    clearTimeout(timer);
  }
}

function normalizeNumber(value: string | null | undefined): string {
  return (value ?? "").trim().toUpperCase().replace(/^#/, "").replace(/[^A-Z0-9-]/g, "");
}

function norm(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokenOverlap(a: string, b: string): number {
  const ta = new Set(norm(a).split(" ").filter(Boolean));
  const tb = new Set(norm(b).split(" ").filter(Boolean));
  if (ta.size === 0 || tb.size === 0) return 0;
  let hits = 0;
  for (const t of ta) if (tb.has(t)) hits += 1;
  return hits / Math.max(ta.size, tb.size);
}

function parseYear(...values: Array<string | null | undefined>): number | null {
  for (const value of values) {
    const match = (value ?? "").match(/\b(19\d{2}|20[0-3]\d)\b/);
    if (match) return Number.parseInt(match[1], 10);
  }
  return null;
}

const SPORTS_BRANDS =
  /\b(Topps(?:\s+Chrome|\s+Finest|\s+Heritage|\s+Series\s*[12])?|Bowman|Panini(?:\s+Prizm|\s+Optic|\s+Select|\s+Mosaic|\s+Donruss|\s+Chronicles)?|Upper\s+Deck(?:\s+Young\s+Guns)?|Donruss|Fleer|Score|Select|Prizm|Optic|Mosaic|Leaf)\b/i;

function parseBrand(...values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    const match = (value ?? "").match(SPORTS_BRANDS);
    if (match) return match[1].trim();
  }
  return null;
}

function parseParallelColor(
  text: string | null | undefined,
  explicit: string | null | undefined
): string | null {
  if (explicit?.trim()) return explicit.trim();
  const match = (text ?? "").match(
    /\b(Red|Blue|Green|Gold|Orange|Purple|Pink|Silver|Black|White|Yellow|Teal|Bronze|Copper|Camo|Wave|Sparkle|Shimmer|Holo|Foil|Refractor|Prizm)\b/i
  );
  return match ? match[1] : null;
}

function buildSportsQuery(params: SportsCatalogSearchParams): string {
  return [
    params.playerName?.trim() || params.query.trim(),
    params.releaseYear ? String(params.releaseYear) : null,
    params.brand?.trim() || null,
    params.setName?.trim() || null,
    params.cardNumber?.trim() ? `#${params.cardNumber.trim().replace(/^#/, "")}` : null,
    params.parallelColor?.trim() || null,
  ]
    .filter((v): v is string => Boolean(v && v.trim()))
    .join(" ");
}

function isExactSportsMatch(
  search: SportsCatalogSearchParams,
  found: {
    playerName: string | null;
    cardNumber: string | null;
    year: number | null;
    brand: string | null;
  }
): boolean {
  const wantedNumber = normalizeNumber(search.cardNumber);
  const gotNumber = normalizeNumber(found.cardNumber);
  if (!wantedNumber || !gotNumber || wantedNumber !== gotNumber) return false;
  if (
    search.releaseYear &&
    found.year &&
    Math.abs(search.releaseYear - found.year) > 1
  ) {
    return false;
  }
  const wantedPlayer = search.playerName?.trim() || search.query.trim();
  if (wantedPlayer && found.playerName) {
    if (tokenOverlap(wantedPlayer, found.playerName) < 0.5) return false;
  }
  const wantedBrand = search.brand?.trim();
  if (wantedBrand && found.brand) {
    if (tokenOverlap(wantedBrand, found.brand) < 0.34) return false;
  }
  return true;
}

function fieldMap(
  fields: unknown
): Record<string, string> {
  const result: Record<string, string> = {};
  if (Array.isArray(fields)) {
    for (const f of fields) {
      if (f && typeof f === "object") {
        const rec = f as { key?: unknown; value?: unknown };
        if (typeof rec.key === "string" && rec.value !== undefined && rec.value !== null) {
          result[rec.key] = String(rec.value);
        }
      }
    }
  } else if (fields && typeof fields === "object") {
    for (const [k, v] of Object.entries(fields as Record<string, unknown>)) {
      if (v !== null && v !== undefined) result[k] = String(v);
    }
  }
  return result;
}

interface CardSightCard {
  id: string;
  number?: string | null;
  name?: string | null;
  setName?: string | null;
  releaseName?: string | null;
  releaseYear?: string | number | null;
  attributes?: string[] | null;
  parallels?: Array<{ name?: string; numberedTo?: number }> | null;
  fields?: unknown;
  imageUrl?: string | null;
  image_url?: string | null;
  marketPrice?: number | null;
  market_price?: number | null;
}

async function searchCardsight(
  params: SportsCatalogSearchParams
): Promise<CatalogCardResult[]> {
  const apiKey = getCardsightKey();
  if (!apiKey) return [];
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(50, Math.max(1, params.limit ?? 12));
  const qs = new URLSearchParams();
  const name = params.playerName?.trim() || params.query.trim();
  if (name) qs.set("name", name);
  if (params.cardNumber?.trim()) {
    qs.set("number", params.cardNumber.trim().replace(/^#/, ""));
  }
  if (params.releaseYear) qs.set("year", String(params.releaseYear));
  if (params.brand?.trim()) qs.set("manufacturer", params.brand.trim());
  if (params.setName?.trim()) qs.set("setName", params.setName.trim());
  qs.set("take", String(Math.min(100, Math.max(limit * 2, 6))));
  qs.set("skip", String((page - 1) * limit));
  qs.set("sort", "relevance");

  const res = await fetchJson(
    `https://api.cardsight.ai/v1/catalog/cards?${qs.toString()}`,
    { headers: { "X-API-Key": apiKey } }
  );
  if (!res.ok || !res.data || typeof res.data !== "object") return [];
  const data = res.data as { cards?: CardSightCard[] };
  if (!Array.isArray(data.cards)) return [];
  const now = new Date().toISOString();

  return data.cards.map((c) => {
    const fields = fieldMap(c.fields);
    const attributes = (c.attributes ?? []).map((a) => String(a).toUpperCase());
    const rawRarity =
      fields.Rarity ?? fields.rarity ?? fields.Parallel ?? fields.Variant ?? null;
    const isRookie = attributes.includes("RC") || /\brookie\b/i.test(rawRarity ?? "");
    const isAutograph =
      attributes.includes("AU") ||
      attributes.includes("AUTO") ||
      /\b(auto|autograph)\b/i.test(rawRarity ?? "");
    const parallelName =
      c.parallels?.[0]?.name ??
      (typeof fields.Parallel === "string" ? fields.Parallel : null);
    const parallelColor = parseParallelColor(
      [parallelName, rawRarity].filter(Boolean).join(" "),
      params.parallelColor
    );
    const rarity =
      resolveSportsRarity(
        rawRarity,
        { is_rookie: isRookie, is_autograph: isAutograph, serial_number: null },
        [parallelName, ...attributes].filter((v): v is string => Boolean(v))
      ) ??
      normalizeGameRarity("sports", rawRarity) ??
      rawRarity;
    const playerName = c.name?.trim() || params.playerName || params.query.trim() || null;
    const year = parseYear(
      c.releaseYear !== null && c.releaseYear !== undefined
        ? String(c.releaseYear)
        : null,
      c.releaseName,
      params.releaseYear ? String(params.releaseYear) : null
    );
    const brand = parseBrand(c.releaseName, c.setName, params.brand);
    const exact = isExactSportsMatch(params, {
      playerName,
      cardNumber: c.number ?? null,
      year,
      brand,
    });
    const rawPrice = c.marketPrice ?? c.market_price ?? null;
    const marketValue =
      typeof rawPrice === "number" && Number.isFinite(rawPrice) && rawPrice > 0
        ? Number(rawPrice.toFixed(2))
        : null;
    const finish = parallelName
      ? `Parallel (${parallelColor ?? parallelName})`
      : parallelColor
        ? `Parallel (${parallelColor})`
        : "Base";

    return {
      gameSlug: "sports",
      externalProvider: "cardsight",
      externalId: c.id,
      cardName: playerName ?? "Sports Card",
      setName: c.setName || c.releaseName || params.setName || "Sports Card",
      setCode: null,
      setSymbolUrl: null,
      cardNumber: c.number ?? null,
      rarity,
      raritySymbol: rawRarity,
      language: "en",
      language_source: "provider_default",
      printing: parallelName ? "parallel" : "standard",
      finish,
      edition: null,
      imageUrl: c.imageUrl ?? c.image_url ?? null,
      releaseYear: year,
      marketValue,
      currency: marketValue !== null ? "USD" : null,
      priceSource: marketValue !== null ? "CardSight AI" : null,
      priceRetrievedAt: marketValue !== null ? now : null,
      metadata: {
        playerName,
        brand,
        year,
        releaseName: c.releaseName ?? null,
        parallelColor,
        parallelName: parallelName ?? null,
        parallels: c.parallels ?? [],
        isRookie,
        isAutograph,
        exactCatalogId: exact,
        availableFinishes: [finish],
        finishPrices: { [finish]: marketValue },
      },
    } satisfies CatalogCardResult;
  });
}

interface SportsCardsProProduct {
  id?: string | number;
  "product-name"?: string;
  "console-name"?: string;
  "loose-price"?: number;
  "graded-price"?: number;
  "new-price"?: number;
  "cib-price"?: number;
  "manual-only-price"?: number;
  "image-url"?: string;
  imageUrl?: string;
}

async function searchSportsCardsPro(
  params: SportsCatalogSearchParams
): Promise<CatalogCardResult[]> {
  const token = getSportsCardsProToken();
  if (!token) return [];
  const query = buildSportsQuery(params);
  if (!query) return [];
  const qs = new URLSearchParams({ t: token, q: query });
  const res = await fetchJson(
    `https://www.sportscardspro.com/api/products?${qs.toString()}`
  );
  if (!res.ok || !res.data || typeof res.data !== "object") return [];
  const data = res.data as { status?: string; products?: SportsCardsProProduct[] };
  if (data.status && data.status !== "success") return [];
  if (!Array.isArray(data.products)) return [];
  const now = new Date().toISOString();

  return data.products.map((p) => {
    const productName = String(p["product-name"] ?? p.id ?? "Sports Card").trim();
    const consoleName = String(p["console-name"] ?? "").trim();
    const parsedNumber =
      productName.match(/#\s*([A-Za-z0-9-]+)/)?.[1] ?? params.cardNumber ?? null;
    const playerName =
      params.playerName?.trim() ||
      productName
        .replace(/\s*#.*$/, "")
        .replace(/\b(19|20)\d{2}\b.*$/, "")
        .trim() ||
      params.query.trim() ||
      null;
    const year = parseYear(
      consoleName,
      productName,
      params.releaseYear ? String(params.releaseYear) : null
    );
    const brand = parseBrand(consoleName, productName, params.brand);
    const serialMatch = productName.match(/\b\d{1,4}\s*\/\s*\d{1,4}\b/)?.[0] ?? null;
    const parallelColor = parseParallelColor(productName, params.parallelColor);
    const isRookie = /\brookie\b|\brc\b/i.test(productName);
    const isAutograph = /\bauto\b|\bautograph\b/i.test(productName);
    const rarity =
      resolveSportsRarity(
        productName,
        { is_rookie: isRookie, is_autograph: isAutograph, serial_number: serialMatch },
        []
      ) ??
      normalizeGameRarity("sports", productName) ??
      null;
    const exact = isExactSportsMatch(params, {
      playerName,
      cardNumber: parsedNumber,
      year,
      brand,
    });

    // SportsCardsPro returns integer pennies. Prefer the ungraded/loose value.
    const rawCents =
      p["loose-price"] ??
      p["graded-price"] ??
      p["new-price"] ??
      p["cib-price"] ??
      p["manual-only-price"] ??
      null;
    const marketValue =
      typeof rawCents === "number" && Number.isFinite(rawCents) && rawCents > 0
        ? Number((rawCents / 100).toFixed(2))
        : null;
    const finish = parallelColor
      ? `Parallel (${parallelColor})`
      : /\b(parallel|refractor|prizm|holo|foil)\b/i.test(productName)
        ? "Parallel"
        : "Base";

    return {
      gameSlug: "sports",
      externalProvider: "sportscardspro",
      externalId: String(p.id ?? productName),
      cardName: playerName ?? productName,
      setName: consoleName || params.setName || "Sports Card",
      setCode: null,
      setSymbolUrl: null,
      cardNumber: parsedNumber,
      rarity,
      raritySymbol: productName,
      language: "en",
      language_source: "provider_default",
      printing: parallelColor ? "parallel" : "standard",
      finish,
      edition: null,
      imageUrl: p["image-url"] ?? p.imageUrl ?? null,
      releaseYear: year,
      marketValue,
      currency: marketValue !== null ? "USD" : null,
      priceSource: marketValue !== null ? "SportsCardsPro" : null,
      priceRetrievedAt: marketValue !== null ? now : null,
      metadata: {
        playerName,
        brand,
        year,
        releaseName: consoleName || null,
        parallelColor,
        serialNumber: serialMatch ?? params.serialNumber ?? null,
        isRookie,
        isAutograph,
        productName,
        exactCatalogId: exact,
        availableFinishes: [finish],
        finishPrices: { [finish]: marketValue },
      },
    } satisfies CatalogCardResult;
  });
}

async function getEbayAppToken(): Promise<string | null> {
  const creds = getEbayAppCredentials();
  if (!creds) return null;
  if (cachedEbayAppToken && cachedEbayAppToken.expiresAt > Date.now() + 30_000) {
    return cachedEbayAppToken.token;
  }
  const basic = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString(
    "base64"
  );
  const res = await fetchJson(`${creds.baseUrl}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      scope: EBAY_TOKEN_SCOPE,
    }).toString(),
  });
  if (!res.ok || !res.data || typeof res.data !== "object") return null;
  const data = res.data as { access_token?: string; expires_in?: number };
  if (!data.access_token) return null;
  cachedEbayAppToken = {
    token: data.access_token,
    expiresAt: Date.now() + Math.max(60, data.expires_in ?? 7200) * 1000,
  };
  return data.access_token;
}

interface EbayItemSummary {
  itemId?: string;
  title?: string;
  price?: { value?: string | number; currency?: string };
  image?: { imageUrl?: string };
  itemWebUrl?: string;
  condition?: string;
}

async function fetchEbayBrowseItems(
  params: SportsCatalogSearchParams
): Promise<CatalogCardResult[]> {
  const creds = getEbayAppCredentials();
  if (!creds) return [];
  const token = await getEbayAppToken();
  if (!token) return [];
  const q = buildSportsQuery(params);
  if (!q) return [];
  const qs = new URLSearchParams({ q, limit: "10" });
  const res = await fetchJson(
    `${creds.baseUrl}/buy/browse/v1/item_summary/search?${qs.toString()}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        "X-EBAY-C-MARKETPLACE-ID": "EBAY_US",
      },
    }
  );
  if (!res.ok || !res.data || typeof res.data !== "object") return [];
  const data = res.data as { itemSummaries?: EbayItemSummary[] };
  if (!Array.isArray(data.itemSummaries)) return [];
  const now = new Date().toISOString();
  const playerName = params.playerName?.trim() || params.query.trim() || "Sports Card";
  const finish = params.parallelColor
    ? `Parallel (${params.parallelColor})`
    : "Base";

  const mapped: Array<CatalogCardResult | null> = data.itemSummaries.map(
    (item, index) => {
      const value = Number(item.price?.value);
      const marketValue =
        Number.isFinite(value) && value > 0 ? Number(value.toFixed(2)) : null;
      const title = (item.title ?? "").trim();
      if (!title && !item.itemId) return null;
      const card: CatalogCardResult = {
        gameSlug: "sports",
        externalProvider: "ebay_browse",
        externalId: item.itemId ?? `comp-${index + 1}`,
        cardName: playerName,
        setName: params.setName?.trim() || "Sports Card",
        setCode: null,
        setSymbolUrl: null,
        cardNumber: params.cardNumber?.trim() || null,
        rarity: params.parallelColor
          ? normalizeGameRarity("sports", params.parallelColor) ?? "Parallel"
          : "Base",
        raritySymbol: null,
        language: "en",
        language_source: "provider_default",
        printing: params.parallelColor ? "parallel" : "standard",
        finish,
        edition: null,
        imageUrl: item.image?.imageUrl ?? null,
        releaseYear: params.releaseYear ?? null,
        marketValue,
        currency: marketValue !== null ? (item.price?.currency ?? "USD") : null,
        priceSource: marketValue !== null ? "eBay Browse (comps)" : null,
        priceRetrievedAt: marketValue !== null ? now : null,
        metadata: {
          playerName,
          brand: params.brand ?? null,
          year: params.releaseYear ?? null,
          parallelColor: params.parallelColor ?? null,
          ebayTitle: title,
          itemWebUrl: item.itemWebUrl ?? null,
          condition: item.condition ?? null,
          exactCatalogId: false,
          availableFinishes: [finish],
          finishPrices: { [finish]: marketValue },
        },
      };
      return card;
    }
  );
  return mapped.filter((c): c is CatalogCardResult => c !== null).slice(0, 3);
}

function dedupeCards(cards: CatalogCardResult[]): CatalogCardResult[] {
  const seen = new Set<string>();
  const result: CatalogCardResult[] = [];
  for (const card of cards) {
    const key = `${card.externalProvider}:${card.externalId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(card);
  }
  return result;
}

export async function searchSportsCatalog(
  params: SportsCatalogSearchParams
): Promise<CatalogSearchResponse> {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(50, Math.max(1, params.limit ?? 12));
  const providerConfigured = Boolean(
    getCardsightKey() || getSportsCardsProToken() || getEbayAppCredentials()
  );
  if (!providerConfigured) {
    return {
      gameSlug: "sports",
      provider: "sports_catalog_adapter",
      providerStatus: "not_connected",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
      message:
        "Sports catalog provider is not configured. Set CARDSIGHT_API_KEY or SPORTSCARDSPRO_API_TOKEN. eBay Browse comps use EBAY_CLIENT_ID and EBAY_CLIENT_SECRET.",
    };
  }

  let provider = "sports_catalog_adapter";
  let cards: CatalogCardResult[] = [];
  const errors: string[] = [];

  if (getCardsightKey()) {
    try {
      cards = await searchCardsight(params);
      if (cards.length > 0) provider = "cardsight";
    } catch {
      errors.push("CardSight AI request failed.");
    }
  }

  if (cards.length === 0 && getSportsCardsProToken()) {
    try {
      cards = await searchSportsCardsPro(params);
      if (cards.length > 0) provider = "sportscardspro";
    } catch {
      errors.push("SportsCardsPro request failed.");
    }
  }

  if (cards.length === 0) {
    try {
      cards = await fetchEbayBrowseItems(params);
      if (cards.length > 0) provider = "ebay_browse";
    } catch {
      errors.push("eBay Browse comp request failed.");
    }
  }

  if (cards.length === 0) {
    return {
      gameSlug: "sports",
      provider,
      providerStatus: errors.length > 0 ? "error" : "not_connected",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
      message:
        errors.join(" ") ||
        "No sports catalog card matched the extracted player, year, brand, set, and card number.",
    };
  }

  cards = dedupeCards(cards);
  const hasExact = cards.some((c) => c.metadata?.exactCatalogId === true);
  cards.sort((a, b) => {
    const aExact = a.metadata?.exactCatalogId === true ? 0 : 1;
    const bExact = b.metadata?.exactCatalogId === true ? 0 : 1;
    return aExact - bExact;
  });

  // Fill missing prices from eBay Browse comps when catalog data has no price.
  if (
    cards.some((c) => c.marketValue === null) &&
    provider !== "ebay_browse" &&
    getEbayAppCredentials()
  ) {
    try {
      const comps = await fetchEbayBrowseItems(params);
      const compPrices = comps
        .map((c) => c.marketValue)
        .filter((v): v is number => typeof v === "number" && v > 0);
      if (compPrices.length > 0) {
        const average = Number(
          (compPrices.reduce((sum, v) => sum + v, 0) / compPrices.length).toFixed(2)
        );
        const now = new Date().toISOString();
        cards = cards.map((card) =>
          card.marketValue === null
            ? {
                ...card,
                marketValue: average,
                currency: "USD",
                priceSource: "eBay Browse (comps)",
                priceRetrievedAt: now,
              }
            : card
        );
      }
    } catch {
      // Catalog results stay valid even when the price comp lookup fails.
    }
  }

  // No exact catalog ID: return top 3 candidates for one-click selection.
  if (!hasExact) cards = cards.slice(0, 3);

  const totalCount = cards.length;
  const start = (page - 1) * limit;
  const paged = cards.slice(start, start + limit);
  return {
    gameSlug: "sports",
    provider,
    providerStatus: "ok",
    cards: paged,
    totalCount,
    page,
    pageSize: limit,
    hasMore: start + paged.length < totalCount,
    message: hasExact
      ? undefined
      : "No exact sports catalog ID found. Pick the correct card from the candidates.",
  };
}
