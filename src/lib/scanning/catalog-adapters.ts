import type {
  CatalogCardResult,
  CatalogSearchResponse,
} from "@/lib/scanning/types";
import {
  areSetCodesEquivalent,
  resolveSetFromSymbols,
} from "@/lib/scanning/symbol-catalog";
import { extractYugiohLanguageFromSetCode } from "@/lib/scanning/game-rules";
import {
  extractTcgcsvSetPrefix,
  normalizeTcgcsvNumber,
  searchTcgcsv,
} from "@/lib/scanning/tcgcsv";
import { searchSportsCatalog } from "@/lib/scanning/sports-catalog";
import { getGameDefinition } from "@/lib/scanning/game-registry";
import type { SupportedGameSlug } from "@/lib/config/games";

export interface CatalogSearchParams {
  gameSlug: string;
  query: string;
  cardNumber?: string | null;
  setCode?: string | null;
  setName?: string | null;
  rarity?: string | null;
  finish?: string | null;
  printing?: string | null;
  language?: string | null;
  releaseYear?: number | null;
  page?: number;
  limit?: number;
  fuzzy?: boolean;
  externalId?: string | null;
  /** Sports metadata forwarded to the sports catalog adapter. */
  playerName?: string | null;
  brand?: string | null;
  parallelColor?: string | null;
  serialNumber?: string | null;
}

const REQUEST_TIMEOUT_MS = 8500;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 250;

const searchCache = new Map<
  string,
  { response: CatalogSearchResponse; expiresAt: number }
>();

// Coalesce concurrent identical catalog requests across parallel scan workers
const inFlightSearches = new Map<string, Promise<CatalogSearchResponse>>();

// Polite per-provider request throttler to respect free-tier rate limits
const PROVIDER_MIN_GAP_MS: Record<string, number> = {
  // Scryfall's current documented search limit is 2 requests/second.
  scryfall: 500,
  lorcast: 80,
  tcgdex: 100,
  pokemontcg: 100,
  ygoprodeck: 55,
  optcg: 120,
  openrift: 100,
  goagain: 100,
  digimoncard: 80,
  swudb: 80,
  tcgcsv: 150,
  cardsight: 100,
  sportscardspro: 1000,
  ebay_browse: 100,
};

const providerNextSlot = new Map<string, number>();
const providerErrorStats = new Map<
  string,
  { count: number; lastStatus: number; lastError: string; lastAt: string }
>();

function recordProviderError(provider: string, status: number, error: string) {
  const prev = providerErrorStats.get(provider);
  providerErrorStats.set(provider, {
    count: (prev?.count ?? 0) + 1,
    lastStatus: status,
    lastError: error,
    lastAt: new Date().toISOString(),
  });
}

export function getProviderErrorStats(): Record<
  string,
  { count: number; lastStatus: number; lastError: string; lastAt: string }
> {
  return Object.fromEntries(providerErrorStats.entries());
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const dateMs = Date.parse(value);
  if (!Number.isNaN(dateMs)) return Math.max(0, dateMs - Date.now());
  return null;
}

function catalogUserAgent(): string {
  const contact =
    process.env.CATALOG_CONTACT_EMAIL?.trim() || "support@deckledger.app";
  return `DeckLedger/1.0 (TCG inventory catalog client; contact: ${contact})`;
}

async function throttleProvider(provider: string): Promise<void> {
  const gap = PROVIDER_MIN_GAP_MS[provider] ?? 60;
  const now = Date.now();
  const scheduled = Math.max(now, providerNextSlot.get(provider) ?? now);
  providerNextSlot.set(provider, scheduled + gap);
  const waitMs = scheduled - now;
  if (waitMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
}

export interface FreeProviderInfo {
  gameSlug: string;
  provider: string;
  displayName: string;
  docsUrl: string;
  freeAccess: boolean;
  commercialNote: string;
  cacheTtlHours: number;
  active: boolean;
  commercialCompatible: boolean;
}

export const FREE_CATALOG_PROVIDERS: FreeProviderInfo[] = [
  {
    gameSlug: "pokemon",
    provider: "tcgdex",
    displayName: "TCGdex",
    docsUrl: "https://tcgdex.dev/",
    freeAccess: true,
    commercialNote:
      "Open-source multilingual Pokémon catalog (no API key; cache locally).",
    cacheTtlHours: 24,
    active: true,
    commercialCompatible: true,
  },
  {
    gameSlug: "mtg",
    provider: "scryfall",
    displayName: "Scryfall",
    docsUrl: "https://scryfall.com/docs/api",
    freeAccess: true,
    commercialNote:
      "Free public API; do not paywall Scryfall data or imply endorsement. Follow Wizards Fan Content Policy and cache >=24h.",
    cacheTtlHours: 24,
    active: true,
    commercialCompatible: false,
  },
  {
    gameSlug: "yugioh",
    provider: "ygoprodeck",
    displayName: "YGOPRODeck",
    docsUrl: "https://api.ygoprodeck.com/api-guide/",
    freeAccess: true,
    commercialNote:
      "Free public API (20 req/s); requires local caching rather than repeated lookups and no image hotlinking.",
    cacheTtlHours: 24,
    active: true,
    commercialCompatible: true,
  },
  {
    gameSlug: "lorcana",
    provider: "lorcast",
    displayName: "Lorcast",
    docsUrl: "https://lorcast.com/docs/api",
    freeAccess: true,
    commercialNote:
      "Enabled: Lorcast primary provider, with TCGCSV Disney Lorcana (category 71) as fallback. Cache results in Supabase.",
    cacheTtlHours: 168,
    active: true,
    commercialCompatible: true,
  },
  {
    gameSlug: "one-piece",
    provider: "optcg",
    displayName: "OPTCG API",
    docsUrl: "https://optcgapi.com/documentation",
    freeAccess: true,
    commercialNote:
      "Free community API (no API key); polite throttling and local caching applied. Upstream IP belongs to Bandai.",
    cacheTtlHours: 24,
    active: true,
    commercialCompatible: true,
  },
  {
    gameSlug: "riftbound",
    provider: "openrift",
    displayName: "OpenRift",
    docsUrl: "https://openrift.app/developers",
    freeAccess: true,
    commercialNote:
      "Enabled: OpenRift primary provider, with TCGCSV Riftbound (category 89) fallback for collector suffixes and overnumbered variants. Cache results in Supabase.",
    cacheTtlHours: 168,
    active: true,
    commercialCompatible: true,
  },
  {
    gameSlug: "flesh-and-blood",
    provider: "goagain",
    displayName: "GoAgain API",
    docsUrl: "https://api.goagain.dev/docs",
    freeAccess: true,
    commercialNote:
      "Free MIT-licensed open-source Flesh and Blood REST API (no API key; polite throttling & local caching).",
    cacheTtlHours: 24,
    active: true,
    commercialCompatible: true,
  },
  {
    gameSlug: "digimon",
    provider: "digimoncard",
    displayName: "DigimonCard.io",
    docsUrl: "https://digimoncard.io/",
    freeAccess: true,
    commercialNote: "Free public search API (no API key; cache locally).",
    cacheTtlHours: 24,
    active: true,
    commercialCompatible: true,
  },
  {
    gameSlug: "star-wars-unlimited",
    provider: "swudb",
    displayName: "SWU-DB",
    docsUrl: "https://api.swu-db.com/",
    freeAccess: true,
    commercialNote: "Free community REST API (no API key; cache locally).",
    cacheTtlHours: 24,
    active: true,
    commercialCompatible: true,
  },
  {
    gameSlug: "dragon-ball-super",
    provider: "tcgcsv",
    displayName: "TCGCSV (Dragon Ball Super Masters + Fusion World)",
    docsUrl: "https://tcgcsv.com/docs",
    freeAccess: true,
    commercialNote:
      "TCGCSV mirrors TCGplayer categories 27 (Masters) and 80 (Fusion World). Cache groups/products/prices for 24 hours.",
    cacheTtlHours: 168,
    active: true,
    commercialCompatible: true,
  },
  {
    gameSlug: "sports",
    provider: "sports_catalog_adapter",
    displayName: "CardSight AI / SportsCardsPro + eBay Browse comps",
    docsUrl: "https://cardsight.ai/documentation",
    freeAccess: false,
    commercialNote:
      "Uses configured CardSight AI or SportsCardsPro credentials. Falls back to eBay Browse API application-token comps. Cache results in Supabase.",
    cacheTtlHours: 168,
    active: true,
    commercialCompatible: false,
  },
];

// Cached Scryfall sets list for set-name -> set-code lookup
let scryfallSetsCache: {
  sets: Array<{ code: string; name: string }>;
  expiresAt: number;
} | null = null;

function makeCacheKey(p: CatalogSearchParams): string {
  return [
    p.gameSlug,
    p.query.trim().toLowerCase(),
    (p.cardNumber ?? "").trim().toLowerCase(),
    (p.setCode ?? "").trim().toLowerCase(),
    (p.setName ?? "").trim().toLowerCase(),
    (p.rarity ?? "").trim().toLowerCase(),
    (p.finish ?? "").trim().toLowerCase(),
    (p.printing ?? "").trim().toLowerCase(),
    (p.language ?? "").trim().toLowerCase(),
    p.releaseYear ?? "",
    (p.playerName ?? "").trim().toLowerCase(),
    (p.brand ?? "").trim().toLowerCase(),
    (p.parallelColor ?? "").trim().toLowerCase(),
    (p.serialNumber ?? "").trim().toLowerCase(),
    p.page ?? 1,
    p.limit ?? 12,
    p.fuzzy ? "1" : "0",
  ].join("|");
}

function normalizeToken(val: string | null | undefined): string {
  return (val ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function matchesFinishFilter(
  availableFinishes: string[],
  activeFinish: string | null,
  filter: string | null | undefined
): string | null {
  if (!filter || filter === "all") return activeFinish;
  const target = normalizeToken(filter);
  const candidates =
    availableFinishes.length > 0
      ? availableFinishes
      : activeFinish
        ? [activeFinish]
        : [];

  for (const fin of candidates) {
    const norm = normalizeToken(fin);
    if (norm === target) return fin;
    if (
      (target === "nonfoil" || target === "normal") &&
      (norm === "nonfoil" || norm === "normal" || norm === "unlimited")
    ) {
      return fin;
    }
    if (
      (target === "foil" || target === "holo" || target === "holofoil") &&
      (norm === "foil" ||
        norm === "holofoil" ||
        norm === "holo" ||
        norm === "unlimitedholofoil" ||
        norm === "1steditionholofoil")
    ) {
      return fin;
    }
    if (
      (target === "reverseholo" || target === "reverseholofoil") &&
      (norm.includes("reverse") || norm === "reverseholofoil")
    ) {
      return fin;
    }
    if (
      target === "1stedition" &&
      norm.includes("1stedition")
    ) {
      return fin;
    }
    if (target === "etched" && norm.includes("etched")) {
      return fin;
    }
    if (norm.includes(target) || target.includes(norm)) {
      return fin;
    }
  }
  return null;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  headers: Record<string, string> = {},
  providerKey?: string
): Promise<{
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  retryAfterMs?: number;
}> {
  const maxAttempts = 2;
  let lastError = "Network error";
  let lastStatus = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (providerKey) await throttleProvider(providerKey);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        headers: {
          Accept: "application/json",
          "User-Agent": catalogUserAgent(),
          ...headers,
        },
        signal: controller.signal,
        cache: "no-store",
      });

      if (res.status === 429) {
        const retryAfterMs = parseRetryAfterMs(res.headers.get("retry-after"));
        lastStatus = 429;
        lastError = "HTTP 429";
        if (providerKey) {
          const cooldown =
            retryAfterMs ?? (PROVIDER_MIN_GAP_MS[providerKey] ?? 500) * 4;
          providerNextSlot.set(
            providerKey,
            Math.max(providerNextSlot.get(providerKey) ?? 0, Date.now() + cooldown)
          );
          recordProviderError(providerKey, 429, "Rate limited (HTTP 429)");
        }
        // Only wait in-request for short Retry-After values. Longer blocks are
        // honored through the provider cooldown slot and surfaced immediately.
        if (attempt < maxAttempts && (!retryAfterMs || retryAfterMs <= 4000)) {
          await sleep(retryAfterMs ?? 1500);
          continue;
        }
        return {
          ok: false,
          status: 429,
          error: "HTTP 429",
          retryAfterMs: retryAfterMs ?? undefined,
        };
      }

      if (res.status >= 500) {
        lastStatus = res.status;
        lastError = `HTTP ${res.status}`;
        if (providerKey) {
          recordProviderError(providerKey, res.status, lastError);
        }
        if (attempt < maxAttempts) {
          await sleep(250 * attempt);
          continue;
        }
        return { ok: false, status: res.status, error: lastError };
      }

      if (!res.ok) {
        const err = `HTTP ${res.status}`;
        // 400/404 usually mean "no results" (for example an exact-name miss), not an outage.
        if (providerKey && res.status !== 400 && res.status !== 404) {
          recordProviderError(providerKey, res.status, err);
        }
        return { ok: false, status: res.status, error: err };
      }

      const data = (await res.json()) as T;
      return { ok: true, status: res.status, data };
    } catch (err) {
      lastStatus = 0;
      lastError = err instanceof Error ? err.message : "Network error";
      if (attempt < maxAttempts) {
        await sleep(250 * attempt);
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  if (providerKey) recordProviderError(providerKey, lastStatus, lastError);
  return { ok: false, status: lastStatus, error: lastError };
}

async function resolveScryfallSetCode(
  setInput: string
): Promise<string | null> {
  const trimmed = setInput.trim();
  if (!trimmed) return null;
  // Standard Scryfall set codes are 3-5 alphanumeric chars with no spaces
  if (/^[a-z0-9]{2,6}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  const now = Date.now();
  if (!scryfallSetsCache || scryfallSetsCache.expiresAt <= now) {
    const res = await fetchJsonWithTimeout<{
      data?: Array<{ code: string; name: string }>;
    }>("https://api.scryfall.com/sets", {}, "scryfall");
    if (res.ok && Array.isArray(res.data?.data)) {
      scryfallSetsCache = {
        sets: res.data.data.map((s) => ({ code: s.code, name: s.name })),
        expiresAt: now + 30 * 60 * 1000,
      };
    }
  }

  const sets = scryfallSetsCache?.sets ?? [];
  const lower = trimmed.toLowerCase();
  const exact = sets.find((s) => s.name.toLowerCase() === lower);
  if (exact) return exact.code.toLowerCase();
  const partial = sets.find((s) => s.name.toLowerCase().includes(lower));
  return partial ? partial.code.toLowerCase() : null;
}

interface ScryfallCard {
  id: string;
  name: string;
  printed_name?: string;
  set: string;
  set_name: string;
  collector_number: string;
  rarity: string;
  lang: string;
  released_at?: string;
  artist?: string;
  type_line?: string;
  finishes?: string[];
  layout?: string;
  promo?: boolean;
  promo_types?: string[];
  full_art?: boolean;
  border_color?: string;
  frame_effects?: string[];
  image_uris?: { normal?: string; small?: string };
  card_faces?: Array<{
    name?: string;
    printed_name?: string;
    image_uris?: { normal?: string; small?: string };
  }>;
  prices?: {
    usd?: string | null;
    usd_foil?: string | null;
    usd_etched?: string | null;
    eur?: string | null;
  };
}

function mapScryfallCard(
  c: ScryfallCard,
  params: CatalogSearchParams,
  now: string
): CatalogCardResult {
  const imageUrl =
    c.image_uris?.normal ??
    c.card_faces?.[0]?.image_uris?.normal ??
    c.image_uris?.small ??
    null;

  const usd = c.prices?.usd ? Number(c.prices.usd) : null;
  const usdFoil = c.prices?.usd_foil ? Number(c.prices.usd_foil) : null;
  const usdEtched = c.prices?.usd_etched ? Number(c.prices.usd_etched) : null;

  const finishPrices: Record<string, number | null> = {};
  const availableFinishes: string[] = [];
  for (const f of c.finishes ?? ["nonfoil"]) {
    const label = f === "nonfoil" ? "non-foil" : f;
    availableFinishes.push(label);
    if (f === "nonfoil") {
      finishPrices[label] = usd !== null && !Number.isNaN(usd) ? usd : null;
    } else if (f === "foil") {
      finishPrices[label] =
        usdFoil !== null && !Number.isNaN(usdFoil) ? usdFoil : null;
    } else if (f === "etched") {
      finishPrices[label] =
        usdEtched !== null && !Number.isNaN(usdEtched) ? usdEtched : null;
    } else {
      finishPrices[label] = null;
    }
  }

  const defaultFinish = c.finishes?.includes("etched")
    ? "etched"
    : c.finishes?.includes("foil")
      ? c.finishes.includes("nonfoil")
        ? "non-foil"
        : "foil"
      : "non-foil";

  const selectedFinish =
    matchesFinishFilter(availableFinishes, defaultFinish, params.finish) ??
    defaultFinish;

  const selectedPrice =
    finishPrices[selectedFinish] ??
    (usd !== null && !Number.isNaN(usd)
      ? usd
      : usdFoil !== null && !Number.isNaN(usdFoil)
        ? usdFoil
        : usdEtched !== null && !Number.isNaN(usdEtched)
          ? usdEtched
          : null);

  const isDoubleFaced =
    Boolean(c.card_faces && c.card_faces.length >= 2) ||
    ["transform", "modal_dfc", "reversible_card", "double_faced_token"].includes(
      (c.layout ?? "").toLowerCase()
    );
  const faceNames = (c.card_faces ?? [])
    .map((f) => f.printed_name || f.name)
    .filter((n): n is string => Boolean(n && n.trim()));

  const printingTags = Array.from(
    new Set(
      [
        c.promo ? "promo" : null,
        c.full_art ? "full_art" : null,
        c.border_color === "borderless" ? "borderless" : null,
        isDoubleFaced ? "double_faced" : null,
        ...(c.frame_effects ?? []).map((e) =>
          e === "extendedart" ? "extended_art" : e
        ),
        ...(c.promo_types ?? []),
      ].filter(Boolean)
    )
  );

  const releaseYear = c.released_at
    ? Number(c.released_at.slice(0, 4)) || null
    : null;

  return {
    gameSlug: "mtg",
    externalProvider: "scryfall",
    externalId: c.id,
    cardName: c.printed_name || c.name,
    setName: c.set_name,
    setCode: c.set?.toUpperCase() ?? null,
    setSymbolUrl: null,
    cardNumber: c.collector_number ?? null,
    rarity: c.rarity ?? null,
    raritySymbol: null,
    language: c.lang ?? "en",
    language_source: c.lang ? "provider_verified" : "provider_default",
    printing: printingTags.length > 0 ? printingTags.join(", ") : "standard",
    finish: selectedFinish,
    edition: null,
    imageUrl,
    releaseYear,
    marketValue: selectedPrice,
    currency: selectedPrice !== null ? "USD" : null,
    priceSource: selectedPrice !== null ? "Scryfall (TCGplayer)" : null,
    priceRetrievedAt: selectedPrice !== null ? now : null,
    metadata: {
      englishName: c.name,
      availableFinishes,
      finishPrices,
      artist: c.artist ?? null,
      typeLine: c.type_line ?? null,
      layout: c.layout ?? null,
      doubleFaced: isDoubleFaced,
      faceNames,
      promo: Boolean(c.promo),
      promoTypes: c.promo_types ?? [],
      fullArt: Boolean(c.full_art),
      borderColor: c.border_color ?? null,
      frameEffects: c.frame_effects ?? [],
    },
  };
}

async function searchScryfall(
  params: CatalogSearchParams
): Promise<CatalogSearchResponse> {
  const now = new Date().toISOString();
  if (params.externalId?.trim()) {
    const id = params.externalId.trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      return {
        gameSlug: "mtg",
        provider: "scryfall",
        providerStatus: "ok",
        cards: [],
        totalCount: 0,
        page: 1,
        pageSize: 1,
        hasMore: false,
      };
    }
    const res = await fetchJsonWithTimeout<ScryfallCard>(
      `https://api.scryfall.com/cards/${encodeURIComponent(id)}`,
      {},
      "scryfall"
    );
    if (res.status === 404) {
      return {
        gameSlug: "mtg",
        provider: "scryfall",
        providerStatus: "ok",
        cards: [],
        totalCount: 0,
        page: 1,
        pageSize: 1,
        hasMore: false,
      };
    }
    if (res.status === 429) {
      return {
        gameSlug: "mtg",
        provider: "scryfall",
        providerStatus: "rate_limited",
        cards: [],
        message: "Scryfall API rate limit reached. Retry shortly.",
      };
    }
    if (!res.ok || !res.data?.id) {
      return {
        gameSlug: "mtg",
        provider: "scryfall",
        providerStatus: "error",
        cards: [],
        message: res.error || "Scryfall API unavailable.",
      };
    }
    return {
      gameSlug: "mtg",
      provider: "scryfall",
      providerStatus: "ok",
      cards: [mapScryfallCard(res.data, params, now)],
      totalCount: 1,
      page: 1,
      pageSize: 1,
      hasMore: false,
    };
  }

  const parts: string[] = [];
  const rawSet = (params.setCode || params.setName || "").trim();
  let unresolvedSetName: string | null = null;

  if (params.query.trim()) {
    const cleanName = params.query.trim().replace(/"/g, "");
    if (params.fuzzy) {
      parts.push(cleanName);
    } else {
      parts.push(`!"${cleanName}"`);
    }
  }

  if (rawSet) {
    const resolved = await resolveScryfallSetCode(rawSet);
    if (resolved) {
      parts.push(`set:${resolved}`);
    } else {
      unresolvedSetName = rawSet.toLowerCase();
    }
  }

  if (params.cardNumber?.trim()) {
    const bareNum = params.cardNumber
      .trim()
      .split("/")[0]
      .replace(/^0+(?=\d)/, "");
    if (bareNum) {
      parts.push(/[^a-z0-9]/i.test(bareNum) ? `cn:"${bareNum}"` : `cn:${bareNum}`);
    }
  }

  if (params.rarity?.trim() && params.rarity !== "all") {
    const r = params.rarity.trim().toLowerCase();
    if (["common", "uncommon", "rare", "mythic", "special", "bonus"].includes(r)) {
      parts.push(`r:${r}`);
    } else if (r.includes("mythic")) {
      parts.push("r:mythic");
    } else if (r.includes("rare")) {
      parts.push("r:rare");
    } else if (r.includes("uncommon")) {
      parts.push("r:uncommon");
    } else if (r.includes("common")) {
      parts.push("r:common");
    }
  }

  if (params.finish?.trim() && params.finish !== "all") {
    const f = normalizeToken(params.finish);
    if (f === "foil" || f === "holofoil" || f === "holo") {
      parts.push("is:foil");
    } else if (f === "nonfoil" || f === "normal") {
      parts.push("is:nonfoil");
    } else if (f === "etched") {
      parts.push("is:etched");
    }
  }

  if (params.printing?.trim() && params.printing !== "all") {
    const pr = normalizeToken(params.printing);
    if (pr === "promo") parts.push("is:promo");
    else if (pr === "fullart") parts.push("is:fullart");
    else if (pr === "borderless") parts.push("is:borderless");
    else if (pr === "showcase") parts.push("is:showcase");
    else if (pr === "extendedart") parts.push("is:extendedart");
    else if (pr === "altart") parts.push("(is:showcase OR is:borderless OR is:fullart)");
  }

  if (params.releaseYear && params.releaseYear >= 1993) {
    parts.push(`year:${params.releaseYear}`);
  }

  if (params.language?.trim()) {
    const lang = params.language.trim().toLowerCase();
    if (lang === "all") {
      parts.push("lang:any");
    } else if (lang !== "en") {
      parts.push(`lang:${lang}`);
    }
  }

  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(50, Math.max(1, params.limit ?? 12));

  let q = parts.join(" ").trim();
  if (!q) {
    return {
      gameSlug: "mtg",
      provider: "scryfall",
      providerStatus: "ok",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
    };
  }

  let url = `https://api.scryfall.com/cards/search?unique=prints&include_multilingual=true&page=${page}&q=${encodeURIComponent(q)}`;
  let res = await fetchJsonWithTimeout<{
    data?: ScryfallCard[];
    total_cards?: number;
    has_more?: boolean;
  }>(url, {}, "scryfall");

  // Fallback to fuzzy name search if exact-name quoted query returned 404
  if (res.status === 404 && !params.fuzzy && params.query.trim()) {
    const fuzzyParts: string[] = [params.query.trim()];
    if (params.setCode?.trim()) {
      fuzzyParts.push(`set:${params.setCode.trim().toLowerCase()}`);
    }
    q = fuzzyParts.join(" ").trim();
    url = `https://api.scryfall.com/cards/search?unique=prints&include_multilingual=true&page=${page}&q=${encodeURIComponent(q)}`;
    res = await fetchJsonWithTimeout<{
      data?: ScryfallCard[];
      total_cards?: number;
      has_more?: boolean;
    }>(url, {}, "scryfall");
  }

  if (res.status === 404) {
    return {
      gameSlug: "mtg",
      provider: "scryfall",
      providerStatus: "ok",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
    };
  }
  if (res.status === 429) {
    return {
      gameSlug: "mtg",
      provider: "scryfall",
      providerStatus: "rate_limited",
      cards: [],
      message: "Scryfall API rate limit reached. Retry shortly.",
    };
  }
  if (!res.ok || !res.data?.data) {
    return {
      gameSlug: "mtg",
      provider: "scryfall",
      providerStatus: "error",
      cards: [],
      message: res.error || "Scryfall API unavailable.",
    };
  }

  let rawCards = res.data.data;
  if (unresolvedSetName) {
    rawCards = rawCards.filter(
      (c) =>
        c.set_name.toLowerCase().includes(unresolvedSetName!) ||
        c.set.toLowerCase().includes(unresolvedSetName!)
    );
  }

  const cards: CatalogCardResult[] = rawCards
    .slice(0, limit)
    .map((c) => mapScryfallCard(c, params, now));

  const totalCount = unresolvedSetName
    ? rawCards.length
    : (res.data.total_cards ?? cards.length);

  return {
    gameSlug: "mtg",
    provider: "scryfall",
    providerStatus: "ok",
    cards,
    totalCount,
    page,
    pageSize: limit,
    hasMore: Boolean(res.data.has_more) || rawCards.length > limit,
  };
}

interface PokemonTcgCard {
  id: string;
  name: string;
  supertype?: string;
  subtypes?: string[];
  hp?: string;
  types?: string[];
  artist?: string;
  number?: string;
  rarity?: string;
  set?: {
    id?: string;
    name?: string;
    series?: string;
    printedTotal?: number;
    releaseDate?: string;
    images?: { symbol?: string };
  };
  images?: { small?: string; large?: string };
  tcgplayer?: {
    updatedAt?: string;
    prices?: Record<string, { market?: number | null; mid?: number | null }>;
  };
}

interface TcgdexSetSummary {
  id: string;
  name: string;
  abbreviation?: string;
  releaseDate?: string;
}

interface TcgdexCardBrief {
  id: string;
  localId?: string;
  name: string;
  image?: string;
}

interface TcgdexTcgplayerTier {
  lowPrice?: number | null;
  midPrice?: number | null;
  highPrice?: number | null;
  marketPrice?: number | null;
  directLowPrice?: number | null;
}

interface TcgdexCardDetail {
  id: string;
  localId?: string;
  name: string;
  hp?: number | string | null;
  rarity?: string;
  illustrator?: string;
  image?: string;
  variants?: {
    normal?: boolean;
    reverse?: boolean;
    holo?: boolean;
    firstEdition?: boolean;
    wPromo?: boolean;
  };
  variants_detailed?: Array<{
    type?: string;
    subtype?: string;
    foil?: string;
    size?: string;
  }>;
  pricing?: {
    tcgplayer?: {
      unit?: string;
      updated?: string;
      normal?: TcgdexTcgplayerTier;
      holofoil?: TcgdexTcgplayerTier;
      "reverse-holofoil"?: TcgdexTcgplayerTier;
      "1st-edition-holofoil"?: TcgdexTcgplayerTier;
      "1st-edition-normal"?: TcgdexTcgplayerTier;
      "1st-edition"?: TcgdexTcgplayerTier;
      "unlimited-holofoil"?: TcgdexTcgplayerTier;
      unlimited?: TcgdexTcgplayerTier;
      [key: string]: unknown;
    };
    cardmarket?: {
      unit?: string;
      updated?: string;
      avg?: number | null;
      low?: number | null;
      trend?: number | null;
      "avg-holo"?: number | null;
      "trend-holo"?: number | null;
    };
  };
  set?: {
    id?: string;
    name?: string;
    releaseDate?: string;
    cardCount?: { official?: number };
  };
}

interface TcgdexSetDetail {
  id: string;
  name: string;
  releaseDate?: string;
  cards?: TcgdexCardBrief[];
}

const TCGDEX_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const tcgdexSetsCache = new Map<string, { sets: TcgdexSetSummary[]; expiresAt: number }>();
const tcgdexSetDetailCache = new Map<string, { data: TcgdexSetDetail; expiresAt: number }>();
const tcgdexCardDetailCache = new Map<string, { data: TcgdexCardDetail; expiresAt: number }>();

function canonicalTcgdexSetId(setInput: string): string {
  const raw = setInput.trim().toLowerCase().replace(/\s+/g, "");
  let m = raw.match(/^sv(\d{1,2})$/);
  if (m) return `sv${m[1].padStart(2, "0")}`;
  m = raw.match(/^sv(\d{1,2})pt5$/);
  if (m) return `sv${m[1].padStart(2, "0")}.5`;
  m = raw.match(/^swsh(\d+)$/);
  if (m) return `swsh${Number(m[1])}`;
  m = raw.match(/^base(\d)$/);
  if (m) return `base${m[1]}`;
  return raw.replace(/[^a-z0-9.]/g, "");
}

function normalizeTcgdexSetCode(setId: string | null | undefined): string | null {
  const raw = (setId ?? "").trim().toLowerCase();
  if (!raw) return null;
  let m = raw.match(/^sv(\d{2})$/);
  if (m) return `SV${Number(m[1])}`;
  m = raw.match(/^sv(\d{2})\.5$/);
  if (m) return `SV${Number(m[1])}PT5`;
  m = raw.match(/^swsh(\d+)$/);
  if (m) return `SWSH${Number(m[1])}`;
  m = raw.match(/^base(\d)$/);
  if (m) return `BASE${m[1]}`;
  return raw.replace(/[^a-z0-9]/g, "").toUpperCase() || null;
}

function normalizeLocalId(value: string | null | undefined): string {
  return (value ?? "").trim().toUpperCase().replace(/^0+(?=\d)/, "");
}

async function getTcgdexSets(lang: string): Promise<TcgdexSetSummary[]> {
  const cached = tcgdexSetsCache.get(lang);
  if (cached && cached.expiresAt > Date.now()) return cached.sets;
  const res = await fetchJsonWithTimeout<TcgdexSetSummary[]>(
    `https://api.tcgdex.net/v2/${lang}/sets`,
    {},
    "tcgdex"
  );
  if (!res.ok || !Array.isArray(res.data)) return [];
  tcgdexSetsCache.set(lang, {
    sets: res.data,
    expiresAt: Date.now() + TCGDEX_CACHE_TTL_MS,
  });
  return res.data;
}

async function resolveTcgdexSet(
  lang: string,
  setInput: string
): Promise<TcgdexSetSummary | null> {
  const trimmed = setInput.trim();
  if (!trimmed) return null;
  const sets = await getTcgdexSets(lang);

  // Also resolve printed set codes / aliases (e.g. "EX Sandstorm" -> "EX2"/"Sandstorm",
  // "Pokémon 151" -> "SV3PT5"/"151", "HASC"/"ASC" -> "ME025"/"Ascended Heroes").
  const symbolResolved = resolveSetFromSymbols({
    gameSlug: "pokemon",
    setCode: trimmed,
    setName: trimmed,
  });

  const strippedPrefix = trimmed
    .replace(/^(ex|pok[eé]mon|scarlet\s*&\s*violet[—\-:\s]*|sword\s*&\s*shield[—\-:\s]*)\s+/i, "")
    .trim();

  const needles = Array.from(
    new Set(
      [
        trimmed,
        strippedPrefix,
        symbolResolved.canonicalSetCode,
        symbolResolved.canonicalSetName,
      ]
        .filter((v): v is string => Boolean(v && v.trim()))
        .map((v) => v.trim())
    )
  );

  for (const candidate of needles) {
    const needle = candidate.toLowerCase();
    const canonical = canonicalTcgdexSetId(candidate);
    const normalizedNeedle = needle.replace(/[^a-z0-9]/g, "");
    const found =
      sets.find((s) => s.id.toLowerCase() === needle) ??
      sets.find((s) => s.id.toLowerCase() === canonical) ??
      sets.find((s) => (s.abbreviation ?? "").toLowerCase() === needle) ??
      sets.find((s) => s.name.toLowerCase() === needle) ??
      sets.find(
        (s) =>
          s.id.toLowerCase().replace(/[^a-z0-9]/g, "") === normalizedNeedle ||
          (s.abbreviation ?? "").toLowerCase().replace(/[^a-z0-9]/g, "") ===
            normalizedNeedle
      ) ??
      sets.find((s) => s.name.toLowerCase().includes(needle)) ??
      null;
    if (found) return found;
  }
  return null;
}

async function getTcgdexSetDetail(
  lang: string,
  setId: string
): Promise<TcgdexSetDetail | null> {
  const key = `${lang}:${setId}`;
  const cached = tcgdexSetDetailCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.data;
  const res = await fetchJsonWithTimeout<TcgdexSetDetail>(
    `https://api.tcgdex.net/v2/${lang}/sets/${encodeURIComponent(setId)}`,
    {},
    "tcgdex"
  );
  if (!res.ok || !res.data) return null;
  tcgdexSetDetailCache.set(key, {
    data: res.data,
    expiresAt: Date.now() + TCGDEX_CACHE_TTL_MS,
  });
  return res.data;
}

async function getTcgdexCardDetail(
  lang: string,
  cardId: string
): Promise<TcgdexCardDetail | null> {
  const key = `${lang}:${cardId}`;
  const cached = tcgdexCardDetailCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.data;
  const res = await fetchJsonWithTimeout<TcgdexCardDetail>(
    `https://api.tcgdex.net/v2/${lang}/cards/${encodeURIComponent(cardId)}`,
    {},
    "tcgdex"
  );
  if (!res.ok || !res.data) return null;
  tcgdexCardDetailCache.set(key, {
    data: res.data,
    expiresAt: Date.now() + TCGDEX_CACHE_TTL_MS,
  });
  return res.data;
}

export function extractTcgdexPricing(
  pricing: TcgdexCardDetail["pricing"],
  selectedFinish: string,
  nowIso: string
): {
  finishPrices: Record<string, number | null>;
  marketValue: number | null;
  currency: string | null;
  priceSource: string | null;
  priceRetrievedAt: string | null;
} {
  const finishPrices: Record<string, number | null> = {};
  const tcg = pricing?.tcgplayer;

  if (tcg && typeof tcg === "object") {
    const keyMap: Record<string, string> = {
      normal: "normal",
      unlimited: "normal",
      holofoil: "holofoil",
      "unlimited-holofoil": "holofoil",
      "reverse-holofoil": "reverseHolofoil",
      reverseHolofoil: "reverseHolofoil",
      "1st-edition-holofoil": "1stEdition",
      "1st-edition-normal": "1stEdition",
      "1st-edition": "1stEdition",
    };

    for (const [rawKey, val] of Object.entries(tcg)) {
      if (!val || typeof val !== "object") continue;
      const tier = val as TcgdexTcgplayerTier;
      const candidate =
        typeof tier.marketPrice === "number" && tier.marketPrice > 0
          ? tier.marketPrice
          : typeof tier.midPrice === "number" && tier.midPrice > 0
            ? tier.midPrice
            : typeof tier.lowPrice === "number" && tier.lowPrice > 0
              ? tier.lowPrice
              : null;
      if (candidate !== null) {
        const mappedKey = keyMap[rawKey] ?? rawKey;
        if (finishPrices[mappedKey] == null) {
          finishPrices[mappedKey] = Number(candidate.toFixed(2));
        }
      }
    }

    const directMatch = finishPrices[selectedFinish];
    const firstAvailable = Object.values(finishPrices).find(
      (v): v is number => typeof v === "number" && v > 0
    );
    const chosen =
      typeof directMatch === "number" && directMatch > 0
        ? directMatch
        : (firstAvailable ?? null);

    if (chosen !== null) {
      return {
        finishPrices,
        marketValue: chosen,
        currency: tcg.unit?.toUpperCase() || "USD",
        priceSource: "TCGdex (TCGplayer)",
        priceRetrievedAt: tcg.updated || nowIso,
      };
    }
  }

  const cm = pricing?.cardmarket;
  if (cm && typeof cm === "object") {
    const isHolo =
      selectedFinish.toLowerCase().includes("holo") ||
      selectedFinish.toLowerCase().includes("reverse");
    const cmVal =
      (isHolo
        ? (cm["trend-holo"] ?? cm["avg-holo"] ?? cm.trend ?? cm.avg ?? cm.low)
        : (cm.trend ?? cm.avg ?? cm.low)) ?? null;
    if (typeof cmVal === "number" && cmVal > 0) {
      return {
        finishPrices,
        marketValue: Number(cmVal.toFixed(2)),
        currency: cm.unit?.toUpperCase() || "EUR",
        priceSource: "TCGdex (Cardmarket)",
        priceRetrievedAt: cm.updated || nowIso,
      };
    }
  }

  return {
    finishPrices,
    marketValue: null,
    currency: null,
    priceSource: null,
    priceRetrievedAt: null,
  };
}

export function inferTcgdexPrinting(rarity: string | null | undefined): string {
  const r = (rarity ?? "").toLowerCase();
  if (/(illustration|special art|character rare|alt art|\\bsar\\b|\\bsir\\b)/.test(r)) {
    return "alt_art";
  }
  if (/(ultra rare|hyper rare|secret rare|full art|gold|rainbow)/.test(r)) {
    return "full_art";
  }
  return "standard";
}

async function searchPokemonTcgdex(
  params: CatalogSearchParams
): Promise<CatalogSearchResponse> {
  const supportedDexLangs = new Set(["en", "ja", "fr", "de", "es", "it", "pt"]);
  const requestedRaw = (params.language ?? "").trim().toLowerCase();
  const requestedLang = requestedRaw || "en";
  const lang = supportedDexLangs.has(requestedLang) ? requestedLang : "en";
  const languageSource: "provider_verified" | "provider_default" =
    requestedRaw && supportedDexLangs.has(requestedRaw)
      ? "provider_verified"
      : "provider_default";
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(50, Math.max(1, params.limit ?? 12));
  const numOnly = params.cardNumber
    ? normalizeLocalId(params.cardNumber.trim().split("/")[0])
    : null;
  const setInput = (params.setCode || params.setName || "").trim();
  const queryName = params.query.trim().toLowerCase();

  let setSummary: TcgdexSetSummary | null = null;
  let list: TcgdexCardBrief[] | null = null;

  if (setInput) {
    setSummary = await resolveTcgdexSet(lang, setInput);
    if (setSummary) {
      const detail = await getTcgdexSetDetail(lang, setSummary.id);
      if (detail?.cards) list = detail.cards;
    }
  }

  if (!list) {
    const queryParts: string[] = [];
    if (queryName) {
      queryParts.push(`name=${encodeURIComponent(params.query.trim())}`);
    }
    if (numOnly) {
      queryParts.push(`localId=${encodeURIComponent(numOnly)}`);
    }
    if (queryParts.length === 0) {
      return {
        gameSlug: "pokemon",
        provider: "tcgdex",
        providerStatus: "ok",
        cards: [],
        totalCount: 0,
        page,
        pageSize: limit,
        hasMore: false,
      };
    }
    const dexRes = await fetchJsonWithTimeout<TcgdexCardBrief[]>(
      `https://api.tcgdex.net/v2/${lang}/cards?${queryParts.join("&")}`,
      {},
      "tcgdex"
    );
    if (!dexRes.ok || !Array.isArray(dexRes.data)) {
      return {
        gameSlug: "pokemon",
        provider: "tcgdex",
        providerStatus: dexRes.status === 429 ? "rate_limited" : "error",
        cards: [],
        message: dexRes.error || "TCGdex API unavailable.",
      };
    }
    list = dexRes.data;
  }

  // Filter set/number/name before fetching card details or applying the page limit.
  const normalizeSearchName = (val: string) =>
    val
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[\u2018\u2019\u2032]/g, "'")
      .toLowerCase()
      .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]+/g, " ")
      .trim();

  let candidates = [...list];
  if (numOnly) {
    const exact = candidates.filter(
      (c) => normalizeLocalId(c.localId) === numOnly
    );
    if (exact.length > 0) candidates = exact;
    else {
      candidates = candidates.filter((c) =>
        normalizeLocalId(c.localId).includes(numOnly)
      );
    }
  }
  if (queryName && setSummary) {
    const normQuery = normalizeSearchName(queryName);
    const queryTokens = normQuery.split(" ").filter((t) => t.length >= 2);
    const nameMatched = candidates.filter((c) => {
      const normCand = normalizeSearchName(c.name);
      if (normCand.includes(normQuery) || normQuery.includes(normCand)) {
        return true;
      }
      if (queryTokens.length > 0) {
        const hits = queryTokens.filter((t) => normCand.includes(t)).length;
        return hits / queryTokens.length >= 0.5;
      }
      return false;
    });
    // If collector number already narrowed the set to 1-2 cards, keep them even if Vision had a minor name typo
    if (nameMatched.length > 0 || !numOnly || candidates.length > 2) {
      candidates = nameMatched;
    }
  }
  if (numOnly) {
    candidates.sort((a, b) => {
      const aExact = normalizeLocalId(a.localId) === numOnly ? 0 : 1;
      const bExact = normalizeLocalId(b.localId) === numOnly ? 0 : 1;
      return aExact - bExact;
    });
  }

  const totalCount = candidates.length;
  const skip = (page - 1) * limit;
  const cards: CatalogCardResult[] = [];
  let accepted = 0;
  let detailLookups = 0;
  const maxDetailLookups = Math.min(60, Math.max(limit * 4, 12));

  for (const c of candidates) {
    if (cards.length >= limit || detailLookups >= maxDetailLookups) break;
    detailLookups += 1;
    const d = await getTcgdexCardDetail(lang, c.id);
    if (!d) continue;

    const setName =
      d.set?.name || setSummary?.name || c.id.split("-")[0]?.toUpperCase() || "Pokémon TCG";
    const setCode = normalizeTcgdexSetCode(
      d.set?.id || setSummary?.id || c.id.split("-")[0]
    );
    const cardNumber = d.localId
      ? d.set?.cardCount?.official
        ? `${d.localId}/${d.set.cardCount.official}`
        : d.localId
      : (c.localId ?? null);
    const releaseYear = (d.set?.releaseDate || setSummary?.releaseDate)
      ? Number((d.set?.releaseDate || setSummary?.releaseDate)!.slice(0, 4)) || null
      : null;

    if (params.setCode && !setSummary) {
      if (
        !areSetCodesEquivalent("pokemon", setCode, params.setCode) &&
        !setName.toLowerCase().includes(setInput.toLowerCase())
      ) {
        continue;
      }
    }
    if (params.rarity && params.rarity !== "all") {
      if (!(d.rarity ?? "").toLowerCase().includes(params.rarity.toLowerCase())) {
        continue;
      }
    }
    if (params.releaseYear && releaseYear !== params.releaseYear) continue;

    const availableFinishes: string[] = [];
    if (d.variants?.normal) availableFinishes.push("normal");
    if (d.variants?.holo) availableFinishes.push("holofoil");
    if (d.variants?.reverse) availableFinishes.push("reverseHolofoil");
    if (d.variants?.firstEdition) availableFinishes.push("1stEdition");
    if (Array.isArray(d.variants_detailed)) {
      for (const vd of d.variants_detailed) {
        const sub = (vd.subtype || vd.foil || "").trim();
        if (!sub) continue;
        const normalizedSub = sub.toLowerCase();
        if (
          normalizedSub !== "normal" &&
          normalizedSub !== "holo" &&
          normalizedSub !== "reverse" &&
          normalizedSub !== "standard" &&
          !availableFinishes.some((f) => f.toLowerCase() === normalizedSub)
        ) {
          availableFinishes.push(sub);
        }
      }
    }
    const variantCoverageIncomplete = availableFinishes.length === 0;
    if (availableFinishes.length === 0) availableFinishes.push("normal");

    const matchedFinish = matchesFinishFilter(
      availableFinishes,
      availableFinishes[0],
      params.finish
    );
    if (params.finish && params.finish !== "all" && !matchedFinish) continue;
    const finish = matchedFinish ?? availableFinishes[0];

    if (accepted < skip) {
      accepted += 1;
      continue;
    }

    const isExclusiveFirstEdition =
      Boolean(d.variants?.firstEdition) &&
      !d.variants?.normal &&
      !d.variants?.holo &&
      !d.variants?.reverse;
    const edition =
      normalizeToken(params.finish) === "1stedition" || isExclusiveFirstEdition
        ? "1st Edition"
        : null;

    const nowIso = new Date().toISOString();
    const extractedPricing = extractTcgdexPricing(d.pricing, finish, nowIso);
    const cleanRarity =
      d.rarity && d.rarity.toLowerCase() !== "none" ? d.rarity : null;

    const imageBase = d.image || c.image;
    cards.push({
      gameSlug: "pokemon",
      externalProvider: "tcgdex",
      externalId: c.id,
      cardName: d.name || c.name,
      setName,
      setCode,
      setSymbolUrl: null,
      cardNumber,
      rarity: cleanRarity,
      raritySymbol: null,
      language: lang,
      language_source: languageSource,
      printing: inferTcgdexPrinting(cleanRarity),
      finish,
      edition,
      imageUrl: imageBase ? `${imageBase}/low.png` : null,
      releaseYear,
      marketValue: extractedPricing.marketValue,
      currency: extractedPricing.currency,
      priceSource: extractedPricing.priceSource,
      priceRetrievedAt: extractedPricing.priceRetrievedAt,
      metadata: {
        availableFinishes,
        variantCoverageIncomplete,
        variantsDetailed: d.variants_detailed ?? null,
        finishPrices: extractedPricing.finishPrices,
        artist: d.illustrator ?? null,
        hp: d.hp !== null && d.hp !== undefined ? String(d.hp) : null,
      },
    } satisfies CatalogCardResult);
    accepted += 1;
  }

  return {
    gameSlug: "pokemon",
    provider: "tcgdex",
    providerStatus: "ok",
    cards,
    totalCount,
    page,
    pageSize: limit,
    hasMore: accepted < totalCount,
  };
}

async function searchPokemonTcg(
  params: CatalogSearchParams
): Promise<CatalogSearchResponse> {
  // Route non-English queries or keyless environments directly to fast open-source TCGdex (~200ms)
  // and fall back to Pokémon TCG API v2 only if TCGdex fails or returns 0 cards.
  const isNonEnglish =
    Boolean(params.language) &&
    params.language!.toLowerCase() !== "en" &&
    params.language!.toLowerCase() !== "all";

  if (isNonEnglish) {
    return searchPokemonTcgdex(params);
  }

  if (!process.env.POKEMON_TCG_API_KEY) {
    const dex = await searchPokemonTcgdex(params);
    if (dex.providerStatus === "ok") {
      // Do not fall through to keyless api.pokemontcg.io when TCGdex succeeded
      // cleanly with 0 matches — keyless pokemontcg.io frequently returns HTTP 500.
      return dex;
    }
  }

  const filters: string[] = [];
  if (params.query.trim()) {
    // Pokémon TCG API v2 rejects quoted wildcards (name:"*Foo*" -> HTTP 500);
    // use quoted phrase for multi-word names and bare token for single words.
    const clean = params.query.trim().replace(/["*]/g, "");
    if (clean.includes(" ")) {
      filters.push(`name:"${clean}"`);
    } else if (clean) {
      filters.push(`name:${clean}`);
    }
  }
  if (params.cardNumber?.trim()) {
    const numOnly = params.cardNumber
      .trim()
      .split("/")[0]
      .replace(/^0+(?=\d)/, "");
    if (numOnly) filters.push(`number:${numOnly}`);
  }

  const rawSet = (params.setName || params.setCode || "").trim();
  if (rawSet) {
    const cleanSetPhrase = rawSet.replace(/["*]/g, "").trim();
    const cleanSetId = cleanSetPhrase.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (cleanSetPhrase.includes(" ")) {
      filters.push(`set.name:"${cleanSetPhrase}"`);
    } else if (cleanSetId) {
      filters.push(`(set.id:${cleanSetId} OR set.name:${cleanSetId})`);
    }
  }

  if (params.rarity?.trim() && params.rarity !== "all") {
    const cleanRarity = params.rarity.trim().replace(/["*]/g, "");
    if (cleanRarity.includes(" ")) {
      filters.push(`rarity:"${cleanRarity}"`);
    } else if (cleanRarity) {
      filters.push(`rarity:${cleanRarity}`);
    }
  }

  if (params.releaseYear && params.releaseYear >= 1996) {
    filters.push(`set.releaseDate:${params.releaseYear}*`);
  }

  if (params.printing?.trim() && params.printing !== "all") {
    const pr = normalizeToken(params.printing);
    if (pr === "promo") {
      filters.push(`rarity:"Promo"`);
    } else if (pr === "altart") {
      filters.push(`rarity:"Illustration"`);
    } else if (pr === "fullart") {
      filters.push(`rarity:"Ultra"`);
    }
  }

  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(50, Math.max(1, params.limit ?? 12));

  if (filters.length === 0) {
    return {
      gameSlug: "pokemon",
      provider: "pokemontcg",
      providerStatus: "ok",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
    };
  }

  // Fetch extra cards when post-filtering by finish so the user still gets a full page
  const needsFinishFilter = Boolean(params.finish && params.finish !== "all");
  const fetchPageSize = needsFinishFilter ? Math.min(60, limit * 2) : limit;

  const headers: Record<string, string> = {};
  if (process.env.POKEMON_TCG_API_KEY?.trim()) {
    headers["X-Api-Key"] = process.env.POKEMON_TCG_API_KEY.trim();
  }

  let url = `https://api.pokemontcg.io/v2/cards?page=${page}&pageSize=${fetchPageSize}&q=${encodeURIComponent(filters.join(" "))}`;
  let res = await fetchJsonWithTimeout<{
    data?: PokemonTcgCard[];
    totalCount?: number;
    page?: number;
    pageSize?: number;
  }>(url, headers, "pokemontcg");

  // If narrow set filter returned empty in automated pipeline mode, retry without set filter
  if (
    res.ok &&
    (!res.data?.data || res.data.data.length === 0) &&
    params.setCode &&
    !params.setName &&
    !params.fuzzy &&
    filters.length > 1
  ) {
    const withoutSet = filters.filter((f) => !f.includes("set.id:") && !f.includes("set.name:"));
    if (withoutSet.length > 0) {
      url = `https://api.pokemontcg.io/v2/cards?page=${page}&pageSize=${fetchPageSize}&q=${encodeURIComponent(withoutSet.join(" "))}`;
      res = await fetchJsonWithTimeout<{
        data?: PokemonTcgCard[];
        totalCount?: number;
        page?: number;
        pageSize?: number;
      }>(url, headers, "pokemontcg");
    }
  }

  if (res.status === 429) {
    return {
      gameSlug: "pokemon",
      provider: "pokemontcg",
      providerStatus: "rate_limited",
      cards: [],
      message:
        "Pokémon TCG API rate limit reached. Add POKEMON_TCG_API_KEY or retry.",
    };
  }
  if (!res.ok || !res.data?.data) {
    // Fast fallback to TCGdex public API if Pokémon TCG API has a temporary outage
    if (params.query.trim() || params.cardNumber?.trim()) {
      const dexFallback = await searchPokemonTcgdex(params);
      if (dexFallback.providerStatus === "ok" && dexFallback.cards.length > 0) {
        return dexFallback;
      }
    }

    return {
      gameSlug: "pokemon",
      provider: "pokemontcg",
      providerStatus: "error",
      cards: [],
      message: res.error || "Pokémon TCG API unavailable.",
    };
  }

  const now = new Date().toISOString();

  let cards: CatalogCardResult[] = res.data.data.map((c) => {
    const priceEntries = c.tcgplayer?.prices
      ? Object.entries(c.tcgplayer.prices)
      : [];
    const finishPrices: Record<string, number | null> = {};
    const availableFinishes: string[] = [];

    for (const [key, val] of priceEntries) {
      availableFinishes.push(key);
      const price =
        typeof val?.market === "number"
          ? val.market
          : typeof val?.mid === "number"
            ? val.mid
            : null;
      finishPrices[key] = price;
    }

    if (availableFinishes.length === 0) {
      availableFinishes.push("normal");
    }

    const firstPriced = priceEntries.find(
      ([, v]) => typeof v?.market === "number" || typeof v?.mid === "number"
    );
    const defaultFinish = firstPriced ? firstPriced[0] : availableFinishes[0];
    const matchedFinish = matchesFinishFilter(
      availableFinishes,
      defaultFinish,
      params.finish
    );
    const activeFinish = matchedFinish ?? defaultFinish;
    const marketValue =
      finishPrices[activeFinish] ??
      (firstPriced
        ? (firstPriced[1].market ?? firstPriced[1].mid ?? null)
        : null);

    const cardNumber = c.number
      ? c.set?.printedTotal
        ? `${c.number}/${c.set.printedTotal}`
        : c.number
      : null;

    const releaseYear = c.set?.releaseDate
      ? Number(c.set.releaseDate.slice(0, 4)) || null
      : null;

    return {
      gameSlug: "pokemon",
      externalProvider: "pokemontcg",
      externalId: c.id,
      cardName: c.name,
      setName: c.set?.name ?? "Unknown Set",
      setCode: c.set?.id?.toUpperCase() ?? null,
      setSymbolUrl: c.set?.images?.symbol ?? null,
      cardNumber,
      rarity: c.rarity ?? null,
      raritySymbol: null,
      language: "en",
      language_source: "provider_default",
      printing: c.rarity?.toLowerCase().includes("illustration")
        ? "alt_art"
        : c.rarity?.toLowerCase().includes("promo")
          ? "promo"
          : c.rarity?.toLowerCase().includes("ultra")
            ? "full_art"
            : "standard",
      finish: activeFinish,
      edition: activeFinish.toLowerCase().includes("1stedition")
        ? "1st Edition"
        : null,
      imageUrl: c.images?.small ?? c.images?.large ?? null,
      releaseYear,
      marketValue,
      currency: marketValue !== null ? "USD" : null,
      priceSource: marketValue !== null ? "Pokémon TCG API (TCGplayer)" : null,
      priceRetrievedAt:
        marketValue !== null ? (c.tcgplayer?.updatedAt ?? now) : null,
      metadata: {
        availableFinishes,
        finishPrices,
        artist: c.artist ?? null,
        series: c.set?.series ?? null,
        supertype: c.supertype ?? null,
        subtypes: c.subtypes ?? [],
        hp: c.hp ?? null,
        types: c.types ?? [],
        _matchedFinishFilter: matchedFinish !== null,
      },
    };
  });

  if (needsFinishFilter) {
    cards = cards.filter((c) => Boolean(c.metadata._matchedFinishFilter));
  }

  for (const c of cards) {
    delete c.metadata._matchedFinishFilter;
  }

  const totalCount = needsFinishFilter
    ? cards.length
    : (res.data.totalCount ?? cards.length);
  const sliced = cards.slice(0, limit);

  return {
    gameSlug: "pokemon",
    provider: "pokemontcg",
    providerStatus: "ok",
    cards: sliced,
    totalCount,
    page,
    pageSize: limit,
    hasMore: needsFinishFilter
      ? cards.length > limit
      : page * limit < totalCount,
  };
}

interface YgoCard {
  id: number;
  name: string;
  type?: string;
  race?: string;
  card_sets?: Array<{
    set_name: string;
    set_code: string;
    set_rarity: string;
    set_rarity_code?: string;
    set_price?: string;
  }>;
  card_images?: Array<{ image_url_small?: string; image_url?: string }>;
  card_prices?: Array<{ tcgplayer_price?: string }>;
}

async function searchYugioh(
  params: CatalogSearchParams
): Promise<CatalogSearchResponse> {
  const qs = new URLSearchParams();
  if (params.query.trim()) {
    qs.set("fname", params.query.trim());
  }
  const rawSet = (params.setName || params.setCode || "").trim();
  if (!params.query.trim() && rawSet) {
    qs.set("cardset", rawSet);
  }

  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(50, Math.max(1, params.limit ?? 12));

  if (qs.toString().length === 0) {
    return {
      gameSlug: "yugioh",
      provider: "ygoprodeck",
      providerStatus: "ok",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
    };
  }

  const url = `https://db.ygoprodeck.com/api/v7/cardinfo.php?${qs.toString()}`;
  const res = await fetchJsonWithTimeout<{ data?: YgoCard[] }>(
    url,
    {},
    "ygoprodeck"
  );

  if (res.status === 400) {
    return {
      gameSlug: "yugioh",
      provider: "ygoprodeck",
      providerStatus: "ok",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
    };
  }
  if (!res.ok || !res.data?.data) {
    return {
      gameSlug: "yugioh",
      provider: "ygoprodeck",
      providerStatus: "error",
      cards: [],
      message: res.error || "YGOPRODeck API unavailable.",
    };
  }

  const now = new Date().toISOString();
  const setNeedle = rawSet.toLowerCase();
  const numNeedle = (params.cardNumber ?? "").trim().toLowerCase();
  const rarityNeedle =
    params.rarity && params.rarity !== "all"
      ? params.rarity.trim().toLowerCase()
      : "";

  const allResults: CatalogCardResult[] = [];

  for (const card of res.data.data) {
    const sets = card.card_sets?.length
      ? card.card_sets
      : [{ set_name: "Unknown Set", set_code: String(card.id), set_rarity: "" }];
    const sourceImageUrl =
      card.card_images?.[0]?.image_url_small ??
      card.card_images?.[0]?.image_url ??
      null;
    // YGOPRODeck prohibits browser hotlinking. Serve through a cached same-origin proxy.
    const imageUrl = sourceImageUrl
      ? `/api/scanning/catalog-image?provider=ygoprodeck&url=${encodeURIComponent(sourceImageUrl)}`
      : null;
    const baseTcgPrice = card.card_prices?.[0]?.tcgplayer_price
      ? Number(card.card_prices[0].tcgplayer_price)
      : null;

    for (const s of sets) {
      if (
        setNeedle &&
        !s.set_name.toLowerCase().includes(setNeedle) &&
        !(s.set_code ?? "").toLowerCase().includes(setNeedle)
      ) {
        continue;
      }
      if (numNeedle && !(s.set_code ?? "").toLowerCase().includes(numNeedle)) {
        continue;
      }
      if (
        rarityNeedle &&
        !(s.set_rarity ?? "").toLowerCase().includes(rarityNeedle)
      ) {
        continue;
      }

      const setPrice = s.set_price ? Number(s.set_price) : null;
      const marketValue =
        setPrice && setPrice > 0
          ? setPrice
          : baseTcgPrice && baseTcgPrice > 0
            ? baseTcgPrice
            : null;

      const isFoilRarity =
        /foil|ultra|secret|super|ultimate|ghost|starlight|collector|prismatic|quarter/i.test(
          s.set_rarity || ""
        );
      const isTexturedRarity = /ultimate|collector/i.test(s.set_rarity || "");
      const finish = isTexturedRarity
        ? "etched"
        : isFoilRarity
          ? "foil"
          : "non-foil";

      if (params.finish && params.finish !== "all") {
        if (!matchesFinishFilter([finish], finish, params.finish)) continue;
      }

      const setCodeLang = extractYugiohLanguageFromSetCode(s.set_code);
      const detectedSetLang =
        setCodeLang ??
        (params.language && params.language !== "all" ? params.language : "en");

      allResults.push({
        gameSlug: "yugioh",
        externalProvider: "ygoprodeck",
        externalId: `${card.id}:${s.set_code}:${s.set_rarity || "base"}`,
        cardName: card.name,
        setName: s.set_name,
        setCode: s.set_code?.split("-")[0] ?? null,
        setSymbolUrl: null,
        cardNumber: s.set_code ?? null,
        rarity: s.set_rarity || null,
        raritySymbol: null,
        language: detectedSetLang,
        language_source: setCodeLang ? "provider_verified" : "provider_default",
        printing:
          (card.card_images?.length ?? 1) > 1 ? "multi_artwork" : "standard",
        finish,
        edition: null,
        imageUrl,
        marketValue,
        currency: marketValue !== null ? "USD" : null,
        priceSource: marketValue !== null ? "YGOPRODeck (TCGplayer)" : null,
        priceRetrievedAt: marketValue !== null ? now : null,
        metadata: {
          ygoId: card.id,
          typeLine: card.type ?? null,
          setRarityCode: s.set_rarity_code ?? null,
          artworkCount: card.card_images?.length ?? 1,
          availableFinishes: [finish],
          finishPrices: { [finish]: marketValue },
          sourceImageUrl,
        },
      });
    }
  }

  const totalCount = allResults.length;
  const start = (page - 1) * limit;
  const paged = allResults.slice(start, start + limit);

  return {
    gameSlug: "yugioh",
    provider: "ygoprodeck",
    providerStatus: "ok",
    cards: paged,
    totalCount,
    page,
    pageSize: limit,
    hasMore: start + paged.length < totalCount,
  };
}

interface DigimonCard {
  name: string;
  cardnumber?: string;
  set_name?: string;
  cardrarity?: string;
  image_url?: string;
  type?: string;
  color?: string;
}

async function searchDigimon(
  params: CatalogSearchParams
): Promise<CatalogSearchResponse> {
  const qs = new URLSearchParams();
  if (params.query.trim()) qs.set("n", params.query.trim());
  if (params.cardNumber?.trim()) qs.set("card", params.cardNumber.trim());
  const rawSet = (params.setName || params.setCode || "").trim();
  if (rawSet) qs.set("pack", rawSet);

  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(50, Math.max(1, params.limit ?? 12));

  if (qs.toString().length === 0) {
    return {
      gameSlug: "digimon",
      provider: "digimoncard",
      providerStatus: "ok",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
    };
  }

  const url = `https://digimoncard.io/api-public/search.php?${qs.toString()}`;
  const res = await fetchJsonWithTimeout<DigimonCard[]>(url, {}, "digimoncard");
  if (!res.ok || !Array.isArray(res.data)) {
    return {
      gameSlug: "digimon",
      provider: "digimoncard",
      providerStatus: res.status === 400 ? "ok" : "error",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
      message: res.status === 400 ? undefined : res.error,
    };
  }

  const rarityNeedle =
    params.rarity && params.rarity !== "all"
      ? params.rarity.trim().toLowerCase()
      : "";

  const filtered = res.data.filter((c) => {
    if (
      rarityNeedle &&
      !(c.cardrarity ?? "").toLowerCase().includes(rarityNeedle)
    ) {
      return false;
    }
    return true;
  });

  const totalCount = filtered.length;
  const start = (page - 1) * limit;
  const cards: CatalogCardResult[] = filtered
    .slice(start, start + limit)
    .map((c) => {
      const raw = c as DigimonCard & {
        id?: string;
        rarity?: string;
        set_name?: string | string[];
      };
      const cardNum = raw.cardnumber ?? raw.id ?? null;
      const setNameStr = Array.isArray(raw.set_name)
        ? raw.set_name[0] || "Digimon TCG"
        : raw.set_name || "Digimon TCG";
      const rarityVal = raw.cardrarity ?? raw.rarity ?? null;
      const imageUrl =
        raw.image_url ??
        (cardNum ? `https://images.digimoncard.io/images/cards/${cardNum}.jpg` : null);

      return {
        gameSlug: "digimon",
        externalProvider: "digimoncard",
        externalId: cardNum ?? raw.name,
        cardName: raw.name,
        setName: setNameStr,
        setCode: cardNum?.split("-")[0] ?? null,
        setSymbolUrl: null,
        cardNumber: cardNum,
        rarity: rarityVal,
        raritySymbol: null,
        language: "en",
        language_source: "provider_default",
        printing: "standard",
        finish: "normal",
        edition: null,
        imageUrl,
        marketValue: null,
        currency: null,
        priceSource: null,
        priceRetrievedAt: null,
        metadata: {
          availableFinishes: ["normal"],
          finishPrices: {},
          typeLine: raw.type ?? null,
        },
      };
    });

  return {
    gameSlug: "digimon",
    provider: "digimoncard",
    providerStatus: "ok",
    cards,
    totalCount,
    page,
    pageSize: limit,
    hasMore: start + cards.length < totalCount,
  };
}

interface LorcastCard {
  id: string;
  name: string;
  version?: string | null;
  collector_number?: string;
  rarity?: string;
  lang?: string;
  released_at?: string;
  illustrators?: string[];
  set?: { code?: string; name?: string };
  image_uris?: { digital?: { normal?: string; small?: string } };
  prices?: { usd?: string | null; usd_foil?: string | null };
}

async function searchLorcanaLorcast(
  params: CatalogSearchParams
): Promise<CatalogSearchResponse> {
  const parts: string[] = [];
  if (params.query.trim()) parts.push(params.query.trim());
  const rawSet = (params.setCode || params.setName || "").trim();
  if (rawSet && /^[a-z0-9]{1,6}$/i.test(rawSet)) {
    parts.push(`set:${rawSet}`);
  }
  if (params.rarity?.trim() && params.rarity !== "all") {
    parts.push(`rarity:${params.rarity.trim().toLowerCase().replace(/\s+/g, "_")}`);
  }
  if (params.cardNumber?.trim()) {
    const bare = params.cardNumber.trim().split("/")[0].replace(/^0+(?=\d)/, "");
    if (bare) parts.push(`number:${bare}`);
  }

  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(50, Math.max(1, params.limit ?? 12));

  if (parts.length === 0) {
    return {
      gameSlug: "lorcana",
      provider: "lorcast",
      providerStatus: "ok",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
    };
  }

  const url = `https://api.lorcast.com/v0/cards/search?q=${encodeURIComponent(parts.join(" "))}&unique=prints`;
  const res = await fetchJsonWithTimeout<{ results?: LorcastCard[] }>(
    url,
    {},
    "lorcast"
  );
  if (!res.ok || !Array.isArray(res.data?.results)) {
    return {
      gameSlug: "lorcana",
      provider: "lorcast",
      providerStatus: res.status === 404 ? "ok" : "error",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
      message: res.status === 404 ? undefined : (res.error || "Lorcast API unavailable."),
    };
  }

  const now = new Date().toISOString();
  const setNeedle = rawSet.toLowerCase();
  const filtered = res.data.results.filter((c) => {
    if (
      setNeedle &&
      !(c.set?.name ?? "").toLowerCase().includes(setNeedle) &&
      !(c.set?.code ?? "").toLowerCase().includes(setNeedle)
    ) {
      return false;
    }
    if (params.releaseYear && c.released_at) {
      const y = Number(c.released_at.slice(0, 4));
      if (y !== params.releaseYear) return false;
    }
    return true;
  });

  const totalCount = filtered.length;
  const start = (page - 1) * limit;
  const cards: CatalogCardResult[] = filtered
    .slice(start, start + limit)
    .map((c) => {
      const usd = c.prices?.usd ? Number(c.prices.usd) : null;
      const usdFoil = c.prices?.usd_foil ? Number(c.prices.usd_foil) : null;
      const rarityLower = (c.rarity ?? "").toLowerCase();
      const isFoilOnlyTier =
        (rarityLower === "enchanted" ||
          rarityLower === "epic" ||
          rarityLower === "iconic") &&
        usd === null;
      const availableFinishes = isFoilOnlyTier ? ["foil"] : ["non-foil", "foil"];
      const finishPrices: Record<string, number | null> = isFoilOnlyTier
        ? { foil: usdFoil !== null && !Number.isNaN(usdFoil) ? usdFoil : null }
        : {
            "non-foil": usd !== null && !Number.isNaN(usd) ? usd : null,
            foil: usdFoil !== null && !Number.isNaN(usdFoil) ? usdFoil : null,
          };
      const defaultFinish = isFoilOnlyTier ? "foil" : "non-foil";
      const finish =
        matchesFinishFilter(availableFinishes, defaultFinish, params.finish) ??
        defaultFinish;
      const marketValue =
        finishPrices[finish] ?? finishPrices["non-foil"] ?? finishPrices.foil ?? null;
      const fullName = c.version ? `${c.name} - ${c.version}` : c.name;
      const printing =
        rarityLower === "enchanted" ||
        rarityLower === "epic" ||
        rarityLower === "iconic"
          ? "alt_art"
          : rarityLower === "promo"
            ? "promo"
            : "standard";

      return {
        gameSlug: "lorcana",
        externalProvider: "lorcast",
        externalId: c.id,
        cardName: fullName,
        setName: c.set?.name ?? "Disney Lorcana",
        setCode: c.set?.code?.toUpperCase() ?? null,
        setSymbolUrl: null,
        cardNumber: c.collector_number ?? null,
        rarity: c.rarity ? c.rarity.replace(/_/g, " ") : null,
        raritySymbol: null,
        language: c.lang ?? "en",
        language_source: c.lang ? "provider_verified" : "provider_default",
        printing,
        finish,
        edition: null,
        imageUrl:
          c.image_uris?.digital?.normal ?? c.image_uris?.digital?.small ?? null,
        releaseYear: c.released_at ? Number(c.released_at.slice(0, 4)) || null : null,
        marketValue,
        currency: marketValue !== null ? "USD" : null,
        priceSource: marketValue !== null ? "Lorcast (TCGplayer)" : null,
        priceRetrievedAt: marketValue !== null ? now : null,
        metadata: {
          baseName: c.name,
          version: c.version ?? null,
          availableFinishes,
          finishPrices,
          artist: c.illustrators?.join(", ") ?? null,
        },
      };
    });

  return {
    gameSlug: "lorcana",
    provider: "lorcast",
    providerStatus: "ok",
    cards,
    totalCount,
    page,
    pageSize: limit,
    hasMore: start + cards.length < totalCount,
  };
}

/** Lorcast primary; TCGCSV category 71 fallback for set_number + card_number and pricing. */
async function searchLorcana(
  params: CatalogSearchParams
): Promise<CatalogSearchResponse> {
  const primary = await searchLorcanaLorcast(params);
  if (primary.providerStatus === "ok" && primary.cards.length > 0) {
    return primary;
  }
  const fallback = await searchTcgcsv({
    gameSlug: "lorcana",
    categoryIds: [71],
    search: params,
  });
  if (fallback.cards.length > 0) return fallback;
  return primary.providerStatus === "error" && fallback.providerStatus === "ok"
    ? primary
    : fallback;
}

interface SwuCard {
  Set: string;
  Number: string;
  Name: string;
  Subtitle?: string;
  Rarity?: string;
  VariantType?: string;
  Artist?: string;
  FrontArt?: string;
  MarketPrice?: string;
}

async function searchStarWarsUnlimited(
  params: CatalogSearchParams
): Promise<CatalogSearchResponse> {
  const parts: string[] = [];
  if (params.query.trim()) parts.push(params.query.trim());
  const rawSet = (params.setCode || params.setName || "").trim();
  if (rawSet && /^[a-z0-9]{2,5}$/i.test(rawSet)) {
    parts.push(`s:${rawSet.toLowerCase()}`);
  }
  if (params.rarity?.trim() && params.rarity !== "all") {
    parts.push(`r:${params.rarity.trim().toLowerCase()}`);
  }

  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(50, Math.max(1, params.limit ?? 12));

  if (parts.length === 0) {
    return {
      gameSlug: "star-wars-unlimited",
      provider: "swudb",
      providerStatus: "ok",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
    };
  }

  const url = `https://api.swu-db.com/cards/search?q=${encodeURIComponent(parts.join(" "))}`;
  const res = await fetchJsonWithTimeout<{ data?: SwuCard[] }>(url, {}, "swudb");
  if (!res.ok || !Array.isArray(res.data?.data)) {
    return {
      gameSlug: "star-wars-unlimited",
      provider: "swudb",
      providerStatus: res.status === 404 ? "ok" : "error",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
      message: res.status === 404 ? undefined : (res.error || "SWU-DB API unavailable."),
    };
  }

  const now = new Date().toISOString();
  const numNeedle = (params.cardNumber ?? "").trim().split("/")[0].replace(/^0+(?=\d)/, "");
  const filtered = res.data.data.filter((c) => {
    if (numNeedle && c.Number.replace(/^0+(?=\d)/, "") !== numNeedle) {
      return false;
    }
    return true;
  });

  const totalCount = filtered.length;
  const start = (page - 1) * limit;
  const cards: CatalogCardResult[] = filtered
    .slice(start, start + limit)
    .map((c) => {
      const price = c.MarketPrice ? Number(c.MarketPrice) : null;
      const marketValue = price !== null && !Number.isNaN(price) && price > 0 ? price : null;
      const variant = c.VariantType || "Normal";
      const finish = variant.toLowerCase().includes("foil") ? "foil" : "non-foil";
      const printing = variant.toLowerCase().includes("hyperspace")
        ? "borderless"
        : variant.toLowerCase().includes("showcase")
          ? "showcase"
          : "standard";

      return {
        gameSlug: "star-wars-unlimited",
        externalProvider: "swudb",
        externalId: `${c.Set}-${c.Number}-${variant}`,
        cardName: c.Subtitle ? `${c.Name} - ${c.Subtitle}` : c.Name,
        setName: c.Set,
        setCode: c.Set,
        setSymbolUrl: null,
        cardNumber: c.Number,
        rarity: c.Rarity ?? null,
        raritySymbol: null,
        language: "en",
        language_source: "provider_default",
        printing,
        finish,
        edition: null,
        imageUrl: c.FrontArt ?? null,
        marketValue,
        currency: marketValue !== null ? "USD" : null,
        priceSource: marketValue !== null ? "SWU-DB (Market)" : null,
        priceRetrievedAt: marketValue !== null ? now : null,
        metadata: {
          availableFinishes: [finish],
          finishPrices: { [finish]: marketValue },
          artist: c.Artist ?? null,
          variantType: variant,
        },
      };
    });

  return {
    gameSlug: "star-wars-unlimited",
    provider: "swudb",
    providerStatus: "ok",
    cards,
    totalCount,
    page,
    pageSize: limit,
    hasMore: start + cards.length < totalCount,
  };
}

// ============================================================================
// ONE PIECE — OPTCG API (https://optcgapi.com/documentation)
// ============================================================================

interface OptcgCard {
  card_name: string;
  set_name?: string;
  set_id?: string;
  card_set_id?: string;
  rarity?: string;
  card_color?: string;
  card_type?: string;
  card_image?: string;
  card_image_id?: string;
  market_price?: number | null;
  inventory_price?: number | null;
  date_scraped?: string;
}

async function searchOnePieceOptcg(
  params: CatalogSearchParams
): Promise<CatalogSearchResponse> {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(50, Math.max(1, params.limit ?? 12));

  const query = params.query.trim();
  const cardNum = (params.cardNumber ?? "").trim().toUpperCase();
  const rawSet = (params.setCode || params.setName || "").trim();

  if (!query && !cardNum && !rawSet) {
    return {
      gameSlug: "one-piece",
      provider: "optcg",
      providerStatus: "ok",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
    };
  }

  let res: { ok: boolean; status: number; data?: OptcgCard[]; error?: string };
  let usedNameFallback = false;

  async function fetchWithNameFallback(
    targetQs: URLSearchParams
  ): Promise<{ ok: boolean; status: number; data?: OptcgCard[]; error?: string }> {
    const initial = await fetchJsonWithTimeout<OptcgCard[]>(
      `https://optcgapi.com/api/sets/filtered/?${targetQs.toString()}`,
      {},
      "optcg"
    );
    if (initial.ok && Array.isArray(initial.data) && initial.data.length > 0) {
      return initial;
    }
    // OPTCG matches exact punctuation ("Monkey.D.Luffy"). Try the final name
    // token when Vision returns spaced punctuation ("Monkey D. Luffy").
    const tokens = query.split(/\s+/).filter(Boolean);
    if (!query || tokens.length < 2) return initial;
    const fallbackToken = tokens[tokens.length - 1].replace(/[^A-Za-z0-9-]/g, "");
    if (fallbackToken.length < 3) return initial;
    const fallbackQs = new URLSearchParams(targetQs);
    fallbackQs.set("card_name", fallbackToken);
    const retry = await fetchJsonWithTimeout<OptcgCard[]>(
      `https://optcgapi.com/api/sets/filtered/?${fallbackQs.toString()}`,
      {},
      "optcg"
    );
    if (retry.ok && Array.isArray(retry.data) && retry.data.length > 0) {
      usedNameFallback = true;
      return retry;
    }
    return initial;
  }

  // Direct card_set_id lookup (e.g. OP01-024, ST01-001, EB01-012, PRB01-001, P-001)
  if (/^(?:[A-Z]{2,4}\d{2}-\d{3}|P-\d{3})$/i.test(cardNum)) {
    res = await fetchJsonWithTimeout<OptcgCard[]>(
      `https://optcgapi.com/api/sets/card/${encodeURIComponent(cardNum)}/`,
      {},
      "optcg"
    );
    if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) {
      const qs = new URLSearchParams();
      if (query) qs.set("card_name", query);
      res = await fetchJsonWithTimeout<OptcgCard[]>(
        `https://optcgapi.com/api/sets/filtered/?${qs.toString()}`,
        {},
        "optcg"
      );
    }
  } else {
    const qs = new URLSearchParams();
    if (query) qs.set("card_name", query);
    if (rawSet && /^[A-Z]{2,4}-?\d{2}$/i.test(rawSet)) {
      const normalizedSet = rawSet.includes("-")
        ? rawSet.toUpperCase()
        : `${rawSet.slice(0, 2).toUpperCase()}-${rawSet.slice(2)}`;
      qs.set("set_id", normalizedSet);
    }
    if (params.rarity && params.rarity !== "all") {
      qs.set("rarity", params.rarity.trim().toUpperCase());
    }
    res = await fetchWithNameFallback(qs);
  }

  if (!res.ok || !Array.isArray(res.data)) {
    return {
      gameSlug: "one-piece",
      provider: "optcg",
      providerStatus: res.status === 404 ? "ok" : "error",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
      message:
        res.status === 404 ? undefined : res.error || "OPTCG API unavailable.",
    };
  }

  const numNeedle = cardNum.replace(/[^A-Z0-9-]/g, "");
  const setNeedle = rawSet.toLowerCase();
  const fullNameNeedle = query.toLowerCase().replace(/[^a-z0-9]/g, "");
  const nameMatches = usedNameFallback && fullNameNeedle
    ? res.data.filter((c) =>
        (c.card_name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").includes(fullNameNeedle)
      )
    : [];
  const baseResults = usedNameFallback
    ? nameMatches.length > 0
      ? nameMatches
      : res.data
    : res.data;
  const filtered = baseResults.filter((c) => {
    if (numNeedle && c.card_set_id) {
      const cid = c.card_set_id.toUpperCase();
      if (!cid.includes(numNeedle) && !numNeedle.includes(cid)) {
        return false;
      }
    }
    if (
      setNeedle &&
      !(c.set_name ?? "").toLowerCase().includes(setNeedle) &&
      !(c.set_id ?? "").toLowerCase().includes(setNeedle) &&
      !(c.card_set_id ?? "").toLowerCase().includes(setNeedle)
    ) {
      return false;
    }
    return true;
  });

  const now = new Date().toISOString();
  const totalCount = filtered.length;
  const start = (page - 1) * limit;
  const cards: CatalogCardResult[] = filtered
    .slice(start, start + limit)
    .map((c) => {
      const lowerName = (c.card_name ?? "").toLowerCase();
      const lowerImageId = (c.card_image_id ?? "").toLowerCase();
      const isManga = lowerName.includes("manga");
      const isParallel =
        isManga ||
        lowerName.includes("parallel") ||
        lowerName.includes("alternate art") ||
        lowerImageId.includes("_p");
      const isPromo =
        (c.card_set_id ?? "").toUpperCase().startsWith("P-") ||
        (c.rarity ?? "").toUpperCase() === "P" ||
        lowerName.includes("promo");
      const printing = isManga
        ? "manga_rare"
        : isParallel
          ? "parallel"
          : isPromo
            ? "promo"
            : "standard";
      const cleanName = (c.card_name || "Unknown One Piece Card")
        .replace(/\s*\(\d{3}\)\s*$/g, "")
        .replace(/\s*\((?:Parallel|Alternate Art|Manga)\)\s*$/gi, "")
        .trim();
      const marketValue =
        typeof c.market_price === "number" &&
        !Number.isNaN(c.market_price) &&
        c.market_price > 0
          ? c.market_price
          : null;
      const isFoilTier =
        isParallel ||
        ["SR", "SEC", "SP", "TR", "L"].includes((c.rarity || "").toUpperCase());

      return {
        gameSlug: "one-piece",
        externalProvider: "optcg",
        externalId: c.card_image_id || c.card_set_id || cleanName,
        cardName: cleanName,
        setName: c.set_name || c.set_id || "One Piece Card Game",
        setCode: c.set_id || c.card_set_id?.split("-")[0] || null,
        setSymbolUrl: null,
        cardNumber: c.card_set_id || null,
        rarity: c.rarity || null,
        raritySymbol: c.rarity || null,
        language: "en",
        language_source: "provider_default",
        printing,
        finish: isFoilTier ? "foil" : "non-foil",
        edition: null,
        imageUrl: c.card_image || null,
        marketValue,
        currency: marketValue !== null ? "USD" : null,
        priceSource: marketValue !== null ? "OPTCG API (Market)" : null,
        priceRetrievedAt: marketValue !== null ? (c.date_scraped || now) : null,
        metadata: {
          availableFinishes: isFoilTier ? ["foil"] : ["non-foil", "foil"],
          isParallel,
          isManga,
          rawCardName: c.card_name ?? null,
          cardColor: c.card_color ?? null,
          cardType: c.card_type ?? null,
        },
      };
    });

  return {
    gameSlug: "one-piece",
    provider: "optcg",
    providerStatus: "ok",
    cards,
    totalCount,
    page,
    pageSize: limit,
    hasMore: start + cards.length < totalCount,
  };
}

// ============================================================================
// RIFTBOUND — OpenRift API (https://openrift.app/developers)
// ============================================================================

interface OpenRiftPrinting {
  shortCode?: string;
  publicCode?: string;
  setId?: string;
  cardId?: string;
  rarity?: string;
  artVariant?: string;
  finish?: string;
  artist?: string;
  printedName?: string;
  printedYear?: number;
  language?: string;
  isSigned?: boolean;
  isOvernumbered?: boolean;
  images?: Array<{ imageId?: string }>;
}

interface OpenRiftCard {
  slug?: string;
  name?: string;
  types?: string[];
  domains?: string[];
  numberedSetSlugs?: string[];
}

interface OpenRiftSet {
  id?: string;
  slug?: string;
  code?: string;
  name?: string;
}

interface OpenRiftSearchResponse {
  total?: number;
  printingIds?: string[];
  printings?: Record<string, OpenRiftPrinting>;
  cards?: Record<string, OpenRiftCard>;
  sets?: Record<string, OpenRiftSet>;
}

async function searchRiftboundOpenRift(
  params: CatalogSearchParams
): Promise<CatalogSearchResponse> {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(50, Math.max(1, params.limit ?? 12));

  const queryParts: string[] = [];
  if (params.query.trim()) queryParts.push(params.query.trim());
  else if (params.cardNumber?.trim()) queryParts.push(params.cardNumber.trim());

  if (queryParts.length === 0) {
    return {
      gameSlug: "riftbound",
      provider: "openrift",
      providerStatus: "ok",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
    };
  }

  const url = `https://openrift.app/api/v1/search?q=${encodeURIComponent(queryParts.join(" "))}&limit=${Math.min(limit * 2, 40)}`;
  const res = await fetchJsonWithTimeout<OpenRiftSearchResponse>(
    url,
    {},
    "openrift"
  );

  if (!res.ok || !res.data) {
    return {
      gameSlug: "riftbound",
      provider: "openrift",
      providerStatus: res.status === 404 ? "ok" : "error",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
      message:
        res.status === 404 ? undefined : res.error || "OpenRift API unavailable.",
    };
  }

  const printingIds = res.data.printingIds ?? [];
  const printingsMap = res.data.printings ?? {};
  const cardsMap = res.data.cards ?? {};
  const setsMap = res.data.sets ?? {};

  const numNeedle = (params.cardNumber ?? "")
    .trim()
    .toLowerCase()
    .replace(/^0+(?=\d)/, "");
  const setNeedle = (params.setCode || params.setName || "")
    .trim()
    .toLowerCase();
  const langNeedle = (params.language ?? "").trim().toLowerCase();

  const resolved: CatalogCardResult[] = [];
  for (const pid of printingIds) {
    const p = printingsMap[pid];
    if (!p) continue;
    const c = p.cardId ? cardsMap[p.cardId] : undefined;
    const s = p.setId ? setsMap[p.setId] : undefined;

    const cardName = p.printedName || c?.name || "Unknown Riftbound Card";
    const setCode =
      s?.code?.toUpperCase() ||
      s?.slug?.toUpperCase() ||
      p.shortCode?.split("-")[0]?.toUpperCase() ||
      c?.numberedSetSlugs?.[0]?.toUpperCase() ||
      null;
    const setName = s?.name || setCode || "Riftbound";
    const cardNumber = p.publicCode || p.shortCode || null;
    const providerLanguage = (p.language || "").trim().toLowerCase();
    const language = providerLanguage || "en";
    const languageSource: "provider_verified" | "provider_default" =
      providerLanguage ? "provider_verified" : "provider_default";

    if (numNeedle && cardNumber) {
      const queryNorm = normalizeTcgcsvNumber(params.cardNumber);
      const candidateNorm = normalizeTcgcsvNumber(cardNumber);
      const queryBase = queryNorm.split("/")[0] ?? "";
      const candidateBase = candidateNorm.split("/")[0] ?? "";
      const matches = Boolean(
        (queryNorm && queryNorm === candidateNorm) ||
          (queryBase &&
            (candidateBase === queryBase || candidateNorm.startsWith(queryBase))) ||
          cardNumber.toLowerCase().includes(numNeedle)
      );
      if (!matches) continue;
    }
    if (
      setNeedle &&
      !setName.toLowerCase().includes(setNeedle) &&
      !(setCode ?? "").toLowerCase().includes(setNeedle)
    ) {
      continue;
    }
    if (langNeedle && langNeedle !== "all" && language !== langNeedle) {
      continue;
    }

    const imageId = p.images?.[0]?.imageId;
    const imageUrl = imageId
      ? `https://openrift.app/media/cards/${imageId}-400w.webp`
      : null;

    const printingTags = [
      p.artVariant && p.artVariant !== "normal" ? p.artVariant : null,
      p.isSigned ? "signed" : null,
      p.isOvernumbered ? "overnumbered" : null,
    ].filter(Boolean);

    const resolvedFinish = p.finish || "non-foil";
    const availableFinishes =
      p.finish && p.finish !== "non-foil"
        ? [resolvedFinish]
        : ["non-foil", "foil"];

    resolved.push({
      gameSlug: "riftbound",
      externalProvider: "openrift",
      externalId: pid,
      cardName,
      setName,
      setCode,
      setSymbolUrl: null,
      cardNumber,
      rarity: p.rarity ?? null,
      raritySymbol: null,
      language,
      language_source: languageSource,
      printing: printingTags.length > 0 ? printingTags.join(", ") : "standard",
      finish: resolvedFinish,
      edition: null,
      imageUrl,
      releaseYear: p.printedYear ?? null,
      marketValue: null,
      currency: null,
      priceSource: null,
      priceRetrievedAt: null,
      metadata: {
        availableFinishes,
        shortCode: p.shortCode ?? null,
        artVariant: p.artVariant ?? null,
        isSigned: Boolean(p.isSigned),
        isOvernumbered: Boolean(p.isOvernumbered),
        artist: p.artist ?? null,
        domains: c?.domains ?? [],
        types: c?.types ?? [],
      },
    });
  }

  const totalCount = resolved.length;
  const start = (page - 1) * limit;
  const paged = resolved.slice(start, start + limit);

  return {
    gameSlug: "riftbound",
    provider: "openrift",
    providerStatus: "ok",
    cards: paged,
    totalCount,
    page,
    pageSize: limit,
    hasMore: start + paged.length < totalCount,
  };
}

/** OpenRift primary; TCGCSV category 89 fallback preserves a / SP / * / overnumbered variants. */
async function searchRiftbound(
  params: CatalogSearchParams
): Promise<CatalogSearchResponse> {
  const primary = await searchRiftboundOpenRift(params);
  if (primary.providerStatus === "ok" && primary.cards.length > 0) {
    return primary;
  }
  const fallback = await searchTcgcsv({
    gameSlug: "riftbound",
    categoryIds: [89],
    search: params,
  });
  if (fallback.cards.length > 0) return fallback;
  return primary.providerStatus === "error" && fallback.providerStatus === "ok"
    ? primary
    : fallback;
}

/** Dragon Ball Super: TCGplayer categories 27 (Masters) and 80 (Fusion World). */
async function searchDragonBallSuper(
  params: CatalogSearchParams
): Promise<CatalogSearchResponse> {
  const prefix =
    extractTcgcsvSetPrefix(params.cardNumber) ??
    extractTcgcsvSetPrefix(params.setCode);
  const fusionHint =
    /fusion\s*world/i.test(params.setName ?? "") ||
    /^(?:FB|FS)/i.test(prefix ?? "");
  const mastersHint = /^(?:BT|SD|EX)/i.test(prefix ?? "");
  const categoryIds = fusionHint ? [80] : mastersHint ? [27] : [27, 80];
  return searchTcgcsv({
    gameSlug: "dragon-ball-super",
    categoryIds,
    search: params,
    subGameForCategory: (categoryId) =>
      categoryId === 80 ? "Fusion World" : categoryId === 27 ? "Masters" : null,
  });
}

// ============================================================================
// FLESH AND BLOOD — GoAgain API (https://api.goagain.dev/docs, MIT License)
// ============================================================================

interface GoAgainPrinting {
  unique_id: string;
  id?: string;
  set_id?: string;
  edition?: string;
  foiling?: string;
  rarity?: string;
  artists?: string[];
  art_variations?: string[];
  image_url?: string;
}

interface GoAgainCard {
  unique_id: string;
  name: string;
  color?: string;
  pitch?: string;
  types?: string[];
  printings?: GoAgainPrinting[];
}

const FAB_RARITY_MAP: Record<string, string> = {
  C: "Common",
  R: "Rare",
  S: "Super Rare",
  M: "Majestic",
  L: "Legendary",
  F: "Fabled",
  P: "Promo",
  T: "Token",
  V: "Marvel",
  B: "Basic",
};

const FAB_FOILING_MAP: Record<string, string> = {
  S: "non-foil",
  R: "rainbow-foil",
  C: "cold-foil",
  G: "gold-foil",
};

const FAB_EDITION_MAP: Record<string, string> = {
  A: "Alpha",
  F: "1st Edition",
  U: "Unlimited",
  N: "Normal",
};

async function searchFleshAndBloodGoAgain(
  params: CatalogSearchParams
): Promise<CatalogSearchResponse> {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(50, Math.max(1, params.limit ?? 12));

  const qs = new URLSearchParams();
  if (params.query.trim()) qs.set("name", params.query.trim());
  const rawSet = (params.setCode || params.setName || "").trim();
  if (rawSet && /^[A-Z0-9]{2,5}$/i.test(rawSet)) {
    qs.set("set", rawSet.toUpperCase());
  }
  qs.set("limit", "25");

  if (!params.query.trim() && !rawSet) {
    return {
      gameSlug: "flesh-and-blood",
      provider: "goagain",
      providerStatus: "ok",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
    };
  }

  const url = `https://api.goagain.dev/v1/cards?${qs.toString()}`;
  const res = await fetchJsonWithTimeout<{ data?: GoAgainCard[] }>(
    url,
    {},
    "goagain"
  );

  if (!res.ok || !Array.isArray(res.data?.data)) {
    return {
      gameSlug: "flesh-and-blood",
      provider: "goagain",
      providerStatus: res.status === 404 ? "ok" : "error",
      cards: [],
      totalCount: 0,
      page,
      pageSize: limit,
      hasMore: false,
      message:
        res.status === 404 ? undefined : res.error || "GoAgain API unavailable.",
    };
  }

  const numNeedle = (params.cardNumber ?? "").trim().toUpperCase();
  const setNeedle = rawSet.toUpperCase();
  const flattened: CatalogCardResult[] = [];

  for (const card of res.data.data) {
    const printings = card.printings ?? [];
    for (const p of printings) {
      if (
        numNeedle &&
        p.id &&
        !p.id.toUpperCase().includes(numNeedle) &&
        !numNeedle.includes(p.id.toUpperCase())
      ) {
        continue;
      }
      if (
        setNeedle &&
        p.set_id &&
        !p.set_id.toUpperCase().includes(setNeedle)
      ) {
        continue;
      }

      const rarityLabel = p.rarity ? (FAB_RARITY_MAP[p.rarity] ?? p.rarity) : null;
      const finishLabel = p.foiling
        ? (FAB_FOILING_MAP[p.foiling] ?? p.foiling)
        : "non-foil";
      const editionLabel = p.edition
        ? (FAB_EDITION_MAP[p.edition] ?? p.edition)
        : null;
      const artVar = (p.art_variations ?? []).join(", ");

      flattened.push({
        gameSlug: "flesh-and-blood",
        externalProvider: "goagain",
        externalId: p.unique_id || `${card.unique_id}-${p.id || "std"}`,
        cardName: card.color ? `${card.name} (${card.color})` : card.name,
        setName: p.set_id || "Flesh and Blood",
        setCode: p.set_id?.toUpperCase() || null,
        setSymbolUrl: null,
        cardNumber: p.id || null,
        rarity: rarityLabel,
        raritySymbol: p.rarity || null,
        language: "en",
        language_source: "provider_default",
        printing: artVar || "standard",
        finish: finishLabel,
        edition: editionLabel,
        imageUrl: p.image_url || null,
        marketValue: null,
        currency: null,
        priceSource: null,
        priceRetrievedAt: null,
        metadata: {
          englishName: card.name,
          pitch: card.pitch ?? null,
          color: card.color ?? null,
          types: card.types ?? [],
          artist: p.artists?.join(", ") ?? null,
        },
      });
    }
  }

  const totalCount = flattened.length;
  const start = (page - 1) * limit;
  const paged = flattened.slice(start, start + limit);

  return {
    gameSlug: "flesh-and-blood",
    provider: "goagain",
    providerStatus: "ok",
    cards: paged,
    totalCount,
    page,
    pageSize: limit,
    hasMore: start + paged.length < totalCount,
  };
}

const CATALOG_ADAPTERS: Record<
  SupportedGameSlug,
  ((params: CatalogSearchParams) => Promise<CatalogSearchResponse>) | null
> = {
  pokemon: searchPokemonTcg,
  mtg: searchScryfall,
  yugioh: searchYugioh,
  riftbound: searchRiftbound,
  lorcana: searchLorcana,
  "one-piece": searchOnePieceOptcg,
  naruto: null,
  "star-wars-unlimited": searchStarWarsUnlimited,
  "flesh-and-blood": searchFleshAndBloodGoAgain,
  digimon: searchDigimon,
  "dragon-ball-super": searchDragonBallSuper,
  sports: searchSportsCatalog,
};

export function hasCatalogAdapter(gameSlug: string): boolean {
  return Boolean(CATALOG_ADAPTERS[gameSlug as SupportedGameSlug]);
}

export async function searchCatalogByGame(
  params: CatalogSearchParams
): Promise<CatalogSearchResponse> {
  const providerInfo = FREE_CATALOG_PROVIDERS.find(
    (p) => p.gameSlug === params.gameSlug
  );
  if (providerInfo && !providerInfo.active) {
    return {
      gameSlug: params.gameSlug,
      provider: providerInfo.provider,
      providerStatus: "not_connected",
      cards: [],
      totalCount: 0,
      page: params.page ?? 1,
      pageSize: params.limit ?? 12,
      hasMore: false,
      message: `${providerInfo.displayName} is disabled for this commercial product: ${providerInfo.commercialNote}`,
    };
  }

  const key = makeCacheKey(params);
  const now = Date.now();
  const cached = searchCache.get(key);
  if (cached && cached.expiresAt > now) {
    return { ...cached.response, cached: true };
  }

  const existingInFlight = inFlightSearches.get(key);
  if (existingInFlight) {
    const shared = await existingInFlight;
    return { ...shared, cached: true };
  }

  const requestPromise = (async (): Promise<CatalogSearchResponse> => {
    const adapter =
      CATALOG_ADAPTERS[params.gameSlug as SupportedGameSlug] ?? null;
    if (!adapter) {
      const def = getGameDefinition(params.gameSlug);
      const label = def?.label ?? params.gameSlug;
      return {
        gameSlug: params.gameSlug,
        provider: "unconfigured_adapter",
        providerStatus: "not_connected",
        cards: [],
        totalCount: 0,
        page: params.page ?? 1,
        pageSize: params.limit ?? 12,
        hasMore: false,
        message: `unconfigured_adapter: Manual selection required - auto-catalog not yet enabled for ${label}.`,
      };
    }
    const response = await adapter(params);

    if (response.providerStatus === "ok") {
      if (searchCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = searchCache.keys().next().value;
        if (oldestKey) searchCache.delete(oldestKey);
      }
      searchCache.set(key, { response, expiresAt: Date.now() + CACHE_TTL_MS });
    }

    return response;
  })();

  inFlightSearches.set(key, requestPromise);
  try {
    return await requestPromise;
  } finally {
    inFlightSearches.delete(key);
  }
}
