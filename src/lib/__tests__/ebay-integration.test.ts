import { describe, expect, it } from "vitest";
import {
  decryptMarketplaceToken,
  encryptMarketplaceToken,
} from "@/lib/marketplaces/crypto";
import {
  computeEbayChallengeResponse,
  computeProfilePrice,
  exportListingsToMarketplaceCsv,
  getEbayMarketplaceInfo,
  mapConditionToEbayInventoryCondition,
} from "@/lib/marketplaces/ebay";
import {
  createEbayItemDraft,
  fetchEbayPoliciesForMarketplace,
  type FetchLike,
} from "@/lib/marketplaces/ebay-api";
import { validateEbayListingBatch } from "@/lib/marketplaces/ebay-workflows";
import type {
  EbayBusinessPolicyRecord,
  EbaySellingProfileRecord,
  MarketplaceConnectionRecord,
} from "@/lib/marketplaces/types";

describe("Phase 1 eBay Marketplace Integration", () => {
  it("encrypts and decrypts OAuth tokens using AES-256-GCM with unique IVs", () => {
    const token = "v^1.1#i^1#p^3#f^0#r^1#I^3#t^Ul4xMF81OjY3ODkw";
    const enc1 = encryptMarketplaceToken(token);
    const enc2 = encryptMarketplaceToken(token);

    expect(enc1).toMatch(/^v1:/);
    expect(enc1).not.toBe(enc2); // random IV per encryption
    expect(enc1).not.toContain(token);
    expect(decryptMarketplaceToken(enc1)).toBe(token);
    expect(decryptMarketplaceToken(enc2)).toBe(token);
  });

  it("computes Selling Profile pricing strategies accurately with floor price safeguard", () => {
    expect(
      computeProfilePrice({
        strategy: "percent_above",
        adjustment: 10,
        floorPrice: 1.5,
        listingPrice: 5,
        marketValue: 10,
      })
    ).toBe(11);

    expect(
      computeProfilePrice({
        strategy: "percent_below",
        adjustment: 50,
        floorPrice: 2.0,
        listingPrice: 3,
        marketValue: 3,
      })
    ).toBe(2);

    expect(
      computeProfilePrice({
        strategy: "fixed_above",
        adjustment: 1.25,
        floorPrice: null,
        listingPrice: null,
        marketValue: 4.5,
      })
    ).toBe(5.75);
  });

  it("parses official eBay Account API Fulfillment, Return, and Payment policies per marketplace", async () => {
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes("/fulfillment_policy")) {
        return new Response(
          JSON.stringify({
            fulfillmentPolicies: [
              {
                fulfillmentPolicyId: "FUL_CA_1",
                name: "Canada Lettermail Singles",
                marketplaceId: "EBAY_CA",
                handlingTime: { value: 2, unit: "DAY" },
                shippingOptions: [
                  {
                    optionType: "DOMESTIC",
                    shippingServices: [
                      {
                        shippingCarrierCode: "CanadaPost",
                        shippingServiceCode: "CA_PostLettermail",
                        shippingCost: { value: "1.99", currency: "CAD" },
                        freeShipping: false,
                      },
                    ],
                  },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/return_policy")) {
        return new Response(
          JSON.stringify({
            returnPolicies: [
              {
                returnPolicyId: "RET_CA_1",
                name: "30 Day Buyer Paid",
                marketplaceId: "EBAY_CA",
                returnsAccepted: true,
                returnPeriod: { value: 30, unit: "DAY" },
                returnShippingCostPayer: "BUYER",
                refundMethod: "MONEY_BACK",
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          paymentPolicies: [
            {
              paymentPolicyId: "PAY_CA_1",
              name: "Immediate Pay Managed",
              marketplaceId: "EBAY_CA",
              immediatePay: true,
              paymentMethods: [{ paymentMethodType: "PERSONAL_CHECK" }],
            },
          ],
        }),
        { status: 200 }
      );
    };

    const res = await fetchEbayPoliciesForMarketplace(
      "mock-token",
      "EBAY_CA",
      mockFetch
    );
    expect(res.ok).toBe(true);
    expect(res.policies).toHaveLength(3);
    expect(res.policies.map((p) => p.policyId)).toEqual([
      "FUL_CA_1",
      "RET_CA_1",
      "PAY_CA_1",
    ]);
    expect(res.policies[0].marketplaceId).toBe("EBAY_CA");
  });

  it("blocks listing publication when required policies are missing or belong to a different marketplace", () => {
    const conn: MarketplaceConnectionRecord = {
      id: "conn-1",
      business_id: "biz-1",
      provider: "ebay",
      region: "CA",
      status: "connected",
      account_identifier: "test_seller (sandbox)",
      capabilities: {
        authentication: "oauth",
        catalogMatching: true,
        productListing: true,
        inventorySynchronization: true,
        orderRetrieval: true,
        priceUpdates: true,
        listingUpdates: true,
        listingDeletion: true,
        csvExportFallback: true,
      },
      policies: { merchantLocationKey: "TORONTO_WH" },
      last_synced_at: "2026-12-20T00:00:00Z",
      last_error: null,
      created_at: "2026-12-20T00:00:00Z",
      updated_at: "2026-12-20T00:00:00Z",
    };

    const cachedCaPolicies: EbayBusinessPolicyRecord[] = [
      {
        id: "p1",
        business_id: "biz-1",
        connection_id: "conn-1",
        marketplace_id: "EBAY_CA",
        policy_type: "fulfillment",
        policy_id: "FUL_CA_1",
        name: "CA Shipping",
        description: null,
        category_types: [],
        policy_details: {},
        synced_at: "2026-12-20T00:00:00Z",
        created_at: "2026-12-20T00:00:00Z",
        updated_at: "2026-12-20T00:00:00Z",
      },
      {
        id: "p2",
        business_id: "biz-1",
        connection_id: "conn-1",
        marketplace_id: "EBAY_CA",
        policy_type: "return",
        policy_id: "RET_CA_1",
        name: "CA Returns",
        description: null,
        category_types: [],
        policy_details: {},
        synced_at: "2026-12-20T00:00:00Z",
        created_at: "2026-12-20T00:00:00Z",
        updated_at: "2026-12-20T00:00:00Z",
      },
      {
        id: "p3",
        business_id: "biz-1",
        connection_id: "conn-1",
        marketplace_id: "EBAY_CA",
        policy_type: "payment",
        policy_id: "PAY_CA_1",
        name: "CA Payment",
        description: null,
        category_types: [],
        policy_details: {},
        synced_at: "2026-12-20T00:00:00Z",
        created_at: "2026-12-20T00:00:00Z",
        updated_at: "2026-12-20T00:00:00Z",
      },
    ];

    const validProfile: EbaySellingProfileRecord = {
      id: "prof-ca",
      business_id: "biz-1",
      connection_id: "conn-1",
      name: "Pokémon Singles - Canada",
      marketplace_id: "EBAY_CA",
      fulfillment_policy_id: "FUL_CA_1",
      return_policy_id: "RET_CA_1",
      payment_policy_id: "PAY_CA_1",
      inventory_location_id: null,
      merchant_location_key: "TORONTO_WH",
      listing_category_id: "183454",
      pricing_strategy: "percent_above",
      pricing_adjustment: 10,
      floor_price: 1.5,
      default_game_slug: "pokemon",
      default_inventory_category: "singles",
      default_listing_type: "fixed_price",
      is_default: true,
      is_archived: false,
      listing_preferences: {},
      created_at: "2026-12-20T00:00:00Z",
      updated_at: "2026-12-20T00:00:00Z",
    };

    const validResult = validateEbayListingBatch({
      connection: conn,
      hasValidCredentials: true,
      profile: validProfile,
      marketplaceId: "EBAY_CA",
      cachedPolicies: cachedCaPolicies,
      items: [
        {
          id: "inv-1",
          sku: "DL-PKM-001",
          card_name: "Charizard ex",
          game_slug: "pokemon",
          set_name: "151",
          card_number: "199/165",
          rarity: "Special Illustration Rare",
          finish: "Holofoil",
          condition: "near_mint",
          language: "en",
          quantity: 2,
          reserved_quantity: 0,
          listing_price: null,
          estimated_market_value: 120,
          currency: "CAD",
        },
      ],
    });

    expect(validResult[0].valid).toBe(true);
    expect(validResult[0].preview.price).toBe(132);
    expect(validResult[0].preview.currency).toBe("CAD");
    expect(validResult[0].preview.itemSpecifics["Card Name"]).toEqual([
      "Charizard ex",
    ]);

    // Incompatible policy ID for EBAY_CA must be blocked
    const invalidResult = validateEbayListingBatch({
      connection: conn,
      hasValidCredentials: true,
      profile: { ...validProfile, fulfillment_policy_id: "WRONG_US_POLICY" },
      marketplaceId: "EBAY_CA",
      cachedPolicies: cachedCaPolicies,
      items: [
        {
          id: "inv-2",
          sku: "DL-PKM-002",
          card_name: "Numel",
          game_slug: "pokemon",
          set_name: "Sandstorm",
          card_number: "69/100",
          rarity: "Common",
          finish: "Normal",
          condition: "near_mint",
          language: "en",
          quantity: 0,
          reserved_quantity: 0,
          listing_price: 0,
          estimated_market_value: 0,
          currency: "CAD",
        },
      ],
    });

    expect(invalidResult[0].valid).toBe(false);
    expect(invalidResult[0].missingRequirements.length).toBeGreaterThanOrEqual(3);
    expect(getEbayMarketplaceInfo("CA").marketplaceId).toBe("EBAY_CA");
    expect(mapConditionToEbayInventoryCondition("near_mint").condition).toBe(
      "LIKE_NEW"
    );
  });

  it("computes the exact SHA-256 challengeResponse required by eBay Marketplace Account Deletion", () => {
    const hash = computeEbayChallengeResponse(
      "test_challenge_123",
      "deckvault_verify_token_1234567890abcdef",
      "https://deckvault-cameron-0004.vercel.app/api/marketplaces/ebay/notifications/account-deletion"
    );
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(
      computeEbayChallengeResponse(
        "test_challenge_123",
        "deckvault_verify_token_1234567890abcdef",
        "https://deckvault-cameron-0004.vercel.app/api/marketplaces/ebay/notifications/account-deletion"
      )
    ).toBe(hash);
  });

  it("exports Seller Hub Drafts CSV with Draft action, regional SiteID, and PicURL", () => {
    const csv = exportListingsToMarketplaceCsv(
      [
        {
          sku: "DL-POK-001",
          title: "Pikachu #65/202 Sword & Shield NM",
          listing_price: 2.5,
          currency: "CAD",
          quantity: 1,
          game_slug: "pokemon",
          image_url: "https://example.com/pikachu.jpg",
          description: "Card: Pikachu",
        },
      ],
      { action: "Draft", region: "CA" }
    );
    const lines = csv.split("\n");
    expect(lines[0]).toContain("Action(SiteID=Canada|Country=CA|Currency=CAD|Version=1193)");
    expect(lines[0]).toContain("PicURL");
    expect(lines[1]).toMatch(/^Draft,DL-POK-001,183454,/);
    expect(lines[1]).toContain("https://example.com/pikachu.jpg");
  });

  it("calls eBay Listing API /sell/listing/v1_beta/item_draft and handles 403 scope errors gracefully", async () => {
    const okFetch: FetchLike = async (input, init) => {
      expect(String(input)).toContain("/sell/listing/v1_beta/item_draft");
      expect(init?.method).toBe("POST");
      return new Response(
        JSON.stringify({
          itemDraftId: "DRAFT-12345",
          sellFlowUrl: "https://www.ebay.com/sl/list?draftId=DRAFT-12345",
        }),
        { status: 201 }
      );
    };
    const okRes = await createEbayItemDraft({
      accessToken: "token",
      marketplaceId: "EBAY_US",
      sku: "DL-POK-001",
      title: "Pikachu NM",
      description: "Card: Pikachu",
      categoryId: "183454",
      condition: "LIKE_NEW",
      price: 5.0,
      currency: "USD",
      fetchImpl: okFetch,
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.data?.itemDraftId).toBe("DRAFT-12345");

    const forbiddenFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({ errors: [{ message: "Access denied" }] }),
        { status: 403 }
      );
    const errRes = await createEbayItemDraft({
      accessToken: "token",
      marketplaceId: "EBAY_US",
      sku: "DL-POK-001",
      title: "Pikachu NM",
      description: "Card: Pikachu",
      categoryId: "183454",
      condition: "LIKE_NEW",
      price: 5.0,
      currency: "USD",
      fetchImpl: forbiddenFetch,
    });
    expect(errRes.ok).toBe(false);
    expect(errRes.error?.message).toContain("sell.item.draft");
  });
});
