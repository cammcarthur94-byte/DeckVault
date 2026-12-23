import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createFakeSupabase } from "./helpers/fake-supabase";

vi.mock("@/lib/marketplaces/credentials", () => ({
  getValidSquareAccessToken: vi.fn(),
  getValidWixCredentials: vi.fn(),
}));
vi.mock("@/lib/marketplaces/ebay-workflows", () => ({
  publishSingleEbayListingRow: vi.fn(),
  updateEbayListingQuantity: vi.fn(),
  withdrawSingleEbayListingRow: vi.fn(),
}));
vi.mock("@/lib/marketplaces/shopify-api", () => ({
  archiveShopifyProduct: vi.fn(),
}));
vi.mock("@/lib/marketplaces/shopify-workflows", () => ({
  getValidShopifyConnection: vi.fn(),
  publishInventoryItemToShopify: vi.fn(),
}));
vi.mock("@/lib/marketplaces/square-api", () => ({
  archiveSquareCatalogItem: vi.fn(),
}));
vi.mock("@/lib/marketplaces/square-workflows", () => ({
  publishInventoryItemsToSquare: vi.fn(),
}));
vi.mock("@/lib/marketplaces/wix-api", () => ({
  unpublishWixProduct: vi.fn(),
}));
vi.mock("@/lib/marketplaces/wix-workflows", () => ({
  publishInventoryItemsToWix: vi.fn(),
}));
vi.mock("@/lib/marketplaces/woocommerce-workflows", () => ({
  publishInventoryItemsToWooCommerce: vi.fn(),
}));
vi.mock("@/lib/marketplaces/whatnot-workflows", () => ({
  publishInventoryItemsToWhatnot: vi.fn(),
}));

import {
  archiveRemoteListing,
  publishRemoteListing,
  updateRemoteListing,
  type ListingInventoryItem,
} from "@/lib/marketplaces/listing-management";
import { publishInventoryItemToShopify } from "@/lib/marketplaces/shopify-workflows";
import { updateEbayListingQuantity } from "@/lib/marketplaces/ebay-workflows";
import { archiveShopifyProduct } from "@/lib/marketplaces/shopify-api";
import { getValidShopifyConnection } from "@/lib/marketplaces/shopify-workflows";
import { publishInventoryItemsToWooCommerce } from "@/lib/marketplaces/woocommerce-workflows";
import { publishInventoryItemsToWhatnot } from "@/lib/marketplaces/whatnot-workflows";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import * as squareWorkflows from "@/lib/marketplaces/square-workflows";
import * as wixWorkflows from "@/lib/marketplaces/wix-workflows";

const mockSquarePublish = vi.mocked(squareWorkflows.publishInventoryItemsToSquare);
const mockWixPublish = vi.mocked(wixWorkflows.publishInventoryItemsToWix);
const mockShopifyPublish = vi.mocked(publishInventoryItemToShopify);
const mockEbayQuantity = vi.mocked(updateEbayListingQuantity);
const mockArchiveShopify = vi.mocked(archiveShopifyProduct);
const mockShopifyConnection = vi.mocked(getValidShopifyConnection);
const mockWooPublish = vi.mocked(publishInventoryItemsToWooCommerce);
const mockWhatnotPublish = vi.mocked(publishInventoryItemsToWhatnot);

const fake = createFakeSupabase();
const supabase = fake.client as unknown as SupabaseClient;
const BIZ = "biz-1";

function connection(
  provider: MarketplaceConnectionRecord["provider"],
  overrides: Partial<MarketplaceConnectionRecord> = {}
): MarketplaceConnectionRecord {
  return {
    id: "conn-1",
    business_id: BIZ,
    provider,
    region: "US",
    status: "connected",
    account_identifier: "seller",
    capabilities: {},
    policies: {},
    settings: {},
    ...overrides,
  } as MarketplaceConnectionRecord;
}

const inventoryItem: ListingInventoryItem = {
  id: "inv-1",
  sku: "SKU-1",
  card_name: "Pikachu",
  game_slug: "pokemon",
  condition: "near_mint",
  language: "en",
  quantity: 3,
  reserved_quantity: 0,
  listing_price: 10,
  currency: "USD",
};

const patch = { title: "Pikachu Card", price: 12, quantity: 2 };

describe("listing management remote helpers", () => {
  it("publishes through the real Square workflow and never reports local-only success", async () => {
    mockSquarePublish.mockResolvedValueOnce({
      publishedCount: 1,
      failedCount: 0,
      results: [
        {
          inventoryItemId: "inv-1",
          sku: "SKU-1",
          status: "active",
          catalogItemId: "SQ-ITEM-1",
          variationId: "SQ-VAR-1",
        },
      ],
    });
    const result = await publishRemoteListing(supabase, {
      businessId: BIZ,
      connection: connection("square"),
      listing: { id: "listing-1", status: "draft", title: "Old", sku: "SKU-1" },
      inventoryItem,
      patch,
    });
    expect(result).toMatchObject({
      ok: true,
      externalListingId: "SQ-ITEM-1",
      externalOfferId: "SQ-VAR-1",
    });
    expect(mockSquarePublish).toHaveBeenCalledWith(
      supabase,
      expect.objectContaining({
        businessId: BIZ,
        items: [expect.objectContaining({ id: "inv-1", quantity: 2, listing_price: 12 })],
      })
    );
  });

  it("returns the remote error when a provider publish fails", async () => {
    mockSquarePublish.mockResolvedValueOnce({
      publishedCount: 0,
      failedCount: 1,
      results: [
        {
          inventoryItemId: "inv-1",
          sku: "SKU-1",
          status: "error",
          error: "Square catalog unavailable",
        },
      ],
    });
    const result = await publishRemoteListing(supabase, {
      businessId: BIZ,
      connection: connection("square"),
      listing: { id: "listing-1", status: "draft", title: "Old", sku: "SKU-1" },
      inventoryItem,
      patch,
    });
    expect(result).toMatchObject({
      ok: false,
      error: "Square catalog unavailable",
    });
  });

  it("updates Shopify through the existing listing ID and preserves provider errors", async () => {
    mockShopifyPublish.mockResolvedValueOnce({
      ok: true,
      shopifyProductId: "gid://shopify/Product/1",
      listingId: "listing-1",
    });
    const updated = await updateRemoteListing(supabase, {
      businessId: BIZ,
      connection: connection("shopify"),
      listing: {
        id: "listing-1",
        status: "active",
        title: "Old",
        listing_price: 10,
        quantity: 2,
        external_listing_id: "gid://shopify/Product/1",
      },
      inventoryItem,
      patch,
    });
    expect(updated.ok).toBe(true);
    expect(mockShopifyPublish).toHaveBeenCalledWith(
      supabase,
      BIZ,
      "conn-1",
      "inv-1",
      expect.objectContaining({
        existingListingId: "listing-1",
        overridePrice: 12,
        overrideQuantity: 2,
        contentOverride: { title: "Pikachu Card" },
      })
    );

    mockWixPublish.mockResolvedValueOnce({
      publishedCount: 0,
      failedCount: 1,
      results: [
        {
          inventoryItemId: "inv-1",
          sku: "SKU-1",
          status: "error",
          error: "Wix rejected update",
        },
      ],
    });
    const failed = await updateRemoteListing(supabase, {
      businessId: BIZ,
      connection: connection("wix"),
      listing: {
        id: "listing-1",
        status: "active",
        title: "Old",
        listing_price: 10,
        quantity: 2,
        external_listing_id: "WIX-1",
      },
      inventoryItem,
      patch,
    });
    expect(failed).toMatchObject({ ok: false, error: "Wix rejected update" });
  });

  it("updates eBay quantity remotely but rejects unsupported title or price edits", async () => {
    const base = {
      businessId: BIZ,
      connection: connection("ebay"),
      inventoryItem,
    };
    const unsupported = await updateRemoteListing(supabase, {
      ...base,
      listing: {
        id: "listing-1",
        status: "active",
        title: "Old",
        listing_price: 10,
        quantity: 2,
        external_offer_id: "OFFER-1",
      },
      patch,
    });
    expect(unsupported).toMatchObject({ ok: false, unsupported: true });
    expect(mockEbayQuantity).not.toHaveBeenCalled();

    mockEbayQuantity.mockResolvedValueOnce({ ok: true });
    const quantityOnly = await updateRemoteListing(supabase, {
      ...base,
      listing: {
        id: "listing-1",
        status: "active",
        title: "Pikachu Card",
        listing_price: 12,
        quantity: 2,
        external_offer_id: "OFFER-1",
      },
      patch: { ...patch, quantity: 1 },
    });
    expect(quantityOnly.ok).toBe(true);
    expect(mockEbayQuantity).toHaveBeenCalledWith(
      supabase,
      expect.objectContaining({ offerId: "OFFER-1", quantity: 1 })
    );
  });

  it("archives Shopify remotely and rejects providers without an archive helper", async () => {
    mockShopifyConnection.mockResolvedValueOnce({
      ok: true,
      shopDomain: "shop.myshopify.com",
      accessToken: "token",
    });
    mockArchiveShopify.mockResolvedValueOnce({
      ok: true,
      data: { productId: "gid://shopify/Product/1", status: "ARCHIVED" },
    });
    const archived = await archiveRemoteListing(supabase, {
      businessId: BIZ,
      connection: connection("shopify"),
      listing: {
        id: "listing-1",
        status: "active",
        external_listing_id: "gid://shopify/Product/1",
      },
    });
    expect(archived.ok).toBe(true);
    expect(mockArchiveShopify).toHaveBeenCalledWith(
      "shop.myshopify.com",
      "token",
      "gid://shopify/Product/1"
    );

    const whatnot = await archiveRemoteListing(supabase, {
      businessId: BIZ,
      connection: connection("whatnot"),
      listing: {
        id: "listing-2",
        status: "active",
        external_listing_id: "WN-1",
      },
    });
    expect(whatnot).toMatchObject({ ok: false, unsupported: true });
    expect(whatnot.error).toMatch(/whatnot/i);
  });

  it("keeps Square and WooCommerce publish routed to their real workflows", async () => {
    mockWooPublish.mockResolvedValueOnce({
      publishedCount: 1,
      failedCount: 0,
      results: [{ inventoryItemId: "inv-1", sku: "SKU-1", status: "active", productId: "WOO-1" }],
    });
    const woo = await publishRemoteListing(supabase, {
      businessId: BIZ,
      connection: connection("woocommerce", { shop_domain: "shop.example.com" }),
      listing: { id: "listing-1", status: "draft", title: "Old", sku: "SKU-1" },
      inventoryItem,
      patch,
    });
    expect(woo).toMatchObject({ ok: true, externalListingId: "WOO-1" });

    mockWhatnotPublish.mockResolvedValueOnce({
      publishedCount: 1,
      failedCount: 0,
      results: [{ inventoryItemId: "inv-1", sku: "SKU-1", status: "active", productId: "WN-1" }],
    });
    const whatnot = await publishRemoteListing(supabase, {
      businessId: BIZ,
      connection: connection("whatnot"),
      listing: { id: "listing-1", status: "draft", title: "Old", sku: "SKU-1" },
      inventoryItem,
      patch,
    });
    expect(whatnot).toMatchObject({ ok: true, externalListingId: "WN-1" });
  });
});
