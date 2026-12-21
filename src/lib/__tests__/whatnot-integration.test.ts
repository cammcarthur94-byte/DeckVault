import { describe, expect, it } from "vitest";
import { buildWhatnotProductPayload } from "@/lib/marketplaces/whatnot";
import {
  createOrUpdateWhatnotProduct,
  fetchWhatnotOrders,
  verifyWhatnotToken,
} from "@/lib/marketplaces/whatnot-api";
import type { FetchLike } from "@/lib/marketplaces/ebay-api";

describe("Whatnot Seller API v2 Integration", () => {
  it("maps DeckLedger card inventory into a Whatnot product payload", () => {
    const payload = buildWhatnotProductPayload({
      id: "inv-1",
      sku: "DL-POK-009",
      card_name: "Charizard ex",
      game_slug: "pokemon",
      set_name: "151",
      card_number: "199/165",
      rarity: "Special Illustration Rare",
      finish: "holofoil",
      language: "en",
      condition: "near_mint",
      quantity: 3,
      reserved_quantity: 1,
      listing_price: 125.5,
      estimated_market_value: 120,
      currency: "USD",
      image_url: "https://example.com/charizard.jpg",
    });

    expect(payload.sku).toBe("DL-POK-009");
    expect(payload.categoryId).toBe("2");
    expect(payload.price).toBe(126);
    expect(payload.priceAmount).toBe("126");
    expect(payload.quantity).toBe(2);
    expect(payload.condition).toBe("Near Mint");
    expect(payload.imageUrls).toEqual(["https://example.com/charizard.jpg"]);
    expect(payload.title).toContain("Charizard ex");
  });

  it("verifies Whatnot PAT, creates/updates products, and fetches orders", async () => {
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.includes("/products?limit=1")) {
        expect(init?.method).toBe("GET");
        return new Response(JSON.stringify({ data: [{ id: "wn-p1" }] }), {
          status: 200,
        });
      }
      if (url.endsWith("/products") && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        expect(body.category).toEqual({ id: "2" });
        expect(body.dimension_profile.weight.unit).toBe("ounce");
        return new Response(
          JSON.stringify({ id: "wn-prod-123", variants: [{ id: "wn-var-1" }] }),
          { status: 201 }
        );
      }
      if (url.includes("/orders")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "wn-ord-1",
                status: "paid",
                total: 42.0,
                currency: "USD",
                buyer: { username: "buyer123" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const verified = await verifyWhatnotToken("wn_pat_tk_test", mockFetch);
    expect(verified.ok).toBe(true);
    expect(verified.data?.productCount).toBe(1);

    const created = await createOrUpdateWhatnotProduct({
      accessToken: "wn_pat_tk_test",
      title: "Charizard ex #199/165",
      description: "Near Mint",
      sku: "DL-POK-009",
      categoryId: "2",
      fetchImpl: mockFetch,
    });
    expect(created.ok).toBe(true);
    expect(created.data?.productId).toBe("wn-prod-123");
    expect(created.data?.firstVariantId).toBe("wn-var-1");

    const orders = await fetchWhatnotOrders({
      accessToken: "wn_pat_tk_test",
      fetchImpl: mockFetch,
    });
    expect(orders.ok).toBe(true);
    expect(orders.data).toHaveLength(1);
    expect(orders.data?.[0].id).toBe("wn-ord-1");
  });
});
