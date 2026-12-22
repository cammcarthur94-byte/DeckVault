import { describe, expect, it } from "vitest";
import { planDuplicateListingReconciliation } from "@/lib/inventory/duplicate-reconciliation";
import {
  validateEbayConnectionPolicies,
  validateEbayListingBatch,
} from "@/lib/marketplaces/ebay-workflows";
import {
  computeMarketplaceHealthStatus,
  evaluateConnectionDiagnostics,
} from "@/lib/marketplaces/diagnostics";
import { buildInventoryCleanupReport } from "@/lib/inventory/cleanup";
import { buildListingReconciliationReport } from "@/lib/marketplaces/listing-reconciliation";
import {
  findExactInventoryVariantMatch,
  type MergeInventoryRecord,
} from "@/lib/inventory/merge";
import {
  fetchShopifyProductMapping,
  findShopifyProductBySku,
} from "@/lib/marketplaces/shopify-api";
import type {
  EbayBusinessPolicyRecord,
  MarketplaceConnectionRecord,
} from "@/lib/marketplaces/types";

const DEFAULT_CAPABILITIES: MarketplaceConnectionRecord["capabilities"] = {
  catalogMatching: true,
  productListing: true,
  inventorySynchronization: true,
  orderRetrieval: true,
  priceUpdates: true,
  listingUpdates: true,
  listingDeletion: true,
  csvExportFallback: true,
  authentication: "oauth",
};

function makeShopifyConn(
  overrides: Partial<MarketplaceConnectionRecord> = {}
): MarketplaceConnectionRecord {
  return {
    id: "conn-shopify-1",
    business_id: "biz-1",
    provider: "shopify",
    region: "CA",
    status: "connected",
    account_identifier: "My Card Shop",
    shop_domain: "my-card-shop.myshopify.com",
    currency: "CAD",
    capabilities: DEFAULT_CAPABILITIES,
    policies: {},
    settings: {
      defaultLocationId: "gid://shopify/Location/100",
      autoSyncInventory: true,
    },
    last_synced_at: "2026-12-22T10:00:00Z",
    last_error: null,
    auth_error: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-22T10:00:00Z",
    ...overrides,
  };
}

function makeEbayConn(
  overrides: Partial<MarketplaceConnectionRecord> = {}
): MarketplaceConnectionRecord {
  return {
    id: "conn-ebay-ca",
    business_id: "biz-1",
    provider: "ebay",
    region: "CA",
    status: "connected",
    account_identifier: "ca-seller",
    currency: "CAD",
    capabilities: DEFAULT_CAPABILITIES,
    policies: {},
    settings: {},
    last_synced_at: "2026-12-22T10:00:00Z",
    last_error: null,
    auth_error: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-22T10:00:00Z",
    ...overrides,
  };
}

describe("Shopify GraphQL mapping inspection & exact SKU lookup", () => {
  it("retrieves verified product, variant, inventory item, and location IDs", async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          data: {
            product: {
              id: "gid://shopify/Product/111",
              handle: "charizard-ex",
              status: "ACTIVE",
              variants: {
                nodes: [
                  {
                    id: "gid://shopify/ProductVariant/222",
                    sku: "DL-POK-125",
                    inventoryQuantity: 2,
                    inventoryItem: {
                      id: "gid://shopify/InventoryItem/333",
                      tracked: true,
                      inventoryLevels: {
                        nodes: [{ location: { id: "gid://shopify/Location/100" } }],
                      },
                    },
                  },
                ],
              },
            },
          },
        }),
        { status: 200 }
      )) as unknown as typeof fetch;

    const res = await fetchShopifyProductMapping(
      "my-card-shop.myshopify.com",
      "token",
      "gid://shopify/Product/111",
      "DL-POK-125",
      mockFetch
    );
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({
      productId: "gid://shopify/Product/111",
      variantId: "gid://shopify/ProductVariant/222",
      inventoryItemId: "gid://shopify/InventoryItem/333",
      locationIds: ["gid://shopify/Location/100"],
    });
  });

  it("refuses to guess when multiple Shopify variants share the same SKU", async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          data: {
            productVariants: {
              nodes: [
                {
                  id: "gid://shopify/ProductVariant/1",
                  sku: "DUP-SKU",
                  product: { id: "gid://shopify/Product/1", handle: "a", status: "ACTIVE" },
                  inventoryItem: { id: "gid://shopify/InventoryItem/1", tracked: true },
                },
                {
                  id: "gid://shopify/ProductVariant/2",
                  sku: "DUP-SKU",
                  product: { id: "gid://shopify/Product/2", handle: "b", status: "ACTIVE" },
                  inventoryItem: { id: "gid://shopify/InventoryItem/2", tracked: true },
                },
              ],
            },
          },
        }),
        { status: 200 }
      )) as unknown as typeof fetch;

    const res = await findShopifyProductBySku(
      "my-card-shop.myshopify.com",
      "token",
      "DUP-SKU",
      mockFetch
    );
    expect(res.ok).toBe(true);
    expect(res.data?.match).toBeNull();
    expect(res.data?.ambiguousCount).toBe(2);
  });
});

describe("Duplicate listing reconciliation", () => {
  it("separates duplicate DB pointers (Case A) from distinct external listings (Case B) and preserves cross-store listings (Case C)", () => {
    const plan = planDuplicateListingReconciliation([
      // Case A: Two DB rows pointing to the exact same Shopify product on Store 1
      {
        id: "row-broken",
        connection_id: "conn-shopify-1",
        inventory_item_id: "inv-1",
        external_listing_id: "gid://shopify/Product/500",
        external_product_id: null,
        external_variant_id: null,
        status: "active",
        metadata: {},
      },
      {
        id: "row-complete",
        connection_id: "conn-shopify-1",
        inventory_item_id: "inv-1",
        external_listing_id: "gid://shopify/Product/500",
        external_product_id: "gid://shopify/Product/500",
        external_variant_id: "gid://shopify/ProductVariant/501",
        status: "active",
        metadata: {
          shopifyInventoryItemId: "gid://shopify/InventoryItem/502",
          shopifyLocationId: "gid://shopify/Location/100",
        },
      },
      // Case C: Legitimate listing for inv-1 on Store 2 (must NOT be flagged!)
      {
        id: "row-store-2",
        connection_id: "conn-shopify-2",
        inventory_item_id: "inv-1",
        external_listing_id: "gid://shopify/Product/999",
        status: "active",
        metadata: { shopifyInventoryItemId: "gid://shopify/InventoryItem/999" },
      },
      // Case B: Two distinct external listings for inv-2 on Store 1 (manual review only)
      {
        id: "row-dup-ext-1",
        connection_id: "conn-shopify-1",
        inventory_item_id: "inv-2",
        external_listing_id: "gid://shopify/Product/600",
        status: "active",
        metadata: {},
      },
      {
        id: "row-dup-ext-2",
        connection_id: "conn-shopify-1",
        inventory_item_id: "inv-2",
        external_listing_id: "gid://shopify/Product/601",
        status: "active",
        metadata: {},
      },
    ]);

    expect(plan.dbPointerDuplicates).toHaveLength(1);
    expect(plan.dbPointerDuplicates[0].keepListingId).toBe("row-complete");
    expect(plan.dbPointerDuplicates[0].archiveListingIds).toEqual(["row-broken"]);

    expect(plan.distinctExternalDuplicates).toHaveLength(1);
    expect(plan.distinctExternalDuplicates[0].inventoryItemId).toBe("inv-2");
    expect(plan.distinctExternalDuplicates[0].externalListingIds).toEqual([
      "gid://shopify/Product/600",
      "gid://shopify/Product/601",
    ]);
  });
});

describe("Listing reconciliation tool & scan inventory matching", () => {
  it("identifies missing external listings, mapping errors, unlinked products, quantity mismatches and manual review", () => {
    const report = buildListingReconciliationReport({
      connectionId: "conn-shopify-1",
      provider: "shopify",
      accountLabel: "My Card Shop",
      internalListings: [
        {
          id: "l-missing",
          connection_id: "conn-shopify-1",
          inventory_item_id: "inv-1",
          sku: "DL-1",
          title: "Missing Card",
          external_listing_id: "gid://shopify/Product/900",
          external_product_id: "gid://shopify/Product/900",
          external_variant_id: "gid://shopify/ProductVariant/901",
          status: "active",
          quantity: 1,
          metadata: { shopifyInventoryItemId: "gid://shopify/InventoryItem/902" },
          inventory: {
            id: "inv-1",
            sku: "DL-1",
            card_name: "Missing Card",
            quantity: 1,
            reserved_quantity: 0,
          },
        },
        {
          id: "l-mismatch",
          connection_id: "conn-shopify-1",
          inventory_item_id: "inv-2",
          sku: "DL-2",
          title: "Qty Card",
          external_listing_id: "gid://shopify/Product/100",
          external_product_id: "gid://shopify/Product/100",
          external_variant_id: null,
          status: "active",
          quantity: 1,
          metadata: {}, // missing variant + inventory mapping
          inventory: {
            id: "inv-2",
            sku: "DL-2",
            card_name: "Qty Card",
            quantity: 3,
            reserved_quantity: 0,
          },
        },
        {
          id: "l-a",
          connection_id: "conn-shopify-1",
          inventory_item_id: "inv-3",
          sku: "DL-3",
          title: "Multi Card",
          external_listing_id: "gid://shopify/Product/200",
          external_product_id: "gid://shopify/Product/200",
          external_variant_id: "gid://shopify/ProductVariant/2001",
          status: "active",
          quantity: 1,
          metadata: { shopifyInventoryItemId: "gid://shopify/InventoryItem/2002" },
          inventory: {
            id: "inv-3",
            sku: "DL-3",
            card_name: "Multi Card",
            quantity: 1,
            reserved_quantity: 0,
          },
        },
        {
          id: "l-b",
          connection_id: "conn-shopify-1",
          inventory_item_id: "inv-3",
          sku: "DL-3",
          title: "Multi Card duplicate",
          external_listing_id: "gid://shopify/Product/201",
          external_product_id: "gid://shopify/Product/201",
          external_variant_id: "gid://shopify/ProductVariant/2011",
          status: "active",
          quantity: 1,
          metadata: { shopifyInventoryItemId: "gid://shopify/InventoryItem/2012" },
          inventory: {
            id: "inv-3",
            sku: "DL-3",
            card_name: "Multi Card",
            quantity: 1,
            reserved_quantity: 0,
          },
        },
      ],
      externalListings: [
        {
          connectionId: "conn-shopify-1",
          provider: "shopify",
          externalId: "gid://shopify/Product/100",
          productId: "gid://shopify/Product/100",
          sku: "DL-2",
          title: "Qty Card",
          status: "ACTIVE",
          quantity: 2,
        },
        {
          connectionId: "conn-shopify-1",
          provider: "shopify",
          externalId: "gid://shopify/Product/200",
          productId: "gid://shopify/Product/200",
          sku: "DL-3",
          title: "Multi Card",
          status: "ACTIVE",
          quantity: 1,
        },
        {
          connectionId: "conn-shopify-1",
          provider: "shopify",
          externalId: "gid://shopify/Product/300",
          productId: "gid://shopify/Product/300",
          sku: "UNLINKED-SKU",
          title: "Unlinked Product",
          status: "ACTIVE",
          quantity: 1,
        },
      ],
    });

    expect(report.summary.missingExternalListings).toBe(2);
    expect(report.summary.incorrectInventoryMappings).toBe(1);
    expect(report.summary.unlinkedMarketplaceProducts).toBe(1);
    expect(report.summary.quantityMismatches).toBeGreaterThanOrEqual(1);
    expect(report.summary.manualReview).toBe(1);
  });

  it("matches repeated scans only for the exact same condition, finish, language and printing", () => {
    const base: MergeInventoryRecord = {
      id: "inv-1",
      sku: "DL-1",
      card_name: "Mega Greninja ex",
      game_slug: "pokemon",
      card_catalog_id: "cat-1",
      set_name: "Chaos Rising",
      card_number: "022/86",
      rarity: "Double Rare",
      finish: "holofoil",
      printing: "normal",
      edition: null,
      language: "en",
      condition: "near_mint",
      currency: "USD",
      quantity: 1,
      reserved_quantity: 0,
    };
    expect(
      findExactInventoryVariantMatch([base], { ...base, id: "scan", quantity: 1 })
    ).not.toBeNull();
    expect(
      findExactInventoryVariantMatch([base], {
        ...base,
        id: "scan",
        condition: "lightly_played",
      })
    ).toBeNull();
    expect(
      findExactInventoryVariantMatch([base], {
        ...base,
        id: "scan",
        finish: "reverse_holo",
      })
    ).toBeNull();
    expect(
      findExactInventoryVariantMatch([base], {
        ...base,
        id: "scan",
        finish: "unknown",
      })
    ).toBeNull();
  });
});

describe("eBay EBAY_CA business policy validation", () => {
  const caPolicies: EbayBusinessPolicyRecord[] = [
    {
      id: "p1",
      business_id: "biz-1",
      connection_id: "conn-ebay-ca",
      marketplace_id: "EBAY_CA",
      policy_type: "fulfillment",
      policy_id: "ship-ca-1",
      name: "Canada Standard",
      description: null,
      category_types: [],
      policy_details: {},
      synced_at: "2026-12-22T00:00:00Z",
      created_at: "2026-12-22T00:00:00Z",
      updated_at: "2026-12-22T00:00:00Z",
    },
    {
      id: "p2",
      business_id: "biz-1",
      connection_id: "conn-ebay-ca",
      marketplace_id: "EBAY_CA",
      policy_type: "return",
      policy_id: "ret-ca-1",
      name: "30 Day CA",
      description: null,
      category_types: [],
      policy_details: {},
      synced_at: "2026-12-22T00:00:00Z",
      created_at: "2026-12-22T00:00:00Z",
      updated_at: "2026-12-22T00:00:00Z",
    },
    {
      id: "p3",
      business_id: "biz-1",
      connection_id: "conn-ebay-ca",
      marketplace_id: "EBAY_CA",
      policy_type: "payment",
      policy_id: "pay-ca-1",
      name: "Immediate Pay CA",
      description: null,
      category_types: [],
      policy_details: {},
      synced_at: "2026-12-22T00:00:00Z",
      created_at: "2026-12-22T00:00:00Z",
      updated_at: "2026-12-22T00:00:00Z",
    },
  ];

  it("flags missing policies for EBAY_CA and provides Seller Hub URL", () => {
    const check = validateEbayConnectionPolicies({
      connection: makeEbayConn({ policies: {} }),
      cachedPolicies: caPolicies,
    });
    expect(check.valid).toBe(false);
    expect(check.marketplaceId).toBe("EBAY_CA");
    expect(check.missingTypes).toEqual(["fulfillment", "return", "payment"]);
    expect(check.sellerHubPoliciesUrl).toContain("ebay.ca");
  });

  it("detects cross-marketplace incompatible policy IDs (e.g. EBAY_US policy on EBAY_CA)", () => {
    const check = validateEbayConnectionPolicies({
      connection: makeEbayConn({
        policies: {
          shippingPolicyId: "ship-us-999",
          returnPolicyId: "ret-ca-1",
          paymentPolicyId: "pay-ca-1",
          merchantLocationKey: "MAIN_CA",
        },
      }),
      cachedPolicies: caPolicies,
    });
    expect(check.valid).toBe(false);
    expect(check.incompatibleTypes).toEqual(["fulfillment"]);
  });

  it("passes when all EBAY_CA policies and merchant location are valid", () => {
    const check = validateEbayConnectionPolicies({
      connection: makeEbayConn({
        policies: {
          shippingPolicyId: "ship-ca-1",
          returnPolicyId: "ret-ca-1",
          paymentPolicyId: "pay-ca-1",
          merchantLocationKey: "MAIN_CA",
        },
      }),
      cachedPolicies: caPolicies,
    });
    expect(check.valid).toBe(true);
    expect(check.errorMessage).toBeNull();
  });

  it("rejects configured policy IDs when no EBAY_CA policy cache has been synced", () => {
    const check = validateEbayConnectionPolicies({
      connection: makeEbayConn({
        policies: {
          shippingPolicyId: "ship-ca-1",
          returnPolicyId: "ret-ca-1",
          paymentPolicyId: "pay-ca-1",
          merchantLocationKey: "MAIN_CA",
        },
      }),
      cachedPolicies: [],
    });
    expect(check.valid).toBe(false);
    expect(check.incompatibleTypes).toEqual([
      "fulfillment",
      "return",
      "payment",
    ]);
  });

  it("applies saved account-level policies instead of a stale selling-profile policy", () => {
    const connection = makeEbayConn({
      policies: {
        shippingPolicyId: "ship-ca-1",
        returnPolicyId: "ret-ca-1",
        paymentPolicyId: "pay-ca-1",
        merchantLocationKey: "MAIN_CA",
      },
    });
    const staleProfile = {
      id: "prof-1",
      business_id: "biz-1",
      connection_id: "conn-ebay-ca",
      name: "Stale CA profile",
      marketplace_id: "EBAY_CA",
      fulfillment_policy_id: "ship-us-999",
      return_policy_id: "ret-us-999",
      payment_policy_id: "pay-us-999",
      inventory_location_id: null,
      merchant_location_key: null,
      listing_category_id: "183454",
      pricing_strategy: "use_listing_price" as const,
      pricing_adjustment: 0,
      floor_price: null,
      default_game_slug: null,
      default_inventory_category: null,
      default_listing_type: "fixed_price" as const,
      is_default: true,
      is_archived: false,
      listing_preferences: {},
      created_at: "2026-12-20T00:00:00Z",
      updated_at: "2026-12-20T00:00:00Z",
    };
    const results = validateEbayListingBatch({
      connection,
      hasValidCredentials: true,
      profile: staleProfile,
      marketplaceId: "EBAY_CA",
      cachedPolicies: caPolicies,
      items: [
        {
          id: "inv-1",
          sku: "DL-POK-1",
          card_name: "Pikachu",
          game_slug: "pokemon",
          set_name: "151",
          card_number: "025/165",
          rarity: "Common",
          finish: "Normal",
          condition: "near_mint",
          language: "en",
          quantity: 1,
          reserved_quantity: 0,
          listing_price: 10,
          estimated_market_value: 10,
          currency: "CAD",
        },
      ],
    });
    expect(results[0].valid).toBe(true);
    expect(results[0].preview.fulfillmentPolicyId).toBe("ship-ca-1");
    expect(results[0].preview.returnPolicyId).toBe("ret-ca-1");
    expect(results[0].preview.paymentPolicyId).toBe("pay-ca-1");
  });
});

describe("Marketplace health status & consolidated error reporting", () => {
  it("never reports connected when essential configuration is missing", () => {
    expect(
      computeMarketplaceHealthStatus({
        connectionStatus: "connected",
        hasValidCredentials: true,
        hasConfigBlocker: true,
        hasOperationalFailure: false,
        isSyncing: false,
      })
    ).toBe("configuration_required");

    const ebayReport = evaluateConnectionDiagnostics({
      connection: makeEbayConn({ policies: {} }),
      hasValidCredentials: true,
      listings: [],
      pendingSyncJobs: 0,
      failedSyncJobs: 0,
      cachedEbayPolicies: [],
    });
    expect(ebayReport.healthStatus).toBe("configuration_required");
    expect(ebayReport.issues.some((i) => i.code === "ebay_policies_missing")).toBe(
      true
    );
  });

  it("reports Shopify mapping, quantity mismatch, and duplicate DB issues in diagnostics", () => {
    const report = evaluateConnectionDiagnostics({
      connection: makeShopifyConn(),
      hasValidCredentials: true,
      listings: [
        {
          id: "l-1",
          connection_id: "conn-shopify-1",
          inventory_item_id: "inv-1",
          sku: "DL-1",
          title: "Charizard ex",
          external_listing_id: "gid://shopify/Product/1",
          status: "active",
          quantity: 3,
          metadata: {}, // missing shopifyInventoryItemId!
          inventory: {
            id: "inv-1",
            sku: "DL-1",
            card_name: "Charizard ex",
            quantity: 2,
            reserved_quantity: 0,
          },
        },
      ],
      pendingSyncJobs: 0,
      failedSyncJobs: 1,
    });

    expect(report.healthStatus).toBe("needs_attention");
    expect(report.counts.missingMappings).toBe(1);
    expect(report.counts.quantityMismatches).toBe(1);
    expect(
      report.issues.some((i) => i.code === "shopify_mapping_missing")
    ).toBe(true);
    expect(report.issues.some((i) => i.code === "quantity_mismatch")).toBe(true);
  });

  it("consolidates repeated marketplace errors into grouped issues in Inventory Cleanup", () => {
    const report = buildInventoryCleanupReport({
      records: [
        {
          id: "inv-1",
          sku: "DL-1",
          card_name: "Charizard ex",
          game_slug: "pokemon",
          condition: "near_mint",
          quantity: 2,
          reserved_quantity: 0,
          acquisition_cost: 5,
        },
        {
          id: "inv-2",
          sku: "DL-2",
          card_name: "Pikachu",
          game_slug: "pokemon",
          condition: "near_mint",
          quantity: 2,
          reserved_quantity: 0,
          acquisition_cost: 1,
        },
      ],
      listings: [
        {
          id: "l-1",
          connection_id: "conn-shopify-1",
          inventory_item_id: "inv-1",
          title: "Charizard ex",
          provider: "shopify",
          shop_domain: "my-card-shop.myshopify.com",
          status: "active",
          quantity: 2,
          last_error:
            "Shopify listing is missing its inventory item mapping. Republish it in Shopify.",
        },
        {
          id: "l-2",
          connection_id: "conn-shopify-1",
          inventory_item_id: "inv-2",
          title: "Pikachu",
          provider: "shopify",
          shop_domain: "my-card-shop.myshopify.com",
          status: "active",
          quantity: 2,
          last_error:
            "Shopify listing is missing its inventory item mapping. Republish it in Shopify.",
        },
      ],
    });

    expect(report.consolidatedMarketplaceIssues).toHaveLength(1);
    expect(report.consolidatedMarketplaceIssues[0]).toMatchObject({
      code: "shopify_mapping_missing",
      title: "Shopify Inventory Mapping Missing",
      affectedCount: 2,
      fixAction: "repair_shopify_mappings",
      fixLabel: "Repair Connection",
    });
  });
});
