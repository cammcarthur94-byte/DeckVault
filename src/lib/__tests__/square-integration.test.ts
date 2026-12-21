import { describe, expect, it } from "vitest";
import {
  buildSquareCatalogCardPayload,
  getSquareConfig,
} from "@/lib/marketplaces/square";
import {
  fetchSquareLocations,
  setSquareInventoryCount,
  upsertSquareCatalogItem,
} from "@/lib/marketplaces/square-api";
import type { FetchLike } from "@/lib/marketplaces/ebay-api";

describe("Square Marketplace Integration", () => {
  it("maps DeckLedger card inventory into a Square catalog payload with cents pricing", () => {
    const payload = buildSquareCatalogCardPayload(
      {
        id: "inv-1",
        sku: "DL-POK-001",
        card_name: "Pikachu",
        game_slug: "pokemon",
        set_name: "Sword & Shield",
        card_number: "65/202",
        rarity: "Common",
        finish: "non-foil",
        language: "en",
        condition: "near_mint",
        quantity: 4,
        reserved_quantity: 1,
        listing_price: 2.75,
        estimated_market_value: 2.5,
        currency: "USD",
      },
      { currency: "CAD" }
    );

    expect(payload.sku).toBe("DL-POK-001");
    expect(payload.priceAmountCents).toBe(275);
    expect(payload.priceFormatted).toBe("2.75");
    expect(payload.currency).toBe("CAD");
    expect(payload.availableQuantity).toBe(3);
    expect(payload.name).toContain("Pikachu");
  });

  it("upserts a Square catalog item, sets inventory count, and fetches locations", async () => {
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.includes("/v2/catalog/object")) {
        expect(init?.method).toBe("POST");
        return new Response(
          JSON.stringify({
            catalog_object: {
              id: "SQ_ITEM_1",
              version: 1,
              item_data: {
                variations: [{ id: "SQ_VAR_1", version: 1 }],
              },
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/v2/inventory/changes/batch-create")) {
        expect(init?.method).toBe("POST");
        return new Response(JSON.stringify({ counts: [] }), { status: 200 });
      }
      if (url.includes("/v2/locations")) {
        return new Response(
          JSON.stringify({
            locations: [
              { id: "LOC_1", name: "Main Shop", status: "ACTIVE", currency: "USD" },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const upsert = await upsertSquareCatalogItem({
      accessToken: "sq-token",
      name: "Pikachu #65/202",
      description: "Near Mint",
      sku: "DL-POK-001",
      priceAmountCents: 275,
      currency: "USD",
      fetchImpl: mockFetch,
    });
    expect(upsert.ok).toBe(true);
    expect(upsert.data?.itemId).toBe("SQ_ITEM_1");
    expect(upsert.data?.variationId).toBe("SQ_VAR_1");

    const inv = await setSquareInventoryCount({
      accessToken: "sq-token",
      catalogObjectId: "SQ_VAR_1",
      locationId: "LOC_1",
      quantity: 3,
      fetchImpl: mockFetch,
    });
    expect(inv.ok).toBe(true);

    const locs = await fetchSquareLocations("sq-token", mockFetch);
    expect(locs.ok).toBe(true);
    expect(locs.data).toHaveLength(1);
    expect(locs.data?.[0].id).toBe("LOC_1");
  });

  it("auto-detects Square sandbox URL when sandbox app ID is configured", () => {
    const prevId = process.env.SQUARE_APP_ID;
    const prevSecret = process.env.SQUARE_APP_SECRET;
    const prevEnv = process.env.SQUARE_ENV;
    process.env.SQUARE_APP_ID = "sandbox-sq0idb-test";
    process.env.SQUARE_APP_SECRET = "sandbox-secret";
    process.env.SQUARE_ENV = "sandbox";

    const cfg = getSquareConfig();
    expect(cfg.isConfigured).toBe(true);
    expect(cfg.environment).toBe("sandbox");
    expect(cfg.authBaseUrl).toBe("https://connect.squareupsandbox.com/oauth2/authorize");
    expect(cfg.redirectUri).toContain("/api/marketplaces/square/oauth/callback");

    process.env.SQUARE_APP_ID = prevId;
    process.env.SQUARE_APP_SECRET = prevSecret;
    process.env.SQUARE_ENV = prevEnv;
  });
});
