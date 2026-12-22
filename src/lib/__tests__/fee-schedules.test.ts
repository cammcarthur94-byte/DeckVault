import { describe, expect, it } from "vitest";
import {
  calculateMarketplaceEstimatedFees,
  formatCurrencyAmount,
} from "@/lib/marketplaces/fee-schedules";

describe("Marketplace Fee Schedules & Estimated Profit Engine", () => {
  it("calculates distinct verified fees across different marketplaces", () => {
    const ebay = calculateMarketplaceEstimatedFees({
      provider: "ebay",
      listingPrice: 20,
      currency: "USD",
    });
    const tcgp = calculateMarketplaceEstimatedFees({
      provider: "tcgplayer",
      listingPrice: 20,
      currency: "USD",
    });
    const shopify = calculateMarketplaceEstimatedFees({
      provider: "shopify",
      listingPrice: 20,
      currency: "USD",
    });
    const whatnot = calculateMarketplaceEstimatedFees({
      provider: "whatnot",
      listingPrice: 20,
      currency: "USD",
    });
    const manapool = calculateMarketplaceEstimatedFees({
      provider: "mana_pool",
      listingPrice: 20,
      currency: "USD",
    });

    // eBay US > $10: 13.25% of $20 ($2.65) + $0.40 = $3.05
    expect(ebay.status).toBe("complete");
    expect(ebay.totalEstimatedFees).toBe(3.05);

    // TCGplayer: 10.25% ($2.05) + 2.5% ($0.50) + $0.30 = $2.85
    expect(tcgp.totalEstimatedFees).toBe(2.85);

    // Shopify Basic: 2.9% ($0.58) + $0.30 = $0.88
    expect(shopify.totalEstimatedFees).toBe(0.88);

    // Whatnot: 8% ($1.60) + 2.9% ($0.58) + $0.30 = $2.48
    expect(whatnot.totalEstimatedFees).toBe(2.48);

    // Mana Pool: 5% ($1.00) + 2.9% ($0.58) + $0.30 = $1.88
    expect(manapool.totalEstimatedFees).toBe(1.88);
  });

  it("applies eBay US fixed fee threshold ($0.30 <= $10 vs $0.40 > $10) and TCGplayer $50 commission cap", () => {
    const lowEbay = calculateMarketplaceEstimatedFees({
      provider: "ebay",
      listingPrice: 5,
    });
    expect(lowEbay.fixedTransactionFee).toBe(0.3);

    const highEbay = calculateMarketplaceEstimatedFees({
      provider: "ebay",
      listingPrice: 15,
    });
    expect(highEbay.fixedTransactionFee).toBe(0.4);

    const highTcgp = calculateMarketplaceEstimatedFees({
      provider: "tcgplayer",
      listingPrice: 1000,
    });
    expect(highTcgp.marketplaceCommission).toBe(50);
  });

  it("supports different seller account tiers (eBay Store vs Standard, Shopify Advanced vs Basic)", () => {
    const ebayStandard = calculateMarketplaceEstimatedFees({
      provider: "ebay",
      listingPrice: 100,
      sellerTier: "standard",
    });
    const ebayStore = calculateMarketplaceEstimatedFees({
      provider: "ebay",
      listingPrice: 100,
      sellerTier: "store_basic",
    });
    expect(ebayStore.totalEstimatedFees!).toBeLessThan(
      ebayStandard.totalEstimatedFees!
    );

    const shopBasic = calculateMarketplaceEstimatedFees({
      provider: "shopify",
      listingPrice: 100,
      sellerTier: "basic",
    });
    const shopAdv = calculateMarketplaceEstimatedFees({
      provider: "shopify",
      listingPrice: 100,
      sellerTier: "advanced",
    });
    expect(shopAdv.totalEstimatedFees!).toBeLessThan(
      shopBasic.totalEstimatedFees!
    );
  });

  it("supports regional rates and currencies (GB/GBP, DE/EUR)", () => {
    const ebayGb = calculateMarketplaceEstimatedFees({
      provider: "ebay",
      region: "GB",
      currency: "GBP",
      listingPrice: 50,
    });
    expect(ebayGb.currency).toBe("GBP");
    expect(ebayGb.marketplaceCommission).toBe(6.4); // 12.8% of 50
    expect(formatCurrencyAmount(ebayGb.totalEstimatedFees!, "GBP")).toContain("£");

    const ebayDe = calculateMarketplaceEstimatedFees({
      provider: "ebay",
      region: "DE",
      currency: "EUR",
      listingPrice: 50,
    });
    expect(ebayDe.marketplaceCommission).toBe(5.5); // 11% of 50
    expect(ebayDe.fixedTransactionFee).toBe(0.35);
  });

  it("prorates fixed transaction fee across multiple cards in one order", () => {
    const single = calculateMarketplaceEstimatedFees({
      provider: "tcgplayer",
      listingPrice: 10,
      itemsInOrder: 1,
    });
    const multi = calculateMarketplaceEstimatedFees({
      provider: "tcgplayer",
      listingPrice: 10,
      itemsInOrder: 3,
    });
    expect(single.fixedTransactionFee).toBe(0.3);
    expect(multi.fixedTransactionFee).toBe(0.1);
    expect(multi.totalEstimatedFees!).toBeLessThan(single.totalEstimatedFees!);
  });

  it("includes promotional fees and buyer-paid shipping without double-counting seller-paid shipping", () => {
    const res = calculateMarketplaceEstimatedFees({
      provider: "ebay",
      listingPrice: 50,
      buyerPaidShipping: 4,
      sellerPaidShipping: 3.5,
      promotionalFeePct: 2,
      acquisitionCost: 20,
    });

    // Expected Sale Revenue = 50 + 4 = 54
    expect(res.profit.expectedSaleRevenue).toBe(54);
    expect(res.promotionalFee).toBe(1.08); // 2% of 54
    // Estimated Profit = 54 - totalEstimatedFees - 20 - 3.50
    const expectedProfit = Number(
      (54 - res.totalEstimatedFees! - 20 - 3.5).toFixed(2)
    );
    expect(res.profit.estimatedProfit).toBe(expectedProfit);
  });

  it("returns unavailable when verified fee schedule or listing price is missing, and allows custom overrides", () => {
    const unverified = calculateMarketplaceEstimatedFees({
      provider: "misprint",
      listingPrice: 25,
    });
    expect(unverified.status).toBe("unavailable");
    expect(unverified.totalEstimatedFees).toBeNull();

    const zeroPrice = calculateMarketplaceEstimatedFees({
      provider: "ebay",
      listingPrice: 0,
    });
    expect(zeroPrice.status).toBe("unavailable");

    const customOverride = calculateMarketplaceEstimatedFees({
      provider: "misprint",
      listingPrice: 25,
      connectionOverride: {
        commissionRatePct: 8,
        paymentProcessingPct: 2.9,
        fixedTransactionFee: 0.3,
      },
    });
    expect(customOverride.status).toBe("partial");
    expect(customOverride.totalEstimatedFees).toBe(3.03);
  });

  it("calculates multi-marketplace listings independently without combining fees", () => {
    const onEbay = calculateMarketplaceEstimatedFees({
      provider: "ebay",
      listingPrice: 40,
      acquisitionCost: 15,
    });
    const onShopify = calculateMarketplaceEstimatedFees({
      provider: "shopify",
      listingPrice: 40,
      acquisitionCost: 15,
    });
    expect(onEbay.provider).toBe("ebay");
    expect(onShopify.provider).toBe("shopify");
    expect(onEbay.totalEstimatedFees).not.toBe(onShopify.totalEstimatedFees);
    expect(onShopify.profit.estimatedProfit!).toBeGreaterThan(
      onEbay.profit.estimatedProfit!
    );
  });
});
