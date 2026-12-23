import { describe, expect, it } from "vitest";
import { buildWixProductPayload } from "@/lib/marketplaces/wix";
import {
  createOrUpdateWixProduct,
  searchWixOrders,
  updateWixInventory,
  verifyWixCredentials,
} from "@/lib/marketplaces/wix-api";
import type { FetchLike } from "@/lib/marketplaces/ebay-api";

describe("Wix Stores API Integration", () => {
  it("maps DeckLedger card inventory into a Wix product payload", () => {
    const payload = buildWixProductPayload(
      {
        id: "inv-1",
        sku: "DL-POK-101",
        card_name: "Pikachu ex",
        game_slug: "pokemon",
        set_name: "Surging Sparks",
        card_number: "057/191",
        rarity: "Double Rare",
        finish: "holofoil",
        language: "en",
        condition: "near_mint",
        quantity: 5,
        reserved_quantity: 2,
        listing_price: 5.35,
        estimated_market_value: 5.0,
        currency: "USD",
        image_url: "https://example.com/pikachu-ex.jpg",
      },
      { currency: "CAD" }
    );

    expect(payload.sku).toBe("DL-POK-101");
    expect(payload.price).toBe(5.35);
    expect(payload.currency).toBe("CAD");
    expect(payload.quantity).toBe(3);
    expect(payload.imageUrl).toBe("https://example.com/pikachu-ex.jpg");
    expect(payload.name).toContain("Pikachu ex");
  });

  it("verifies Wix credentials, creates products, updates inventory, and searches orders", async () => {
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const headers = init?.headers as Record<string, string>;
      expect(headers["wix-site-id"]).toBe("site-uuid-123");
      expect(headers.Authorization).toBe("IST.test-key");

      if (url.endsWith("/stores/v3/provision/version")) {
        return new Response(
          JSON.stringify({ catalogVersion: "V1_CATALOG" }),
          { status: 200 }
        );
      }
      if (url.endsWith("/stores-reader/v1/products/query")) {
        return new Response(
          JSON.stringify({ products: [{}], totalResults: 4 }),
          { status: 200 }
        );
      }
      if (url.endsWith("/stores/v1/products") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            product: { id: "wix-prod-1", variants: [{ id: "wix-variant-1" }] },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/stores/v2/inventoryItems/product/wix-prod-1")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        expect(body.inventoryItem.trackQuantity).toBe(true);
        expect(body.inventoryItem.variants[0].variantId).toBe("wix-variant-1");
        expect(body.inventoryItem.variants[0].quantity).toBe(3);
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (url.includes("/ecom/v1/orders/search")) {
        return new Response(
          JSON.stringify({
            orders: [
              {
                id: "wix-ord-1",
                status: "APPROVED",
                fulfillmentStatus: "NOT_FULFILLED",
                priceSummary: { total: { amount: "12.50" } },
                currency: "CAD",
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const verified = await verifyWixCredentials(
      "IST.test-key",
      "site-uuid-123",
      mockFetch
    );
    expect(verified.ok).toBe(true);
    expect(verified.data?.totalProducts).toBe(4);

    const created = await createOrUpdateWixProduct({
      apiKey: "IST.test-key",
      siteId: "site-uuid-123",
      name: "Pikachu ex #057/191",
      description: "<p>Near Mint</p>",
      sku: "DL-POK-101",
      price: 5.35,
      currency: "CAD",
      quantity: 3,
      fetchImpl: mockFetch,
    });
    expect(created.ok).toBe(true);
    expect(created.data?.productId).toBe("wix-prod-1");
    expect(created.data?.variantId).toBe("wix-variant-1");

    const inv = await updateWixInventory({
      apiKey: "IST.test-key",
      siteId: "site-uuid-123",
      productId: "wix-prod-1",
      variantId: "wix-variant-1",
      quantity: 3,
      fetchImpl: mockFetch,
    });
    expect(inv.ok).toBe(true);

    const orders = await searchWixOrders({
      apiKey: "IST.test-key",
      siteId: "site-uuid-123",
      fetchImpl: mockFetch,
    });
    expect(orders.ok).toBe(true);
    expect(orders.data).toHaveLength(1);
    expect(orders.data?.[0].id).toBe("wix-ord-1");
  });

  it("uses the Catalog V3 count endpoint for V3 sites", async () => {
    const seen: string[] = [];
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      seen.push(url);
      if (url.endsWith("/stores/v3/provision/version")) {
        return new Response(
          JSON.stringify({ catalogVersion: "V3_CATALOG" }),
          { status: 200 }
        );
      }
      if (url.endsWith("/stores/v3/products/count")) {
        return new Response(JSON.stringify({ count: 7 }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    };

    const verified = await verifyWixCredentials(
      "IST.test-key",
      "site-uuid-123",
      mockFetch
    );
    expect(verified.ok).toBe(true);
    expect(verified.data?.totalProducts).toBe(7);
    expect(seen.some((u) => u.includes("/stores/v1/products/query"))).toBe(false);
    expect(seen.some((u) => u.includes("/stores-reader/v1/products/query"))).toBe(false);
  });

  it("does not retry HTTP 501 and falls back to a working catalog endpoint", async () => {
    let versionCalls = 0;
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith("/stores/v3/provision/version")) {
        versionCalls += 1;
        return new Response("Not Implemented", { status: 501 });
      }
      if (url.endsWith("/stores/v3/products/count")) {
        return new Response(JSON.stringify({ count: 2 }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    };

    const verified = await verifyWixCredentials(
      "IST.test-key",
      "site-uuid-123",
      mockFetch
    );
    expect(verified.ok).toBe(true);
    expect(verified.data?.totalProducts).toBe(2);
    expect(versionCalls).toBe(1);
  });
});
