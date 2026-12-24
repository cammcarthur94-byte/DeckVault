import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FREE_CATALOG_PROVIDERS,
  searchCatalogByGame,
} from "@/lib/scanning/catalog-adapters";
import { clearTcgcsvCacheForTests } from "@/lib/scanning/tcgcsv";
import { clearSportsCatalogCachesForTests } from "@/lib/scanning/sports-catalog";

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const ENV_KEYS = [
  "CARDSIGHT_API_KEY",
  "CARD_SIGHT_API_KEY",
  "SPORTSCARDSPRO_API_TOKEN",
  "SPORTS_CARDS_PRO_API_TOKEN",
  "SPORTSCARDSPRO_TOKEN",
  "EBAY_CLIENT_ID",
  "EBAY_CLIENT_SECRET",
  "EBAY_ENV",
] as const;

const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string>> = {};

function clearSportsEnv() {
  for (const key of ENV_KEYS) {
    delete process.env[key];
  }
}

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
  }
  clearSportsEnv();
  clearTcgcsvCacheForTests();
  clearSportsCatalogCachesForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  clearTcgcsvCacheForTests();
  clearSportsCatalogCachesForTests();
});

describe("remaining catalog adapters", () => {
  it("registers Lorcana, Riftbound, Dragon Ball Super, and Sports providers as active", () => {
    for (const slug of ["lorcana", "riftbound", "dragon-ball-super", "sports"]) {
      const provider = FREE_CATALOG_PROVIDERS.find((p) => p.gameSlug === slug);
      expect(provider?.active).toBe(true);
      expect(provider?.cacheTtlHours).toBeGreaterThanOrEqual(24);
    }
  });

  it("resolves Lorcana set_number + card_number through TCGCSV when Lorcast has no match", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes("api.lorcast.com")) {
        return jsonResponse({ results: [] });
      }
      if (url === "https://tcgcsv.com/tcgplayer/71/groups") {
        return jsonResponse({
          success: true,
          results: [
            {
              groupId: 30001,
              name: "Shimmering Skies",
              abbreviation: "5",
              publishedOn: "2024-08-09T00:00:00",
              categoryId: 71,
            },
          ],
        });
      }
      if (url === "https://tcgcsv.com/tcgplayer/71/30001/products") {
        return jsonResponse({
          success: true,
          results: [
            {
              productId: 7001,
              name: "Elsa - Spirit of Winter",
              imageUrl: "https://img.example/elsa.jpg",
              categoryId: 71,
              groupId: 30001,
              extendedData: [
                { name: "Number", value: "207/204" },
                { name: "Rarity", value: "Enchanted" },
              ],
            },
            {
              productId: 7003,
              name: "Shimmering Skies Booster Box",
              categoryId: 71,
              groupId: 30001,
              extendedData: [{ name: "Rarity", value: "None" }],
            },
            {
              productId: 7002,
              name: "Elsa - Snow Queen",
              categoryId: 71,
              groupId: 30001,
              extendedData: [
                { name: "Number", value: "038/204" },
                { name: "Rarity", value: "Legendary" },
              ],
            },
          ],
        });
      }
      if (url === "https://tcgcsv.com/tcgplayer/71/30001/prices") {
        return jsonResponse({
          success: true,
          results: [
            {
              productId: 7001,
              subTypeName: "Cold Foil",
              marketPrice: 515.5,
              midPrice: 520,
              lowPrice: 480,
            },
            {
              productId: 7002,
              subTypeName: "Normal",
              marketPrice: 0.25,
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await searchCatalogByGame({
      gameSlug: "lorcana",
      query: "Elsa",
      cardNumber: "207/204",
      setCode: "5",
      limit: 5,
    });

    expect(res.providerStatus).toBe("ok");
    expect(res.provider).toBe("tcgcsv");
    expect(res.cards[0]).toMatchObject({
      gameSlug: "lorcana",
      cardName: "Elsa - Spirit of Winter",
      setName: "Shimmering Skies",
      setCode: "5",
      cardNumber: "207/204",
      rarity: "Enchanted",
      finish: "foil",
      marketValue: 515.5,
      priceSource: "TCGCSV (TCGplayer)",
    });
    expect(res.cards.some((c) => c.cardName.includes("Booster Box"))).toBe(false);
  });

  it("maps Riftbound collector suffixes a, *, SP, and overnumbered cards cleanly via TCGCSV", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes("openrift.app")) {
        return jsonResponse({
          total: 0,
          printingIds: [],
          printings: {},
          cards: {},
          sets: {},
        });
      }
      if (url === "https://tcgcsv.com/tcgplayer/89/groups") {
        return jsonResponse({
          success: true,
          results: [
            {
              groupId: 24344,
              name: "Origins",
              abbreviation: "OGN",
              publishedOn: "2025-10-31T00:00:00",
              categoryId: 89,
            },
          ],
        });
      }
      if (url === "https://tcgcsv.com/tcgplayer/89/24344/products") {
        const makeProduct = (
          productId: number,
          number: string,
          rarity = "Rare"
        ) => ({
          productId,
          name: "Jinx",
          imageUrl: `https://img.example/${productId}.jpg`,
          categoryId: 89,
          groupId: 24344,
          extendedData: [
            { name: "Number", value: number },
            { name: "Rarity", value: rarity },
          ],
        });
        return jsonResponse({
          success: true,
          results: [
            makeProduct(8001, "042/298"),
            makeProduct(8002, "042a/298"),
            makeProduct(8003, "042SP/298"),
            makeProduct(8004, "042*/298"),
            makeProduct(8005, "301/298"),
          ],
        });
      }
      if (url === "https://tcgcsv.com/tcgplayer/89/24344/prices") {
        return jsonResponse({
          success: true,
          results: [
            { productId: 8001, subTypeName: "Normal", marketPrice: 1.5 },
            { productId: 8002, subTypeName: "Foil", marketPrice: 12.0 },
            { productId: 8003, subTypeName: "Foil", marketPrice: 20.0 },
            { productId: 8004, subTypeName: "Foil", marketPrice: 50.0 },
            { productId: 8005, subTypeName: "Foil", marketPrice: 30.0 },
          ],
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const alternate = await searchCatalogByGame({
      gameSlug: "riftbound",
      query: "Jinx",
      cardNumber: "OGN 042a/298",
      setCode: "OGN",
      limit: 5,
    });
    expect(alternate.provider).toBe("tcgcsv");
    expect(alternate.cards[0]).toMatchObject({
      cardNumber: "OGN 042a/298",
      setCode: "OGN",
      rarity: "Alternate Art",
      finish: "foil",
      marketValue: 12.0,
    });

    const special = await searchCatalogByGame({
      gameSlug: "riftbound",
      query: "Jinx",
      cardNumber: "OGN 042SP/298",
      setCode: "OGN",
      limit: 5,
    });
    expect(special.cards[0]?.rarity).toBe("Special Art");

    const signature = await searchCatalogByGame({
      gameSlug: "riftbound",
      query: "Jinx",
      cardNumber: "OGN 042*/298",
      setCode: "OGN",
      limit: 5,
    });
    expect(signature.cards[0]?.rarity).toBe("Signature Overnumbered");

    const overnumbered = await searchCatalogByGame({
      gameSlug: "riftbound",
      query: "Jinx",
      cardNumber: "OGN 301/298",
      setCode: "OGN",
      limit: 5,
    });
    expect(overnumbered.cards[0]).toMatchObject({
      cardNumber: "OGN 301/298",
      rarity: "Overnumbered",
    });
  });

  it("matches Dragon Ball Super SET-### IDs first for Masters and Fusion World", async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === "https://tcgcsv.com/tcgplayer/27/groups") {
        return jsonResponse({
          success: true,
          results: [
            {
              groupId: 9001,
              name: "Chromatic Ascension",
              abbreviation: "BT24",
              publishedOn: "2025-11-01T00:00:00",
              categoryId: 27,
            },
          ],
        });
      }
      if (url === "https://tcgcsv.com/tcgplayer/80/groups") {
        return jsonResponse({
          success: true,
          results: [
            {
              groupId: 9002,
              name: "Awakened Pulse",
              abbreviation: "FB01",
              publishedOn: "2024-02-16T00:00:00",
              categoryId: 80,
            },
          ],
        });
      }
      if (url === "https://tcgcsv.com/tcgplayer/27/9001/products") {
        return jsonResponse({
          success: true,
          results: [
            {
              productId: 9101,
              name: "Son Goku",
              imageUrl: "https://img.example/bt24-001.jpg",
              categoryId: 27,
              groupId: 9001,
              extendedData: [
                { name: "Number", value: "BT24-001" },
                { name: "Rarity", value: "SR" },
              ],
            },
            {
              productId: 9102,
              name: "Vegeta",
              categoryId: 27,
              groupId: 9001,
              extendedData: [
                { name: "Number", value: "BT24-002" },
                { name: "Rarity", value: "R" },
              ],
            },
          ],
        });
      }
      if (url === "https://tcgcsv.com/tcgplayer/27/9001/prices") {
        return jsonResponse({
          success: true,
          results: [
            { productId: 9101, subTypeName: "Normal", marketPrice: 4.25 },
            { productId: 9102, subTypeName: "Normal", marketPrice: 0.5 },
          ],
        });
      }
      if (url === "https://tcgcsv.com/tcgplayer/80/9002/products") {
        return jsonResponse({
          success: true,
          results: [
            {
              productId: 9201,
              name: "Son Goku",
              imageUrl: "https://img.example/fb01-001.jpg",
              categoryId: 80,
              groupId: 9002,
              extendedData: [
                { name: "Number", value: "FB01-001" },
                { name: "Rarity", value: "SPR" },
              ],
            },
          ],
        });
      }
      if (url === "https://tcgcsv.com/tcgplayer/80/9002/prices") {
        return jsonResponse({
          success: true,
          results: [{ productId: 9201, subTypeName: "Foil", marketPrice: 9.75 }],
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const masters = await searchCatalogByGame({
      gameSlug: "dragon-ball-super",
      query: "Wrong Name",
      cardNumber: "BT24-001",
      setCode: "BT24",
      limit: 5,
    });
    expect(masters.providerStatus).toBe("ok");
    expect(masters.provider).toBe("tcgcsv");
    expect(masters.cards[0]).toMatchObject({
      cardName: "Son Goku",
      cardNumber: "BT24-001",
      setCode: "BT24",
      rarity: "Super Rare",
      finish: "non-foil",
      marketValue: 4.25,
    });
    expect(masters.cards[0]?.metadata).toMatchObject({ subGame: "Masters" });

    const fusion = await searchCatalogByGame({
      gameSlug: "dragon-ball-super",
      query: "Son Goku",
      cardNumber: "FB01-001",
      setCode: "FB01",
      limit: 5,
    });
    expect(fusion.provider).toBe("tcgcsv");
    expect(fusion.cards[0]).toMatchObject({
      cardName: "Son Goku",
      cardNumber: "FB01-001",
      setCode: "FB01",
      rarity: "Special Rare",
      finish: "foil",
      marketValue: 9.75,
    });
    expect(fusion.cards[0]?.metadata).toMatchObject({ subGame: "Fusion World" });
    expect(
      requestedUrls.some((url) => url.includes("/27/") && url.includes("groups"))
    ).toBe(true);
    expect(
      requestedUrls.some((url) => url.includes("/80/") && url.includes("groups"))
    ).toBe(true);
  });

  it("queries CardSight AI for sports cards and marks exact catalog IDs", async () => {
    process.env.CARDSIGHT_API_KEY = "cardsight-test-key";
    let capturedUrl = "";
    let capturedKey: string | null = null;
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      capturedUrl = url;
      capturedKey = new Headers(init?.headers).get("X-API-Key");
      return jsonResponse({
        total_count: 1,
        cards: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            number: "57",
            name: "Michael Jordan",
            setName: "Base Set",
            releaseName: "1986 Fleer Basketball",
            releaseYear: "1986",
            attributes: ["RC"],
            parallels: [{ name: "Red" }],
            fields: [{ key: "Rarity", value: "Base" }],
          },
        ],
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await searchCatalogByGame({
      gameSlug: "sports",
      query: "Michael Jordan",
      playerName: "Michael Jordan",
      cardNumber: "57",
      brand: "Fleer",
      setName: "Base Set",
      releaseYear: 1986,
      parallelColor: "Red",
      limit: 10,
    });

    expect(res.providerStatus).toBe("ok");
    expect(res.provider).toBe("cardsight");
    expect(capturedKey).toBe("cardsight-test-key");
    const parsed = new URL(capturedUrl);
    expect(parsed.origin + parsed.pathname).toBe(
      "https://api.cardsight.ai/v1/catalog/cards"
    );
    expect(parsed.searchParams.get("name")).toBe("Michael Jordan");
    expect(parsed.searchParams.get("number")).toBe("57");
    expect(parsed.searchParams.get("year")).toBe("1986");
    expect(parsed.searchParams.get("manufacturer")).toBe("Fleer");
    expect(res.cards).toHaveLength(1);
    expect(res.cards[0]).toMatchObject({
      gameSlug: "sports",
      externalProvider: "cardsight",
      cardName: "Michael Jordan",
      cardNumber: "57",
      releaseYear: 1986,
      finish: "Parallel (Red)",
    });
    expect(res.cards[0]?.metadata).toMatchObject({
      exactCatalogId: true,
      playerName: "Michael Jordan",
      brand: "Fleer",
      year: 1986,
      parallelColor: "Red",
    });
  });

  it("returns at most 3 sports candidates with exactCatalogId=false when no exact card matches", async () => {
    process.env.CARDSIGHT_API_KEY = "cardsight-test-key";
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        total_count: 4,
        cards: [1, 2, 3, 4].map((n) => ({
          id: `11111111-1111-4111-8111-11111111111${n}`,
          number: `${n}0`,
          name: "Michael Jordan",
          setName: "Base Set",
          releaseName: "1986 Fleer Basketball",
          releaseYear: "1986",
          attributes: ["RC"],
        })),
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await searchCatalogByGame({
      gameSlug: "sports",
      query: "Michael Jordan",
      playerName: "Michael Jordan",
      cardNumber: "57",
      brand: "Fleer",
      releaseYear: 1986,
      limit: 10,
    });

    expect(res.providerStatus).toBe("ok");
    expect(res.cards).toHaveLength(3);
    expect(
      res.cards.every((c) => c.metadata?.exactCatalogId === false)
    ).toBe(true);
    expect(res.message).toContain("No exact sports catalog ID");
  });

  it("queries SportsCardsPro and parses prices and baseball-card metadata", async () => {
    process.env.SPORTSCARDSPRO_API_TOKEN = "scp-test-token";
    let capturedUrl = "";
    const fetchMock = vi.fn(async (input: string | URL) => {
      capturedUrl = String(input);
      return jsonResponse({
        status: "success",
        products: [
          {
            id: "72584",
            "product-name": "Michael Jordan #57",
            "console-name": "Basketball Cards 1986 Fleer",
            "loose-price": 225500,
          },
          {
            id: "72585",
            "product-name": "Michael Jordan #57 Red Refractor",
            "console-name": "Basketball Cards 1986 Fleer",
            "loose-price": 500000,
          },
          {
            id: "72586",
            "product-name": "Larry Bird #9",
            "console-name": "Basketball Cards 1986 Fleer",
            "loose-price": 12000,
          },
        ],
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await searchCatalogByGame({
      gameSlug: "sports",
      query: "Michael Jordan",
      playerName: "Michael Jordan",
      cardNumber: "57",
      brand: "Fleer",
      setName: "1986 Fleer",
      releaseYear: 1986,
      parallelColor: "Red",
      limit: 10,
    });

    expect(res.providerStatus).toBe("ok");
    expect(res.provider).toBe("sportscardspro");
    const parsed = new URL(capturedUrl);
    expect(parsed.origin + parsed.pathname).toBe(
      "https://www.sportscardspro.com/api/products"
    );
    expect(parsed.searchParams.get("t")).toBe("scp-test-token");
    expect(parsed.searchParams.get("q")).toContain("Michael Jordan");
    expect(parsed.searchParams.get("q")).toContain("1986");
    expect(parsed.searchParams.get("q")).toContain("Fleer");
    expect(parsed.searchParams.get("q")).toContain("#57");
    const exact = res.cards.find((c) => c.externalId === "72584");
    expect(exact).toMatchObject({
      externalProvider: "sportscardspro",
      cardName: "Michael Jordan",
      cardNumber: "57",
      marketValue: 2255,
      priceSource: "SportsCardsPro",
    });
    expect(exact?.metadata).toMatchObject({
      exactCatalogId: true,
      brand: "Fleer",
      year: 1986,
    });
  });

  it("falls back to eBay Browse API comps and returns top 3 candidates with review metadata", async () => {
    process.env.CARDSIGHT_API_KEY = "cardsight-test-key";
    process.env.EBAY_CLIENT_ID = "ebay-client";
    process.env.EBAY_CLIENT_SECRET = "ebay-secret";
    process.env.EBAY_ENV = "production";
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("api.cardsight.ai")) {
        return jsonResponse({ error: "down" }, 503);
      }
      if (url.includes("/identity/v1/oauth2/token")) {
        expect(init?.method).toBe("POST");
        return jsonResponse({ access_token: "app-token", expires_in: 7200 });
      }
      if (url.includes("/buy/browse/v1/item_summary/search")) {
        expect(new Headers(init?.headers).get("Authorization")).toBe(
          "Bearer app-token"
        );
        return jsonResponse({
          itemSummaries: [1, 2, 3, 4].map((n) => ({
            itemId: `ebay-${n}`,
            title: `1986 Fleer Michael Jordan #57 PSA ${n}`,
            price: { value: String(1000 + n * 10), currency: "USD" },
            image: { imageUrl: `https://img.example/ebay-${n}.jpg` },
            itemWebUrl: `https://ebay.com/itm/${n}`,
            condition: "Used",
          })),
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await searchCatalogByGame({
      gameSlug: "sports",
      query: "Michael Jordan",
      playerName: "Michael Jordan",
      cardNumber: "57",
      brand: "Fleer",
      setName: "1986 Fleer",
      releaseYear: 1986,
      limit: 10,
    });

    expect(res.providerStatus).toBe("ok");
    expect(res.provider).toBe("ebay_browse");
    expect(res.cards).toHaveLength(3);
    expect(res.cards[0]).toMatchObject({
      externalProvider: "ebay_browse",
      cardName: "Michael Jordan",
      cardNumber: "57",
      marketValue: 1010,
      priceSource: "eBay Browse (comps)",
    });
    expect(res.cards.every((c) => c.metadata?.exactCatalogId === false)).toBe(
      true
    );
  });
});
