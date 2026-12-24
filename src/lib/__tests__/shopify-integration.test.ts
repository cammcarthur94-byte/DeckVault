import { createHmac } from "crypto";
import { describe, expect, it } from "vitest";
import {
  buildShopifyCardProductPayload,
  normalizeShopifyDomain,
  verifyShopifyOAuthHmac,
  verifyShopifyWebhookHmac,
} from "@/lib/marketplaces/shopify";
import { renderMarketplaceListingTemplate } from "@/lib/marketplaces/listing-templates";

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

  it("verifies Shopify OAuth HMAC over percent-encoded values such as host", () => {
    const secret = "shpss_test_secret_12345";
    const encodedHost =
      "dmlzaWJseS10ZXN0LXN0b3JlLm15c2hvcGlmeS5jb20vYWRtaW4%3D";
    const query = `code=auth_code_abc&host=${encodedHost}&shop=visibly-test-store.myshopify.com&state=nonce_xyz&timestamp=1797853378`;
    const validHmac = createHmac("sha256", secret)
      .update(query, "utf8")
      .digest("hex");
    const params = new URLSearchParams(`${query}&hmac=${validHmac}`);

    expect(params.get("host")).toContain("=");
    expect(verifyShopifyOAuthHmac(params, secret)).toBe(true);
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

  it("maps DeckLedger TCG card metadata using clean marketplace templates, SEO, and Cost per item", () => {
    const payload = buildShopifyCardProductPayload({
      id: "inv-1",
      sku: "DL-PKM-057",
      card_name: "Pikachu ex",
      game_slug: "pokemon",
      set_name: "Surging Sparks",
      card_number: "057/191",
      rarity: "Double rare",
      finish: "holofoil",
      language: "en",
      condition: "near_mint",
      quantity: 4,
      reserved_quantity: 1,
      acquisition_cost: 3.25,
      listing_price: 5.99,
      estimated_market_value: 5.35,
      currency: "USD",
      image_url: "https://assets.tcgdex.net/en/sv/sv08/057/high.png",
    });

    expect(payload.title).toBe(
      "Pikachu ex 057/191 - Surging Sparks (Holo) - Near Mint"
    );
    expect(payload.sku).toBe("DL-PKM-057");
    expect(payload.price).toBe("5.99");
    expect(payload.costPerItem).toBe("3.25");
    expect(payload.availableQuantity).toBe(3);
    expect(payload.productType).toBe("Pokémon TCG Singles");
    expect(payload.tags).toContain("Surging Sparks");
    expect(payload.tags).toContain("Double Rare");
    expect(payload.tags).toContain("Holofoil");
    expect(payload.tags).toContain("English");
    expect(payload.tags).not.toContain("DeckLedger");
    expect(payload.seoTitle).toContain("Pikachu ex");
    expect(payload.seoDescription).toContain("Surging Sparks");
    expect(payload.descriptionHtml).toContain("DL-PKM-057");

    // eBay template enforces 80-char SEO cap
    const ebayRendered = renderMarketplaceListingTemplate(
      {
        sku: "DL-PKM-057",
        card_name: "Pikachu ex",
        game_slug: "pokemon",
        set_name: "Surging Sparks",
        card_number: "057/191",
        rarity: "Double rare",
        finish: "holofoil",
        language: "en",
        condition: "near_mint",
      },
      "ebay"
    );
    expect(ebayRendered.title.length).toBeLessThanOrEqual(80);
    expect(ebayRendered.title).toContain("Pokemon Surging Sparks Pikachu ex");
  });
});
