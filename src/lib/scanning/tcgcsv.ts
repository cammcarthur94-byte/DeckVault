import type { CatalogCardResult, CatalogSearchResponse } from "@/lib/scanning/types";
import { normalizeGameRarity } from "@/lib/scanning/game-rarity";

/**
 * TCGCSV adapter for Disney Lorcana, Riftbound, and Dragon Ball Super.
 *
 * TCGCSV mirrors TCGplayer catalog data once per day. Responses are cached in
 * memory for 24 hours so scans do not re-request the same groups/prices.
 */

export interface TcgcsvGroup {
  groupId: number;
  name: string;
  abbreviation: string;
  publishedOn?: string | null;
  categoryId: number;
}

interface TcgcsvProduct {
  productId: number;
  name: string;
  cleanName?: string | null;
  imageUrl?: string | null;
  categoryId: number;
  groupId: number;
  extendedData?: Array<{ name?: string; value?: string }> | null;
}

interface TcgcsvPriceRow {
  productId: number;
  lowPrice?: number | null;
  midPrice?: number | null;
  highPrice?: number | null;
  marketPrice?: number | null;
  subTypeName?: string | null;
}

interface TcgcsvEnvelope<T> {
  success?: boolean;
  totalItems?: number;
  results?: T[];
}

export interface TcgcsvSearchParams {
  query: string;
  cardNumber?: string | null;
  setCode?: string | null;
  setName?: string | null;
  rarity?: string | null;
  finish?: string | null;
  language?: string | null;
  releaseYear?: number | null;
  page?: number;
  limit?: number;
}

const TCGCSV_BASE = "https://tcgcsv.com/tcgplayer";
const REQUEST_TIMEOUT_MS = 9000;
const TCGCSV_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const TCGCSV_MIN_GAP_MS = 150;
const MAX_GROUPS_PER_SEARCH = 4;

let nextTcgcsvSlot = 0;

const groupsCache = new Map<
  number,
  { groups: TcgcsvGroup[]; expiresAt: number }
>();
const groupBundleCache = new Map<
  string,
  {
    products: TcgcsvProduct[];
    pricesByProduct: Map<number, TcgcsvPriceRow[]>;
    expiresAt: number;
  }
>();

export function clearTcgcsvCacheForTests(): void {
  groupsCache.clear();
  groupBundleCache.clear();
  nextTcgcsvSlot = 0;
}

function catalogUserAgent(): string {
  const contact =
    process.env.CATALOG_CONTACT_EMAIL?.trim() || "support@deckledger.app";
  return `DeckLedger/1.0 (TCG catalog cache; contact: ${contact})`;
}

async function tcgcsvFetch<T>(url: string): Promise<{
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}> {
  const now = Date.now();
  const slot = Math.max(now, nextTcgcsvSlot);
  nextTcgcsvSlot = slot + TCGCSV_MIN_GAP_MS;
  if (slot > now) {
    await new Promise((resolve) => setTimeout(resolve, slot - now));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": catalogUserAgent(),
      },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as T;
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

async function getGroups(categoryId: number): Promise<TcgcsvGroup[]> {
  const cached = groupsCache.get(categoryId);
  if (cached && cached.expiresAt > Date.now()) return cached.groups;
  const res = await tcgcsvFetch<TcgcsvEnvelope<TcgcsvGroup>>(
    `${TCGCSV_BASE}/${categoryId}/groups`
  );
  if (!res.ok || !Array.isArray(res.data?.results)) return [];
  const groups = res.data.results;
  groupsCache.set(categoryId, {
    groups,
    expiresAt: Date.now() + TCGCSV_CACHE_TTL_MS,
  });
  return groups;
}

async function getGroupBundle(categoryId: number, groupId: number) {
  const key = `${categoryId}:${groupId}`;
  const cached = groupBundleCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached;

  const productsRes = await tcgcsvFetch<TcgcsvEnvelope<TcgcsvProduct>>(
    `${TCGCSV_BASE}/${categoryId}/${groupId}/products`
  );
  const products =
    productsRes.ok && Array.isArray(productsRes.data?.results)
      ? productsRes.data.results
      : [];

  const pricesRes = await tcgcsvFetch<TcgcsvEnvelope<TcgcsvPriceRow>>(
    `${TCGCSV_BASE}/${categoryId}/${groupId}/prices`
  );
  const pricesByProduct = new Map<number, TcgcsvPriceRow[]>();
  if (pricesRes.ok && Array.isArray(pricesRes.data?.results)) {
    for (const row of pricesRes.data.results) {
      const list = pricesByProduct.get(row.productId) ?? [];
      list.push(row);
      pricesByProduct.set(row.productId, list);
    }
  }

  const bundle = {
    products,
    pricesByProduct,
    expiresAt: Date.now() + TCGCSV_CACHE_TTL_MS,
  };
  if (products.length > 0) groupBundleCache.set(key, bundle);
  return bundle;
}

function norm(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function compact(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase().replace(/[^a-z0-9/*]+/g, "");
}

/** Normalizes collector numbers so OGN 042/298 == ogn-0042/298. */
export function normalizeTcgcsvNumber(value: string | null | undefined): string {
  const raw = (value ?? "").trim().toLowerCase().replace(/#/g, "");
  if (!raw) return "";
  return raw
    .split("/")
    .map((part) =>
      part
        .replace(/[^a-z0-9*]+/g, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((token) =>
          token.replace(/\d+/g, (digits) => digits.replace(/^0+(?=\d)/, ""))
        )
        .join("")
    )
    .join("/");
}

function groupMatches(
  group: TcgcsvGroup,
  params: TcgcsvSearchParams,
  numberPrefix: string | null
): boolean {
  const setCode = compact(params.setCode);
  const setName = norm(params.setName);
  const abbr = compact(group.abbreviation);
  const abbrNorm = norm(group.abbreviation);
  const groupName = norm(group.name);

  if (setCode) {
    if (abbr === setCode || norm(setCode) === abbrNorm) return true;
    // Handle prefixes like "DBS-BT24" vs group abbreviation "BT24".
    if (abbr && (setCode.endsWith(abbr) || abbr.endsWith(setCode))) return true;
    if (groupName === norm(setCode)) return true;
  }
  if (numberPrefix && abbr && (abbr === numberPrefix || abbr.endsWith(numberPrefix))) {
    return true;
  }
  if (setName) {
    if (groupName === setName || abbrNorm === setName) return true;
    if (groupName.includes(setName) || setName.includes(groupName)) {
      return groupName.length >= 3 && setName.length >= 3;
    }
  }
  return false;
}

/** Extracts a set prefix from identifiers like BT24-001, FB01-001, OGN 042/298. */
export function extractTcgcsvSetPrefix(
  cardNumber: string | null | undefined
): string | null {
  const raw = (cardNumber ?? "").trim();
  if (!raw) return null;
  const dbs = raw.match(/^(BT|SD|EX|FB|FS)\d{1,2}/i);
  if (dbs) return dbs[0].toUpperCase();
  const rift = raw.match(/^(OGN|SFD|UNL|VEN|RAD|LGC|OGS|PG2)\b/i);
  if (rift) return rift[1].toUpperCase();
  return null;
}

function resolveTargetGroups(
  groups: TcgcsvGroup[],
  params: TcgcsvSearchParams
): TcgcsvGroup[] {
  const prefix = extractTcgcsvSetPrefix(params.cardNumber);
  const matched = groups.filter((g) => groupMatches(g, params, prefix));
  if (matched.length > 0) return matched.slice(0, MAX_GROUPS_PER_SEARCH);
  // If no set hints were supplied, scan the newest few groups. This supports
  // name/number-only fallback without requesting every historical set.
  if (!params.setCode && !params.setName && !prefix) {
    return [...groups]
      .sort((a, b) => (b.publishedOn ?? "").localeCompare(a.publishedOn ?? ""))
      .slice(0, MAX_GROUPS_PER_SEARCH);
  }
  return [];
}

function flattenExtendedData(
  product: TcgcsvProduct
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const entry of product.extendedData ?? []) {
    if (!entry?.name || entry.value === undefined || entry.value === null) continue;
    map[entry.name] = String(entry.value).trim();
  }
  return map;
}

function subtypeToFinish(subTypeName: string | null | undefined): string {
  const raw = (subTypeName ?? "").trim();
  const lower = raw.toLowerCase();
  if (!raw || lower === "normal" || lower === "nonfoil" || lower === "non-foil") {
    return "non-foil";
  }
  if (lower.includes("reverse")) return "reverseHolofoil";
  if (lower.includes("etched")) return "etched";
  if (lower.includes("foil") || lower.includes("holo")) return "foil";
  return raw;
}

function pickFinish(
  availableFinishes: string[],
  requested: string | null | undefined
): string {
  const fallback = availableFinishes[0] ?? "non-foil";
  if (!requested || requested === "all") return fallback;
  const target = requested.trim().toLowerCase().replace(/[\s_-]+/g, "");
  for (const fin of availableFinishes) {
    const normalized = fin.toLowerCase().replace(/[\s_-]+/g, "");
    if (normalized === target) return fin;
    if (
      (target === "foil" || target === "holo" || target === "holofoil") &&
      (normalized === "foil" || normalized === "holofoil")
    ) {
      return fin;
    }
    if (target === "nonfoil" && normalized === "nonfoil") return fin;
    if (target === "reverseholofoil" && normalized.includes("reverse")) return fin;
  }
  return fallback;
}

function buildPricingRows(rows: TcgcsvPriceRow[]): {
  availableFinishes: string[];
  finishPrices: Record<string, number | null>;
} {
  const finishPrices: Record<string, number | null> = {};
  const availableFinishes: string[] = [];
  for (const row of rows) {
    const fin = subtypeToFinish(row.subTypeName);
    if (!availableFinishes.includes(fin)) availableFinishes.push(fin);
    const value =
      row.marketPrice ?? row.midPrice ?? row.lowPrice ?? null;
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      if (finishPrices[fin] == null) finishPrices[fin] = Number(value.toFixed(2));
    } else if (!(fin in finishPrices)) {
      finishPrices[fin] = null;
    }
  }
  if (availableFinishes.length === 0) availableFinishes.push("non-foil");
  return { availableFinishes, finishPrices };
}

function riftboundVariant(number: string): string | null {
  const withoutDenominator = number.replace(/\/\s*\d+\s*$/, "");
  const suffix = withoutDenominator.match(/(SP|[A-Za-z]|\*)$/)?.[1] ?? null;
  const fraction = number.match(/(\d+)\s*\/\s*(\d+)/);
  const overnumbered = Boolean(
    fraction && Number(fraction[1]) > Number(fraction[2])
  );
  if (suffix === "*") return "Signature Overnumbered";
  if (suffix?.toLowerCase() === "a") return "Alternate Art";
  if (suffix?.toUpperCase() === "SP") return "Special Art";
  if (overnumbered) return "Overnumbered";
  return null;
}

const RIFTBOUND_PRINTING_TAGS: Record<string, string> = {
  "Alternate Art": "alternate_art",
  Overnumbered: "overnumbered",
  "Signature Overnumbered": "signed",
  "Special Art": "special_art",
};

function mapRarity(
  gameSlug: "lorcana" | "riftbound" | "dragon-ball-super",
  rawRarity: string | null,
  variant: string | null
): string | null {
  if (variant) return variant;
  if (!rawRarity || /^none$/i.test(rawRarity)) return null;
  return normalizeGameRarity(gameSlug, rawRarity) ?? rawRarity;
}

function toCardResult(params: {
  gameSlug: "lorcana" | "riftbound" | "dragon-ball-super";
  categoryId: number;
  group: TcgcsvGroup;
  product: TcgcsvProduct;
  prices: TcgcsvPriceRow[];
  search: TcgcsvSearchParams;
  subGame?: string | null;
}): CatalogCardResult {
  const { gameSlug, categoryId, group, product, prices, search } = params;
  const ext = flattenExtendedData(product);
  const rawNumber = ext.Number || ext.number || "";
  const groupAbbr = (group.abbreviation || "").trim();
  let setCode = groupAbbr.toUpperCase() || null;
  let cardNumber = rawNumber || null;

  if (gameSlug === "riftbound" && rawNumber) {
    const prefix = groupAbbr.toUpperCase();
    const alreadyPrefixed = new RegExp(`^${prefix}[\\s-]`, "i").test(rawNumber);
    cardNumber = alreadyPrefixed ? rawNumber : `${prefix} ${rawNumber}`.trim();
    setCode = prefix;
  } else if (gameSlug === "dragon-ball-super" && rawNumber) {
    const prefix = rawNumber.split("-")[0]?.toUpperCase() || groupAbbr.toUpperCase();
    setCode = prefix || null;
  }

  const pricing = buildPricingRows(prices);
  const finish = pickFinish(pricing.availableFinishes, search.finish);
  const marketValue = pricing.finishPrices[finish] ?? null;
  const releaseYear = group.publishedOn
    ? Number(group.publishedOn.slice(0, 4)) || null
    : null;
  const rawRarity = ext.Rarity ?? ext.rarity ?? null;
  const riftVariant =
    gameSlug === "riftbound" && rawNumber ? riftboundVariant(rawNumber) : null;
  const rarity = mapRarity(gameSlug, rawRarity, riftVariant);
  const now = new Date().toISOString();
  const subGame =
    params.subGame ??
    (gameSlug === "dragon-ball-super"
      ? /^(?:FB|FS)/i.test(setCode ?? "")
        ? "Fusion World"
        : /^(?:BT|SD|EX)/i.test(setCode ?? "")
          ? "Masters"
          : null
      : null);

  return {
    gameSlug,
    externalProvider: "tcgcsv",
    externalId: `${categoryId}:${group.groupId}:${product.productId}`,
    cardName: product.name,
    setName: group.name || "Unknown Set",
    setCode,
    setSymbolUrl: null,
    cardNumber,
    rarity,
    raritySymbol: rawRarity,
    language: (search.language && search.language !== "all"
      ? search.language
      : "en"
    ).toLowerCase(),
    language_source: "provider_default",
    printing: (riftVariant && RIFTBOUND_PRINTING_TAGS[riftVariant]) || "standard",
    finish,
    edition: null,
    imageUrl: product.imageUrl ?? null,
    releaseYear,
    marketValue,
    currency: marketValue !== null ? "USD" : null,
    priceSource: marketValue !== null ? "TCGCSV (TCGplayer)" : null,
    priceRetrievedAt: marketValue !== null ? now : null,
    metadata: {
      availableFinishes: pricing.availableFinishes,
      finishPrices: pricing.finishPrices,
      tcgplayerProductId: product.productId,
      tcgcsvCategoryId: categoryId,
      tcgcsvGroupId: group.groupId,
      tcgcsvGroupName: group.name,
      rawNumber,
      rawRarity,
      subGame,
      character: ext.Character ?? null,
      cardType: ext.CardType ?? ext["Card Type"] ?? null,
      color: ext.Color ?? ext.InkType ?? null,
      domain: ext.Domain ?? null,
    },
  };
}

function tokenOverlap(a: string, b: string): number {
  const ta = new Set(norm(a).split(" ").filter(Boolean));
  const tb = new Set(norm(b).split(" ").filter(Boolean));
  if (ta.size === 0 || tb.size === 0) return 0;
  let hits = 0;
  for (const t of ta) if (tb.has(t)) hits += 1;
  return hits / Math.max(ta.size, tb.size);
}

function numberMatches(
  gameSlug: "lorcana" | "riftbound" | "dragon-ball-super",
  cardNumber: string | null,
  queryNumber: string | null
): boolean {
  if (!cardNumber || !queryNumber) return false;
  const a = normalizeTcgcsvNumber(cardNumber);
  const b = normalizeTcgcsvNumber(queryNumber);
  if (!a || !b) return false;
  if (a === b) return true;
  if (gameSlug === "riftbound") {
    const stripSet = (v: string) =>
      v.replace(/^[a-z]{2,4}(?=\d)/i, "");
    return stripSet(a) === stripSet(b);
  }
  return compact(a) === compact(b);
}

export async function searchTcgcsv(params: {
  gameSlug: "lorcana" | "riftbound" | "dragon-ball-super";
  categoryIds: number[];
  search: TcgcsvSearchParams;
  subGameForCategory?: (categoryId: number) => string | null;
}): Promise<CatalogSearchResponse> {
  const { gameSlug, categoryIds, search } = params;
  const page = Math.max(1, search.page ?? 1);
  const limit = Math.min(50, Math.max(1, search.limit ?? 12));
  const empty = (
    providerStatus: CatalogSearchResponse["providerStatus"],
    message?: string
  ): CatalogSearchResponse => ({
    gameSlug,
    provider: "tcgcsv",
    providerStatus,
    cards: [],
    totalCount: 0,
    page,
    pageSize: limit,
    hasMore: false,
    ...(message ? { message } : {}),
  });

  if (categoryIds.length === 0) {
    return empty("ok");
  }

  const groupsByCategory = await Promise.all(
    categoryIds.map(async (categoryId) => ({
      categoryId,
      groups: await getGroups(categoryId),
    }))
  );

  const allGroupsEmpty = groupsByCategory.every((g) => g.groups.length === 0);
  if (allGroupsEmpty) {
    return empty("error", "TCGCSV category data is unavailable.");
  }

  const queryNumber = search.cardNumber?.trim() || null;
  const queryName = search.query.trim();
  const rarityNeedle =
    search.rarity && search.rarity !== "all"
      ? search.rarity.trim().toLowerCase()
      : "";

  const matchedCards: CatalogCardResult[] = [];

  for (const { categoryId, groups } of groupsByCategory) {
    const targetGroups = resolveTargetGroups(groups, search);
    for (const group of targetGroups) {
      const bundle = await getGroupBundle(categoryId, group.groupId);
      const groupCards = bundle.products
        .filter((p) => {
          const ext = flattenExtendedData(p);
          return Boolean(ext.Number && p.name);
        })
        .map((p) =>
          toCardResult({
            gameSlug,
            categoryId,
            group,
            product: p,
            prices: bundle.pricesByProduct.get(p.productId) ?? [],
            search,
            subGame: params.subGameForCategory?.(categoryId) ?? null,
          })
        );

      // Collector number/SET-### match takes priority over name/set fuzzy text.
      let shortlisted = queryNumber
        ? groupCards.filter((c) =>
            numberMatches(gameSlug, c.cardNumber, queryNumber)
          )
        : [];

      if (shortlisted.length === 0 && queryName) {
        shortlisted = groupCards.filter((c) => {
          const nameScore = Math.max(
            tokenOverlap(queryName, c.cardName),
            norm(c.cardName).includes(norm(queryName)) ||
              norm(queryName).includes(norm(c.cardName))
              ? 0.9
              : 0
          );
          return nameScore >= 0.45;
        });
      } else if (shortlisted.length === 0 && !queryName && !queryNumber) {
        shortlisted = groupCards;
      }

      if (rarityNeedle) {
        const filtered = shortlisted.filter((c) =>
          (c.rarity ?? "").toLowerCase().includes(rarityNeedle)
        );
        if (filtered.length > 0) shortlisted = filtered;
      }

      if (search.releaseYear) {
        const filtered = shortlisted.filter(
          (c) => !c.releaseYear || Math.abs(c.releaseYear - search.releaseYear!) <= 1
        );
        if (filtered.length > 0) shortlisted = filtered;
      }

      matchedCards.push(...shortlisted);
      if (matchedCards.length >= limit * 3) break;
    }
    if (matchedCards.length >= limit * 3) break;
  }

  // Exact number hits first, then stable catalog order.
  if (queryNumber) {
    matchedCards.sort((a, b) => {
      const aExact = numberMatches(gameSlug, a.cardNumber, queryNumber) ? 0 : 1;
      const bExact = numberMatches(gameSlug, b.cardNumber, queryNumber) ? 0 : 1;
      return aExact - bExact;
    });
  }

  const deduped: CatalogCardResult[] = [];
  const seen = new Set<string>();
  for (const c of matchedCards) {
    const key = `${c.externalId}:${c.finish ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(c);
  }

  const totalCount = deduped.length;
  const start = (page - 1) * limit;
  const cards = deduped.slice(start, start + limit);
  return {
    gameSlug,
    provider: "tcgcsv",
    providerStatus: "ok",
    cards,
    totalCount,
    page,
    pageSize: limit,
    hasMore: start + cards.length < totalCount,
  };
}
