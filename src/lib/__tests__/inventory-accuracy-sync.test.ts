import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";

const mp = vi.hoisted(() => ({
  updateEbayListingQuantity: vi.fn(),
  withdrawSingleEbayListingRow: vi.fn(),
  syncShopifyListingQuantity: vi.fn(),
}));

vi.mock("@/lib/marketplaces/ebay-workflows", () => ({
  updateEbayListingQuantity: mp.updateEbayListingQuantity,
  withdrawSingleEbayListingRow: mp.withdrawSingleEbayListingRow,
}));

vi.mock("@/lib/marketplaces/shopify-workflows", () => ({
  syncShopifyListingQuantity: mp.syncShopifyListingQuantity,
}));

import { processInventorySyncQueue, retryFailedInventorySync } from "@/lib/inventory/sync-worker";
import { queueInventorySyncForItem } from "@/lib/inventory/stock";

const NOW = new Date().toISOString();
const PAST = "2020-01-01T00:00:00.000Z";

function queueRow(overrides: Record<string, unknown>) {
  return {
    id: "job-1",
    business_id: "biz-1",
    connection_id: "conn-ebay",
    listing_id: "listing-ebay",
    inventory_item_id: "inv-1",
    provider: "ebay",
    action: "set_quantity",
    target_quantity: 0,
    reason: "test",
    status: "pending",
    attempts: 0,
    max_attempts: 5,
    last_error: null,
    next_attempt_at: PAST,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function syncedListing(overrides: Record<string, unknown> = {}) {
  return {
    id: "listing-ebay",
    business_id: "biz-1",
    connection_id: "conn-ebay",
    inventory_item_id: "inv-1",
    status: "active",
    quantity: 5,
    external_offer_id: "offer-1",
    external_listing_id: "offer-1",
    marketplace_id: "EBAY_US",
    metadata: {},
    connection: {
      id: "conn-ebay",
      provider: "ebay",
      status: "connected",
      settings: {},
    },
    ...overrides,
  };
}

beforeEach(() => {
  mp.updateEbayListingQuantity.mockReset();
  mp.withdrawSingleEbayListingRow.mockReset();
  mp.syncShopifyListingQuantity.mockReset();
  mp.updateEbayListingQuantity.mockResolvedValue({ ok: true });
  mp.withdrawSingleEbayListingRow.mockResolvedValue({ ok: true });
  mp.syncShopifyListingQuantity.mockResolvedValue({ ok: true });
});

describe("inventory sync worker target quantities", () => {
  it("sends the queued split target instead of the full available quantity", async () => {
    const ebayListing = syncedListing({ id: "listing-ebay", quantity: 0 });
    const shopifyListing = syncedListing({
      id: "listing-shopify",
      connection_id: "conn-shopify",
      provider: "shopify",
      quantity: 0,
      external_offer_id: null,
      external_listing_id: "gid://shopify/Product/1",
      connection: {
        id: "conn-shopify",
        provider: "shopify",
        status: "connected",
        settings: {},
      },
    });
    const fake = createFakeSupabase({
      tables: {
        inventory_items: [
          { id: "inv-1", business_id: "biz-1", quantity: 5, reserved_quantity: 0, sold_quantity: 0 },
        ],
        inventory_sync_queue: [
          queueRow({
            id: "job-ebay",
            listing_id: "listing-ebay",
            action: "set_quantity",
            target_quantity: 3,
            listing: ebayListing,
            inventory: { id: "inv-1", quantity: 5, reserved_quantity: 0, sold_quantity: 0 },
          }),
          queueRow({
            id: "job-shopify",
            connection_id: "conn-shopify",
            listing_id: "listing-shopify",
            provider: "shopify",
            action: "set_quantity",
            target_quantity: 2,
            listing: shopifyListing,
            inventory: { id: "inv-1", quantity: 5, reserved_quantity: 0, sold_quantity: 0 },
          }),
        ],
        marketplace_listings: [ebayListing, shopifyListing],
        inventory_conflicts: [],
      },
    });

    const summary = await processInventorySyncQueue(fake.client, { businessId: "biz-1" });

    expect(summary.completed).toBe(2);
    expect(mp.updateEbayListingQuantity).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ offerId: "offer-1", quantity: 3 })
    );
    expect(mp.syncShopifyListingQuantity).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ listingId: "listing-shopify", availableQuantity: 2 })
    );
    const listings = fake.tables.marketplace_listings;
    expect(listings.find((row) => row.id === "listing-ebay")?.quantity).toBe(3);
  });

  it("handles zero target quantities for duplicate guards and delist actions", async () => {
    const dupListing = syncedListing({ id: "listing-dup", external_offer_id: "offer-dup", quantity: 4 });
    const endListing = syncedListing({ id: "listing-end", external_offer_id: "offer-end", quantity: 2 });
    const fake = createFakeSupabase({
      tables: {
        inventory_items: [
          { id: "inv-1", business_id: "biz-1", quantity: 5, reserved_quantity: 0, sold_quantity: 0 },
        ],
        inventory_sync_queue: [
          queueRow({
            id: "job-dup",
            listing_id: "listing-dup",
            action: "set_quantity",
            target_quantity: 0,
            listing: dupListing,
            inventory: { id: "inv-1", quantity: 5, reserved_quantity: 0 },
          }),
          queueRow({
            id: "job-end",
            listing_id: "listing-end",
            action: "end_listing",
            target_quantity: 0,
            listing: endListing,
            inventory: { id: "inv-1", quantity: 0, reserved_quantity: 0 },
          }),
        ],
        marketplace_listings: [dupListing, endListing],
        inventory_conflicts: [],
      },
    });

    const summary = await processInventorySyncQueue(fake.client, { businessId: "biz-1" });

    expect(summary.completed).toBe(2);
    expect(mp.updateEbayListingQuantity).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ offerId: "offer-dup", quantity: 0 })
    );
    expect(mp.withdrawSingleEbayListingRow).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ offerId: "offer-end" })
    );
    expect(fake.tables.marketplace_listings.find((row) => row.id === "listing-dup")?.quantity).toBe(0);
    expect(fake.tables.marketplace_listings.find((row) => row.id === "listing-end")?.status).toBe("ended");
  });

  it("retries failed synchronization and keeps attempts for a later retry", async () => {
    mp.updateEbayListingQuantity.mockResolvedValue({ ok: false, error: "eBay outage" });
    const listing = syncedListing({ id: "listing-fail", quantity: 1 });
    const fake = createFakeSupabase({
      tables: {
        inventory_items: [
          { id: "inv-1", business_id: "biz-1", quantity: 5, reserved_quantity: 0 },
        ],
        inventory_sync_queue: [
          queueRow({
            id: "job-fail",
            listing_id: "listing-fail",
            target_quantity: 3,
            max_attempts: 3,
            listing,
            inventory: { id: "inv-1", quantity: 5, reserved_quantity: 0 },
          }),
        ],
        marketplace_listings: [listing],
        inventory_conflicts: [],
      },
    });

    const first = await processInventorySyncQueue(fake.client, { businessId: "biz-1" });
    expect(first.retried).toBe(1);
    const job = fake.tables.inventory_sync_queue[0];
    expect(job.status).toBe("pending");
    expect(job.attempts).toBe(1);
    expect(String(job.last_error)).toContain("eBay outage");
    expect(fake.tables.inventory_conflicts).toHaveLength(1);
    expect(mp.updateEbayListingQuantity).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ quantity: 5 })
    );

    // Mark the job failed, then confirm the retry endpoint resets attempts.
    job.status = "failed";
    const retried = await retryFailedInventorySync(fake.client, { businessId: "biz-1" });
    expect(retried.requeued).toBe(1);
    expect(fake.tables.inventory_sync_queue[0]).toMatchObject({
      status: "pending",
      attempts: 0,
    });
  });
});

describe("same-account synchronization planning", () => {
  it("queues all active listings on the same account for a sale", async () => {
    const connection = {
      id: "conn-shop",
      business_id: "biz-1",
      provider: "shopify",
      status: "connected",
      settings: {},
    };
    const keep = {
      id: "listing-keep",
      business_id: "biz-1",
      inventory_item_id: "inv-1",
      connection_id: "conn-shop",
      status: "active",
      quantity: 4,
      external_product_id: "gid://shopify/Product/100",
      external_variant_id: "gid://shopify/ProductVariant/100",
      external_listing_id: "gid://shopify/Product/100",
      last_synced_at: "2026-02-01T00:00:00.000Z",
      created_at: "2026-01-01T00:00:00.000Z",
      metadata: {},
      connection,
    };
    const duplicate = {
      ...keep,
      id: "listing-dup",
      quantity: 4,
      external_product_id: "gid://shopify/Product/200",
      external_variant_id: "gid://shopify/ProductVariant/200",
      external_listing_id: "gid://shopify/Product/200",
      last_synced_at: "2026-01-01T00:00:00.000Z",
    };
    const fake = createFakeSupabase({
      tables: {
        inventory_items: [
          { id: "inv-1", business_id: "biz-1", quantity: 5, reserved_quantity: 1 },
        ],
        marketplace_listings: [keep, duplicate],
        marketplace_connections: [connection],
        inventory_sync_queue: [],
        inventory_conflicts: [],
      },
    });

    const result = await queueInventorySyncForItem(fake.client, {
      businessId: "biz-1",
      inventoryItemId: "inv-1",
      excludeConnectionId: "conn-shop",
      mode: "sale",
      reason: "marketplace_sale",
    });

    expect(result.ok).toBe(true);
    expect(result.queued.map((entry) => entry.listingId).sort()).toEqual([
      "listing-dup",
      "listing-keep",
    ]);
    expect(result.queued.find((entry) => entry.listingId === "listing-keep")).toMatchObject({
      action: "set_quantity",
      targetQuantity: 4,
    });
    expect(result.queued.find((entry) => entry.listingId === "listing-dup")).toMatchObject({
      action: "set_quantity",
      targetQuantity: 0,
    });
    expect(result.skipped).toHaveLength(0);
    expect(fake.tables.inventory_sync_queue).toHaveLength(2);
  });
});
