import { describe, expect, it } from "vitest";
import {
  buildWooCommerceProductPayload,
  normalizeWooCommerceStoreUrl,
  signWooCommerceAuthState,
  verifyWooCommerceAuthState,
} from "@/lib/marketplaces/woocommerce";
import {
  createOrUpdateWooCommerceProduct,
  fetchWooCommerceOrders,
  verifyWooCommerceCredentials,
} from "@/lib/marketplaces/woocommerce-api";
import type { FetchLike } from "@/lib/marketplaces/ebay-api";

describe("WooCommerce REST API v3 Integration", () => {
  it("normalizes public HTTPS store URLs and rejects private/local hosts", () => {
    expect(normalizeWooCommerceStoreUrl("mycardshop.com/")).toBe(
      "https://mycardshop.com"
    );
    expect(normalizeWooCommerceStoreUrl("https://shop.example.com/store/")).toBe(
      "https://shop.example.com/store"
    );
    expect(normalizeWooCommerceStoreUrl("http://localhost:8080")).toBeNull();
    expect(normalizeWooCommerceStoreUrl("http://127.0.0.1")).toBeNull();
    expect(normalizeWooCommerceStoreUrl("http://169.254.169.254")).toBeNull();
  });

  it("signs and verifies HMAC state tokens for /wc-auth/v1/authorize callbacks", () => {
    const previousSecret = process.env.OAUTH_STATE_SECRET;
    process.env.OAUTH_STATE_SECRET = "test-woo-state-signing-secret";
    try {
      const token = signWooCommerceAuthState({
        businessId: "biz-123",
        storeUrl: "https://mycardshop.com",
      });
      expect(token).toBeTruthy();
      const decoded = verifyWooCommerceAuthState(token);
      expect(decoded?.businessId).toBe("biz-123");
      expect(decoded?.storeUrl).toBe("https://mycardshop.com");
      expect(verifyWooCommerceAuthState(`${token}tampered`)).toBeNull();
    } finally {
      if (previousSecret === undefined) delete process.env.OAUTH_STATE_SECRET;
      else process.env.OAUTH_STATE_SECRET = previousSecret;
    }
  });

  it("maps DeckLedger card inventory into a WooCommerce simple product payload", () => {
    const payload = buildWooCommerceProductPayload({
      id: "inv-1",
      sku: "DL-POK-202",
      card_name: "Umbreon VMAX",
      game_slug: "pokemon",
      set_name: "Evolving Skies",
      card_number: "215/203",
      rarity: "Secret Rare",
      finish: "holofoil",
      language: "en",
      condition: "near_mint",
      quantity: 2,
      reserved_quantity: 0,
      listing_price: 899.99,
      estimated_market_value: 850,
      currency: "CAD",
      image_url: "https://example.com/umbreon.jpg",
    });

    expect(payload.sku).toBe("DL-POK-202");
    expect(payload.regularPrice).toBe("899.99");
    expect(payload.stockQuantity).toBe(2);
    expect(payload.imageUrl).toBe("https://example.com/umbreon.jpg");
    expect(payload.name).toContain("Umbreon VMAX");
  });

  it("verifies credentials, creates products, and fetches orders via Basic Auth", async () => {
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toMatch(/^Basic /);

      if (url.includes("/wp-json/wc/v3/products?per_page=1")) {
        return new Response(JSON.stringify([{ id: 10 }]), { status: 200 });
      }
      if (url.endsWith("/wp-json/wc/v3/products") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: 42 }), { status: 201 });
      }
      if (url.includes("/wp-json/wc/v3/orders")) {
        return new Response(
          JSON.stringify([
            {
              id: 7001,
              status: "processing",
              currency: "CAD",
              total: "25.00",
              billing: { email: "buyer@example.com" },
            },
          ]),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const verified = await verifyWooCommerceCredentials({
      storeUrl: "https://mycardshop.com",
      consumerKey: "ck_test123456",
      consumerSecret: "cs_test123456",
      fetchImpl: mockFetch,
    });
    expect(verified.ok).toBe(true);

    const created = await createOrUpdateWooCommerceProduct({
      storeUrl: "https://mycardshop.com",
      consumerKey: "ck_test123456",
      consumerSecret: "cs_test123456",
      name: "Umbreon VMAX #215/203",
      description: "<p>Near Mint</p>",
      shortDescription: "Near Mint",
      sku: "DL-POK-202",
      regularPrice: "899.99",
      stockQuantity: 2,
      imageUrl: "https://example.com/umbreon.jpg",
      fetchImpl: mockFetch,
    });
    expect(created.ok).toBe(true);
    expect(created.data?.productId).toBe("42");

    const orders = await fetchWooCommerceOrders({
      storeUrl: "https://mycardshop.com",
      consumerKey: "ck_test123456",
      consumerSecret: "cs_test123456",
      fetchImpl: mockFetch,
    });
    expect(orders.ok).toBe(true);
    expect(orders.data).toHaveLength(1);
    expect(orders.data?.[0].id).toBe(7001);
  });
});
