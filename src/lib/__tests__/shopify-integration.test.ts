import { createHmac } from "crypto";
import { describe, expect, it } from "vitest";
import {
  buildShopifyCardProductPayload,
  normalizeShopifyDomain,
  verifyShopifyOAuthHmac,
  verifyShopifyWebhookHmac,
} from "@/lib/marketplaces/shopify";

describe("Shopify Marketplace Integration", () => {
  it("normalizes and strictly validates *.myshopify.com domains", () => {
    expect(normalizeShopifyDomain("lighthouse-tcg")).toBe(
      "lighthouse-tcg.myshopify.com"
    );
    expect(
      normalizeShopifyDomain("https://Lighthouse-TCG.myshopify.com/admin")
    ).toBe("lighthouse-tcg.myshopify.com");
    expect(normalizeShopifyDomain("evil.com")).toBeNull();
    expect(normalizeShopifyDomain("shop.myshopify.com.evil.com")).toBeNull();
    expect(normalizeShopifyDomain("")).toBeNull();
  });

  it("verifies Shopify OAuth callback HMAC-SHA256 signatures accurately", () => {
    const secret = "shpss_test_secret_12345";
    const params = new URLSearchParams({
      code: "auth_code_abc",
      shop: "lighthouse-tcg.myshopify.com",
      state: "nonce_xyz",
      timestamp: "1797853378",
    });
    const sortedMessage = [
      "code=auth_code_abc",
      "shop=lighthouse-tcg.myshopify.com",
      "state=nonce_xyz",
      "timestamp=1797853378",
    ].join("&");
    const validHmac = createHmac("sha256", secret)
      .update(sortedMessage, "utf8")
      .digest("hex");
    params.set("hmac", validHmac);

    expect(verifyShopifyOAuthHmac(params, secret)).toBe(true);
    expect(verifyShopifyOAuthHmac(params, "wrong_secret")).toBe(false);

    params.set("shop", "tampered.myshopify.com");
    expect(verifyShopifyOAuthHmac(params, secret)).toBe(false);
  });

  it("verifies Shopify webhook X-Shopify-Hmac-Sha256 headers accurately", () => {
    const secret = "shpss_webhook_secret";
    const rawBody = JSON.stringify({ id: 123456, name: "#1001" });
    const validSig = createHmac("sha256", secret)
      .update(rawBody, "utf8")
      .digest("base64");

    expect(verifyShopifyWebhookHmac(rawBody, validSig, secret)).toBe(true);
    expect(verifyShopifyWebhookHmac(rawBody, "invalid_sig", secret)).toBe(false);
    expect(verifyShopifyWebhookHmac(rawBody + " ", validSig, secret)).toBe(false);
  });

  it("maps DeckLedger TCG card metadata to a Shopify product payload preserving printing identity", () => {
    const payload = buildShopifyCardProductPayload({
      id: "inv-1",
      sku: "DL-PKM-057",
      card_name: "Pikachu ex",
      game_slug: "pokemon",
      set_name: "Surging Sparks",
      card_number: "057/191",
      rarity: "Double Rare",
      finish: "Holofoil",
      language: "en",
      condition: "near_mint",
      quantity: 4,
      reserved_quantity: 1,
      listing_price: 5.99,
      estimated_market_value: 5.35,
      currency: "USD",
      image_url: "https://assets.tcgdex.net/en/sv/sv08/057/low.png",
    });

    expect(payload.title).toContain("Pikachu ex #057/191 (Surging Sparks)");
    expect(payload.title).toContain("Holofoil");
    expect(payload.title).toContain("[Near Mint]");
    expect(payload.sku).toBe("DL-PKM-057");
    expect(payload.price).toBe("5.99");
    expect(payload.availableQuantity).toBe(3);
    expect(payload.productType).toBe("Pokémon TCG Singles");
    expect(payload.tags).toContain("Surging Sparks");
    expect(payload.tags).toContain("Double Rare");
    expect(payload.descriptionHtml).toContain("DL-PKM-057");
  });
});
