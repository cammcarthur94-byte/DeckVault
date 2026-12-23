import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createFakeSupabase } from "./helpers/fake-supabase";
import { encryptMarketplaceToken } from "@/lib/marketplaces/crypto";

vi.mock("@/lib/marketplaces/credentials", () => ({
  getValidEbayAccessToken: vi.fn(),
}));
vi.mock("@/lib/marketplaces/ebay-api", () => ({
  createEbayItemDraft: vi.fn(),
  createOrUpdateEbayOffer: vi.fn(),
  fetchEbayOrders: vi.fn(),
  fetchEbayPoliciesForMarketplace: vi.fn(),
  publishEbayOffer: vi.fn(),
  updateEbayOfferQuantity: vi.fn(),
  upsertEbayInventoryItem: vi.fn(),
  withdrawEbayOffer: vi.fn(),
  createEbayInventoryLocation: vi.fn(),
  fetchEbayInventoryLocations: vi.fn(),
  createOrUpdateEbayPolicy: vi.fn(),
}));
vi.mock("@/lib/marketplaces/shopify-api", () => ({
  createShopifyCardProduct: vi.fn(),
  fetchShopifyLocations: vi.fn(),
  fetchShopifyOrders: vi.fn(),
  fetchShopifyProductMapping: vi.fn(),
  fetchShopifyPublications: vi.fn(),
  fetchShopifyShopInfo: vi.fn(),
  findShopifyProductBySku: vi.fn(),
  publishShopifyProductToPublications: vi.fn(),
  refreshShopifyAccessToken: vi.fn(),
  setShopifyInventoryQuantity: vi.fn(),
  updateShopifyCardProduct: vi.fn(),
  archiveShopifyProduct: vi.fn(),
}));
vi.mock("@/lib/inventory/stock", () => ({
  queueInventorySyncForItem: vi.fn(async () => ({
    ok: true,
    availableQuantity: 5,
    queued: [],
    skipped: [],
  })),
}));
vi.mock("@/lib/inventory/sync-worker", () => ({
  processInventorySyncQueue: vi.fn(async () => ({
    processed: 0,
    completed: 0,
    failed: 0,
    retried: 0,
    errors: [],
  })),
}));

import { getValidEbayAccessToken } from "@/lib/marketplaces/credentials";
import {
  createOrUpdateEbayOffer,
  publishEbayOffer,
  upsertEbayInventoryItem,
} from "@/lib/marketplaces/ebay-api";
import {
  archiveShopifyProduct,
  createShopifyCardProduct,
  findShopifyProductBySku,
  publishShopifyProductToPublications,
  updateShopifyCardProduct,
} from "@/lib/marketplaces/shopify-api";
import {
  finishMarketplaceSyncJob,
  startMarketplaceSyncJob,
} from "@/lib/marketplaces/sync-jobs";
import {
  acquireMarketplacePublishClaim,
  buildPublishIdempotencyKey,
  updateMarketplacePublishClaim,
} from "@/lib/marketplaces/publish-claims";
import {
  publishSingleEbayListingRow,
  publishValidatedEbayListings,
  revalidateEbayConnectionListings,
  validateEbayConnectionPolicies,
} from "@/lib/marketplaces/ebay-workflows";
import { publishInventoryItemToShopify } from "@/lib/marketplaces/shopify-workflows";
import { resolveDuplicateMarketplaceListings } from "@/lib/inventory/duplicate-listing-resolution";
import type {
  EbayBusinessPolicyRecord,
  EbayListingValidationItem,
  MarketplaceConnectionRecord,
} from "@/lib/marketplaces/types";

const mockEbayToken = vi.mocked(getValidEbayAccessToken);
const mockUpsertInv = vi.mocked(upsertEbayInventoryItem);
const mockOffer = vi.mocked(createOrUpdateEbayOffer);
const mockPublishOffer = vi.mocked(publishEbayOffer);
const mockCreateShopify = vi.mocked(createShopifyCardProduct);
const mockUpdateShopify = vi.mocked(updateShopifyCardProduct);
const mockFindShopifySku = vi.mocked(findShopifyProductBySku);
const mockPublishShopifyCatalogs = vi.mocked(publishShopifyProductToPublications);
const mockArchiveShopify = vi.mocked(archiveShopifyProduct);

const BIZ = "biz-1";
const SHOP_CONN = "conn-shop";
const EBAY_CONN = "conn-ebay";
const ITEM = "inv-1";

function ebayConnection(
  overrides: Partial<MarketplaceConnectionRecord> = {}
): MarketplaceConnectionRecord {
  return {
    id: EBAY_CONN,
    business_id: BIZ,
    provider: "ebay",
    region: "CA",
    status: "connected",
    account_identifier: "test-seller",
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
    policies: {
      shippingPolicyId: "FUL-CA",
      returnPolicyId: "RET-CA",
      paymentPolicyId: "PAY-CA",
      merchantLocationKey: "LOC-CA",
    },
    last_synced_at: "2026-12-20T00:00:00Z",
    last_error: null,
    created_at: "2026-12-20T00:00:00Z",
    updated_at: "2026-12-20T00:00:00Z",
    ...overrides,
  };
}

function policyRows(): EbayBusinessPolicyRecord[] {
  const base = {
    business_id: BIZ,
    connection_id: EBAY_CONN,
    marketplace_id: "EBAY_CA",
    description: null,
    category_types: [],
    policy_details: {},
    synced_at: "2026-12-20T00:00:00Z",
    created_at: "2026-12-20T00:00:00Z",
    updated_at: "2026-12-20T00:00:00Z",
  };
  return [
    { ...base, id: "p1", policy_type: "fulfillment", policy_id: "FUL-CA", name: "Shipping" },
    { ...base, id: "p2", policy_type: "return", policy_id: "RET-CA", name: "Returns" },
    { ...base, id: "p3", policy_type: "payment", policy_id: "PAY-CA", name: "Payment" },
  ];
}

function ebayValidation(sku = "SKU-NEW"): EbayListingValidationItem {
  return {
    inventoryItemId: ITEM,
    sku,
    cardName: "Pikachu ex",
    valid: true,
    missingRequirements: [],
    warnings: [],
    preview: {
      title: "Pikachu ex 057/191 NM",
      description: "<p>Pikachu ex</p>",
      marketplaceId: "EBAY_CA",
      categoryId: "183454",
      condition: "LIKE_NEW",
      quantity: 1,
      price: 10,
      currency: "CAD",
      merchantLocationKey: "LOC-CA",
      fulfillmentPolicyId: "FUL-CA",
      returnPolicyId: "RET-CA",
      paymentPolicyId: "PAY-CA",
      itemSpecifics: { "Card Name": ["Pikachu ex"] },
    },
  };
}

function ebayListingRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "ebay-row-1",
    business_id: BIZ,
    connection_id: EBAY_CONN,
    inventory_item_id: ITEM,
    marketplace_id: "EBAY_CA",
    external_offer_id: "OFFER-1",
    external_listing_id: "LISTING-1",
    sku: "SKU-OLD",
    title: "Old title",
    listing_price: 8,
    currency: "CAD",
    quantity: 1,
    status: "active",
    applied_policies: {},
    validation_errors: [],
    metadata: {},
    last_error: null,
    updated_at: "2026-12-20T00:00:00Z",
    ...overrides,
  };
}

function shopifyTables() {
  return {
    marketplace_connections: [
      {
        id: SHOP_CONN,
        business_id: BIZ,
        provider: "shopify",
        status: "connected",
        shop_domain: "test-store.myshopify.com",
        currency: "CAD",
        settings: { selectedPublicationIds: [] },
        created_at: "2026-12-20T00:00:00Z",
        updated_at: "2026-12-20T00:00:00Z",
      },
    ],
    marketplace_credentials: [
      {
        id: "cred-1",
        business_id: BIZ,
        connection_id: SHOP_CONN,
        encrypted_access_token: encryptMarketplaceToken("shpat_test_token"),
        access_token_expires_at: null,
        encrypted_refresh_token: null,
      },
    ],
    inventory_items: [
      {
        id: ITEM,
        business_id: BIZ,
        sku: "SHOP-SKU-OLD",
        card_name: "Pikachu ex",
        game_slug: "pokemon",
        set_name: "Surging Sparks",
        set_code: "SV08",
        card_number: "057/191",
        rarity: "Double rare",
        finish: "Holofoil",
        printing: "Standard",
        edition: null,
        language: "en",
        condition: "near_mint",
        quantity: 5,
        reserved_quantity: 1,
        sold_quantity: 0,
        acquisition_cost: 2,
        listing_price: 6,
        estimated_market_value: 5,
        currency: "CAD",
        image_url: null,
        marketplace_listing_id: null,
        listing_status: "listed",
      },
    ],
    marketplace_listings: [] as Record<string, unknown>[],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockEbayToken.mockResolvedValue({ ok: true, accessToken: "ebay-token" } as never);
  mockUpsertInv.mockResolvedValue({ ok: true } as never);
  mockOffer.mockResolvedValue({ ok: true, data: { offerId: "OFFER-1" } } as never);
  mockPublishOffer.mockResolvedValue({
    ok: true,
    data: { listingId: "LISTING-1" },
  } as never);
  mockCreateShopify.mockResolvedValue({
    ok: true,
    data: {
      productId: "gid://shopify/Product/77",
      variantId: "gid://shopify/ProductVariant/77",
      inventoryItemId: "gid://shopify/InventoryItem/77",
      handle: "pikachu-ex",
      status: "ACTIVE",
    },
  } as never);
  mockUpdateShopify.mockResolvedValue({
    ok: true,
    data: {
      productId: "gid://shopify/Product/77",
      variantId: "gid://shopify/ProductVariant/77",
      inventoryItemId: "gid://shopify/InventoryItem/77",
      handle: "pikachu-ex",
      status: "ACTIVE",
    },
  } as never);
  mockFindShopifySku.mockResolvedValue({
    ok: true,
    data: { match: null },
  } as never);
  mockPublishShopifyCatalogs.mockResolvedValue({ ok: true } as never);
  mockArchiveShopify.mockResolvedValue({ ok: true, data: { archived: true } } as never);
});

describe("marketplace sync jobs", () => {
  it("recovers stale running jobs and blocks parallel running jobs", async () => {
    const fake = createFakeSupabase({
      tables: {
        marketplace_sync_jobs: [
          {
            id: "job-stale",
            business_id: BIZ,
            connection_id: SHOP_CONN,
            provider: "shopify",
            job_type: "orders",
            status: "running",
            started_at: "2020-01-01T00:00:00Z",
            updated_at: "2020-01-01T00:00:00Z",
          },
        ],
      },
    });

    const first = await startMarketplaceSyncJob(fake.client, {
      businessId: BIZ,
      connectionId: SHOP_CONN,
      provider: "shopify",
      jobType: "orders",
    });
    expect(first.ok).toBe(true);
    expect(first.staleRecovered).toBe(1);
    expect(fake.tables.marketplace_sync_jobs.find((j) => j.id === "job-stale")).toMatchObject({
      status: "failed",
    });

    const second = await startMarketplaceSyncJob(fake.client, {
      businessId: BIZ,
      connectionId: SHOP_CONN,
      provider: "shopify",
      jobType: "orders",
    });
    expect(second.ok).toBe(false);
    expect(second.inProgress).toBe(true);
    expect(fake.tables.marketplace_sync_jobs.filter((j) => j.status === "running")).toHaveLength(1);

    const finished = await finishMarketplaceSyncJob(fake.client, {
      businessId: BIZ,
      jobId: first.jobId!,
      status: "completed",
      summary: { processed: 2 },
    });
    expect(finished.ok).toBe(true);
    expect(fake.tables.marketplace_sync_jobs.find((j) => j.id === first.jobId)).toMatchObject({
      status: "completed",
      summary: { processed: 2 },
    });
  });

  it("returns an error when the sync job insert fails instead of ignoring it", async () => {
    const makeBuilder = () => {
      let mode: "update" | "insert" | "select" = "select";
      const builder: Record<string, unknown> = {};
      for (const method of ["select", "update", "insert", "eq", "lte", "limit", "maybeSingle", "single"]) {
        builder[method] = (...args: unknown[]) => {
          if (method === "update") mode = "update";
          if (method === "insert") mode = "insert";
          void args;
          return builder;
        };
      }
      (builder as { then: (resolve: (value: unknown) => unknown) => unknown }).then = (
        resolve
      ) =>
        Promise.resolve(
          mode === "insert"
            ? { data: null, error: { message: "permission denied for marketplace_sync_jobs" } }
            : { data: mode === "update" ? [] : null, error: null }
        ).then(resolve);
      return builder;
    };
    const brokenClient = { from: () => makeBuilder() } as unknown as SupabaseClient;

    const res = await startMarketplaceSyncJob(brokenClient, {
      businessId: BIZ,
      connectionId: SHOP_CONN,
      provider: "shopify",
      jobType: "orders",
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain("permission denied");
  });
});

describe("marketplace publishing claims", () => {
  it("blocks an active claim and safely reclaims it with persistent external IDs", async () => {
    const fake = createFakeSupabase({ tables: { marketplace_publish_claims: [] } });
    const key = buildPublishIdempotencyKey({
      provider: "ebay",
      connectionId: EBAY_CONN,
      marketplaceId: "EBAY_CA",
      inventoryItemId: ITEM,
      mode: "publish",
    });
    const first = await acquireMarketplacePublishClaim(fake.client, {
      businessId: BIZ,
      connectionId: EBAY_CONN,
      provider: "ebay",
      marketplaceId: "EBAY_CA",
      inventoryItemId: ITEM,
      sku: "SKU-1",
      idempotencyKey: key,
    });
    expect(first.ok).toBe(true);

    const concurrent = await acquireMarketplacePublishClaim(fake.client, {
      businessId: BIZ,
      connectionId: EBAY_CONN,
      provider: "ebay",
      marketplaceId: "EBAY_CA",
      inventoryItemId: ITEM,
      sku: "SKU-1",
      idempotencyKey: key,
    });
    expect(concurrent.ok).toBe(false);
    expect(concurrent.inProgress).toBe(true);

    await updateMarketplacePublishClaim(fake.client, {
      businessId: BIZ,
      claimId: first.claim!.id,
      patch: { status: "failed", external_offer_id: "OFFER-SAVED", last_error: "interrupted" },
    });

    const retry = await acquireMarketplacePublishClaim(fake.client, {
      businessId: BIZ,
      connectionId: EBAY_CONN,
      provider: "ebay",
      marketplaceId: "EBAY_CA",
      inventoryItemId: ITEM,
      sku: "SKU-1",
      idempotencyKey: key,
    });
    expect(retry.ok).toBe(true);
    expect(retry.reclaimed).toBe(true);
    expect(retry.claim?.attempts).toBe(2);
    expect(retry.claim?.external_offer_id).toBe("OFFER-SAVED");
    expect(fake.tables.marketplace_publish_claims).toHaveLength(1);
    expect(fake.tables.marketplace_publish_claims[0]).toMatchObject({
      status: "claimed",
      last_error: null,
    });
  });
});

describe("eBay publishing duplicate prevention and retries", () => {
  it("repeated publishing updates one existing listing and SKU changes do not duplicate", async () => {
    const fake = createFakeSupabase({
      tables: {
        marketplace_listings: [ebayListingRow()],
        marketplace_publish_claims: [],
        marketplace_sync_logs: [],
      },
    });
    const conn = ebayConnection();

    const first = await publishValidatedEbayListings(fake.client, {
      businessId: BIZ,
      connection: conn,
      profileId: null,
      validations: [ebayValidation("SKU-NEW")],
    });
    expect(first.failedCount).toBe(0);
    expect(first.publishedCount).toBe(1);

    const second = await publishValidatedEbayListings(fake.client, {
      businessId: BIZ,
      connection: conn,
      profileId: null,
      validations: [ebayValidation("SKU-NEW-2")],
    });
    expect(second.failedCount).toBe(0);
    expect(second.publishedCount).toBe(1);

    expect(fake.tables.marketplace_listings).toHaveLength(1);
    expect(fake.tables.marketplace_listings[0]).toMatchObject({
      id: "ebay-row-1",
      external_offer_id: "OFFER-1",
      external_listing_id: "LISTING-1",
      sku: "SKU-NEW-2",
      status: "active",
    });
    expect(mockOffer).toHaveBeenCalledTimes(2);
    expect(mockOffer.mock.calls.every(([args]) => args.existingOfferId === "OFFER-1")).toBe(true);
    expect(mockPublishOffer).not.toHaveBeenCalled();
    expect(fake.tables.marketplace_publish_claims).toHaveLength(1);
  });

  it("concurrent publish requests create one offer and one listing row", async () => {
    const fake = createFakeSupabase({
      tables: {
        marketplace_listings: [],
        marketplace_publish_claims: [],
        marketplace_sync_logs: [],
      },
    });
    const conn = ebayConnection();
    const params = {
      businessId: BIZ,
      connection: conn,
      profileId: null,
      validations: [ebayValidation("SKU-ONE")],
    };
    const [a, b] = await Promise.all([
      publishValidatedEbayListings(fake.client, params),
      publishValidatedEbayListings(fake.client, params),
    ]);
    expect(a.failedCount).toBe(0);
    expect(b.failedCount).toBe(0);
    expect(mockOffer).toHaveBeenCalledTimes(2);
    expect(mockOffer.mock.calls[0][0].existingOfferId ?? null).toBeNull();
    expect(mockOffer.mock.calls[1][0].existingOfferId).toBe("OFFER-1");
    expect(mockPublishOffer).toHaveBeenCalledTimes(1);
    expect(fake.tables.marketplace_listings).toHaveLength(1);
    expect(fake.tables.marketplace_listings[0]).toMatchObject({
      external_offer_id: "OFFER-1",
      external_listing_id: "LISTING-1",
      status: "active",
    });
    expect(fake.tables.marketplace_publish_claims).toHaveLength(1);
  });

  it("retries after a publish API failure with the same persisted offer ID", async () => {
    const fake = createFakeSupabase({
      tables: {
        marketplace_listings: [],
        marketplace_publish_claims: [],
        marketplace_sync_logs: [],
      },
    });
    const conn = ebayConnection();
    mockOffer.mockResolvedValue({ ok: true, data: { offerId: "OFFER-RETRY" } } as never);
    mockPublishOffer
      .mockResolvedValueOnce({
        ok: false,
        error: { message: "eBay temporary failure" },
      } as never)
      .mockResolvedValueOnce({
        ok: true,
        data: { listingId: "LISTING-RETRY" },
      } as never);

    const params = {
      businessId: BIZ,
      connection: conn,
      profileId: null,
      validations: [ebayValidation("SKU-RETRY")],
    };
    const first = await publishValidatedEbayListings(fake.client, params);
    expect(first.failedCount).toBe(1);
    expect(fake.tables.marketplace_listings).toHaveLength(0);

    const second = await publishValidatedEbayListings(fake.client, params);
    expect(second.failedCount).toBe(0);
    expect(second.publishedCount).toBe(1);
    expect(mockOffer).toHaveBeenCalledTimes(2);
    expect(mockOffer.mock.calls[0][0].existingOfferId ?? null).toBeNull();
    expect(mockOffer.mock.calls[1][0].existingOfferId).toBe("OFFER-RETRY");
    expect(fake.tables.marketplace_listings).toHaveLength(1);
    expect(fake.tables.marketplace_listings[0]).toMatchObject({
      external_offer_id: "OFFER-RETRY",
      external_listing_id: "LISTING-RETRY",
      status: "active",
    });
  });

  it("stores the offer ID on the local listing before a single-row publish failure", async () => {
    const fake = createFakeSupabase({
      tables: {
        ebay_business_policies: policyRows() as unknown as Record<string, unknown>[],
        marketplace_listings: [
          ebayListingRow({ external_offer_id: null, external_listing_id: null, status: "draft" }),
        ],
        marketplace_publish_claims: [],
      },
    });
    mockOffer.mockResolvedValue({ ok: true, data: { offerId: "OFFER-SINGLE" } } as never);
    mockPublishOffer.mockResolvedValueOnce({
      ok: false,
      error: { message: "publish failed" },
    } as never);

    const res = await publishSingleEbayListingRow(fake.client, {
      businessId: BIZ,
      connection: ebayConnection(),
      listing: {
        id: "ebay-row-1",
        sku: "SKU-OLD",
        title: "Pikachu ex",
        listing_price: 10,
        currency: "CAD",
        quantity: 1,
        marketplace_id: "EBAY_CA",
        external_offer_id: null,
        external_listing_id: null,
        selling_profile_id: null,
      },
      inventoryItem: null,
    });
    expect(res.ok).toBe(false);
    expect(res.offerId).toBe("OFFER-SINGLE");
    expect(fake.tables.marketplace_listings[0]).toMatchObject({
      external_offer_id: "OFFER-SINGLE",
      status: "draft",
    });
  });
});

describe("Shopify publishing duplicate protection", () => {
  it("repeated publishing updates the existing product after a SKU change", async () => {
    const tables = shopifyTables();
    tables.marketplace_listings.push({
      id: "shop-row-1",
      business_id: BIZ,
      connection_id: SHOP_CONN,
      inventory_item_id: ITEM,
      marketplace_id: "SHOPIFY",
      sku: "SHOP-SKU-OLD",
      title: "Old product",
      listing_price: 6,
      currency: "CAD",
      quantity: 4,
      status: "active",
      external_listing_id: "gid://shopify/Product/77",
      external_product_id: "gid://shopify/Product/77",
      external_variant_id: "gid://shopify/ProductVariant/77",
      metadata: {},
      updated_at: "2026-12-20T00:00:00Z",
    });
    const fake = createFakeSupabase({ tables });

    const first = await publishInventoryItemToShopify(fake.client, BIZ, SHOP_CONN, ITEM);
    expect(first.ok).toBe(true);
    expect(first.action).toBe("updated");

    fake.tables.inventory_items[0].sku = "SHOP-SKU-NEW";
    const second = await publishInventoryItemToShopify(fake.client, BIZ, SHOP_CONN, ITEM);
    expect(second.ok).toBe(true);
    expect(second.action).toBe("updated");

    expect(mockCreateShopify).not.toHaveBeenCalled();
    expect(mockUpdateShopify).toHaveBeenCalledTimes(2);
    expect(fake.tables.marketplace_listings).toHaveLength(1);
    expect(fake.tables.marketplace_listings[0]).toMatchObject({
      external_product_id: "gid://shopify/Product/77",
      sku: "SHOP-SKU-NEW",
    });
  });

  it("accepts a listing preclaimed as publishing by the listing route", async () => {
    const tables = shopifyTables();
    tables.marketplace_listings.push({
      id: "shop-row-preclaimed",
      business_id: BIZ,
      connection_id: SHOP_CONN,
      inventory_item_id: ITEM,
      marketplace_id: "SHOPIFY",
      sku: "SHOP-SKU-PRE",
      title: "Old product",
      listing_price: 6,
      currency: "CAD",
      quantity: 4,
      status: "publishing",
      external_listing_id: null,
      external_product_id: null,
      external_variant_id: null,
      metadata: {},
      updated_at: new Date().toISOString(),
    });
    const fake = createFakeSupabase({ tables });

    const result = await publishInventoryItemToShopify(
      fake.client,
      BIZ,
      SHOP_CONN,
      ITEM,
      {
        existingListingId: "shop-row-preclaimed",
        preclaimedListingId: "shop-row-preclaimed",
      }
    );
    expect(result.ok).toBe(true);
    expect(result.action).toBe("created");
    expect(mockCreateShopify).toHaveBeenCalledTimes(1);
    expect(fake.tables.marketplace_listings).toHaveLength(1);
    expect(fake.tables.marketplace_listings[0]).toMatchObject({
      external_product_id: "gid://shopify/Product/77",
      status: "active",
    });
  });

  it("concurrent publishing creates one product and preserves shared inventory quantities", async () => {
    const fake = createFakeSupabase({ tables: shopifyTables() });
    const [a, b] = await Promise.all([
      publishInventoryItemToShopify(fake.client, BIZ, SHOP_CONN, ITEM),
      publishInventoryItemToShopify(fake.client, BIZ, SHOP_CONN, ITEM),
    ]);
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    expect(mockCreateShopify).toHaveBeenCalledTimes(1);
    expect(mockUpdateShopify).toHaveBeenCalledTimes(1);
    expect(fake.tables.marketplace_listings).toHaveLength(1);
    expect(fake.tables.marketplace_listings[0]).toMatchObject({
      external_product_id: "gid://shopify/Product/77",
      status: "active",
      quantity: 4,
    });
    expect(fake.tables.inventory_items[0]).toMatchObject({
      quantity: 5,
      reserved_quantity: 1,
    });
  });
});

describe("eBay configuration verification", () => {
  it("uses account-level policy defaults and merchant location over stale profile values", () => {
    const check = validateEbayConnectionPolicies({
      connection: ebayConnection(),
      profile: {
        marketplace_id: "EBAY_CA",
        fulfillment_policy_id: "STALE-FUL",
        return_policy_id: "STALE-RET",
        payment_policy_id: "STALE-PAY",
        merchant_location_key: "STALE-LOC",
      },
      marketplaceId: "EBAY_CA",
      cachedPolicies: policyRows(),
    });
    expect(check.valid).toBe(true);
    expect(check.missingMerchantLocation).toBe(false);
    expect(check.errorMessage).toBeNull();
  });

  it("clears old policy validation errors after successful configuration", async () => {
    const fake = createFakeSupabase({
      tables: {
        ebay_business_policies: policyRows() as unknown as Record<string, unknown>[],
        marketplace_listings: [
          ebayListingRow({
            external_offer_id: null,
            external_listing_id: null,
            status: "error",
            last_error:
              "Missing Shipping, Return, Payment policy ID(s) for EBAY_CA. Configure policies in Marketplaces.",
          }),
        ],
      },
    });
    const result = await revalidateEbayConnectionListings(fake.client, {
      businessId: BIZ,
      connection: ebayConnection(),
    });
    expect(result.valid).toBe(true);
    expect(result.clearedCount).toBe(1);
    expect(result.remainingCount).toBe(0);
    expect(fake.tables.marketplace_listings[0]).toMatchObject({
      status: "draft",
      last_error: null,
      validation_errors: [],
    });
  });
});

describe("duplicate resolution", () => {
  it("archives only the explicitly selected duplicate after external archive succeeds and keeps shared stock", async () => {
    const tables = shopifyTables();
    tables.marketplace_listings.push(
      {
        id: "keep-row",
        business_id: BIZ,
        connection_id: SHOP_CONN,
        inventory_item_id: ITEM,
        status: "active",
        quantity: 4,
        external_listing_id: "gid://shopify/Product/100",
        external_product_id: "gid://shopify/Product/100",
        external_variant_id: "gid://shopify/ProductVariant/100",
        external_offer_id: null,
        metadata: {},
      },
      {
        id: "extra-row",
        business_id: BIZ,
        connection_id: SHOP_CONN,
        inventory_item_id: ITEM,
        status: "active",
        quantity: 4,
        external_listing_id: "gid://shopify/Product/200",
        external_product_id: "gid://shopify/Product/200",
        external_variant_id: "gid://shopify/ProductVariant/200",
        external_offer_id: null,
        metadata: {},
      }
    );
    const fake = createFakeSupabase({ tables });

    const result = await resolveDuplicateMarketplaceListings(fake.client, {
      businessId: BIZ,
      connectionId: SHOP_CONN,
      inventoryItemId: ITEM,
      keepListingId: "keep-row",
      archiveListingIds: ["extra-row"],
    });
    expect(result.ok).toBe(true);
    expect(result.archivedListingIds).toEqual(["extra-row"]);
    expect(mockArchiveShopify).toHaveBeenCalledTimes(1);
    expect(mockArchiveShopify.mock.calls[0][2]).toBe("gid://shopify/Product/200");
    expect(fake.tables.marketplace_listings.find((r) => r.id === "keep-row")).toMatchObject({
      status: "active",
    });
    expect(fake.tables.marketplace_listings.find((r) => r.id === "extra-row")).toMatchObject({
      status: "ended",
      quantity: 0,
    });
    expect(fake.tables.inventory_items[0]).toMatchObject({
      quantity: 5,
      reserved_quantity: 1,
    });
  });

  it("does not archive any live listing when the external archive fails or no selection is confirmed", async () => {
    const tables = shopifyTables();
    tables.marketplace_listings.push(
      {
        id: "keep-row",
        business_id: BIZ,
        connection_id: SHOP_CONN,
        inventory_item_id: ITEM,
        status: "active",
        quantity: 4,
        external_product_id: "gid://shopify/Product/100",
        external_listing_id: "gid://shopify/Product/100",
        external_variant_id: null,
        external_offer_id: null,
        metadata: {},
      },
      {
        id: "extra-row",
        business_id: BIZ,
        connection_id: SHOP_CONN,
        inventory_item_id: ITEM,
        status: "active",
        quantity: 4,
        external_product_id: "gid://shopify/Product/200",
        external_listing_id: "gid://shopify/Product/200",
        external_variant_id: null,
        external_offer_id: null,
        metadata: {},
      }
    );
    const fake = createFakeSupabase({ tables });
    mockArchiveShopify.mockResolvedValueOnce({
      ok: false,
      error: { message: "Shopify archive failed" },
    } as never);

    const failed = await resolveDuplicateMarketplaceListings(fake.client, {
      businessId: BIZ,
      connectionId: SHOP_CONN,
      inventoryItemId: ITEM,
      keepListingId: "keep-row",
      archiveListingIds: ["extra-row"],
    });
    expect(failed.ok).toBe(false);
    expect(failed.archivedListingIds).toEqual([]);
    expect(fake.tables.marketplace_listings.filter((r) => r.status === "active")).toHaveLength(2);

    const noSelection = await resolveDuplicateMarketplaceListings(fake.client, {
      businessId: BIZ,
      connectionId: SHOP_CONN,
      inventoryItemId: ITEM,
      keepListingId: "keep-row",
      archiveListingIds: ["keep-row"],
    });
    expect(noSelection.ok).toBe(false);
    expect(mockArchiveShopify).toHaveBeenCalledTimes(1);
  });
});
