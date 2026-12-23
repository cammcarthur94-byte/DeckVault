import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";

const mocks = vi.hoisted(() => ({
  fake: null as FakeSupabase | null,
  applyStockEvent: vi.fn(),
}));

vi.mock("@/lib/inventory/stock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/inventory/stock")>();
  return {
    ...actual,
    applyInventoryStockEvent: mocks.applyStockEvent,
  };
});

import { processMarketplaceOrder } from "@/lib/inventory/order-processing";
import type { NormalizedMarketplaceOrder } from "@/lib/inventory/order-events";

const NOW = new Date().toISOString();

function shopifyOrder(overrides: Partial<NormalizedMarketplaceOrder> = {}): NormalizedMarketplaceOrder {
  return {
    marketplace: "shopify",
    externalOrderId: "#1001",
    orderDate: NOW,
    orderStatus: "awaiting_fulfillment",
    fulfillmentStatus: "unfulfilled",
    totalValue: 10,
    currency: "USD",
    customerReference: "buyer",
    isCanceled: false,
    isEligibleForStockDeduction: true,
    lines: [
      {
        lineId: "line-1",
        sku: "PKM-065",
        title: "Pikachu",
        quantity: 1,
        unitPrice: 10,
      },
    ],
    refundLines: [],
    raw: {},
    ...overrides,
  };
}

function makeFake(overrides: Record<string, Array<Record<string, unknown>>> = {}) {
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
    quantity: 5,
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
    quantity: 5,
    external_product_id: "gid://shopify/Product/200",
    external_variant_id: "gid://shopify/ProductVariant/200",
    external_listing_id: "gid://shopify/Product/200",
    last_synced_at: "2026-01-01T00:00:00.000Z",
  };
  const fake = createFakeSupabase({
    tables: {
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "PKM-065",
          quantity: 5,
          reserved_quantity: 0,
        },
      ],
      marketplace_connections: [connection],
      marketplace_listings: [keep, duplicate],
      inventory_sync_queue: [],
      inventory_conflicts: [],
      orders: [],
      order_items: [],
      ...overrides,
    },
  });
  mocks.fake = fake;
  return fake;
}

function applyMock(fake: FakeSupabase, expectedEvent: "sale" | "cancellation" | "refund") {
  mocks.applyStockEvent.mockImplementation(
    async (
      _supabase: unknown,
      params: { eventType: string; items: Array<{ inventory_item_id: string; quantity: number }> }
    ) => {
      expect(params.eventType).toBe(expectedEvent);
      const inv = fake.tables.inventory_items[0];
      const qty = params.items[0]?.quantity ?? 0;
      inv.quantity = Number(inv.quantity) + (expectedEvent === "sale" ? -qty : qty);
      return {
        ok: true,
        status: "processed",
        eventKey: "event",
        lines: [],
        oversoldQuantity: 0,
      };
    }
  );
}

beforeEach(() => {
  mocks.applyStockEvent.mockReset();
  mocks.fake = null;
});

describe("order processing recalculates same-account listings", () => {
  it("queues both duplicate same-account listings after a sale", async () => {
    const fake = makeFake();
    applyMock(fake, "sale");

    const result = await processMarketplaceOrder(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-shop",
      order: shopifyOrder(),
    });

    expect(result.ok).toBe(true);
    expect(result.syncQueued).toBe(2);
    expect(fake.tables.inventory_items[0].quantity).toBe(4);
    const queued = fake.tables.inventory_sync_queue;
    expect(queued).toHaveLength(2);
    expect(queued.map((job) => job.listing_id).sort()).toEqual(["listing-dup", "listing-keep"]);
    expect(queued.find((job) => job.listing_id === "listing-keep")).toMatchObject({
      action: "set_quantity",
      target_quantity: 4,
    });
    expect(queued.find((job) => job.listing_id === "listing-dup")).toMatchObject({
      action: "set_quantity",
      target_quantity: 0,
    });
  });

  it("queues both duplicate same-account listings after a cancellation", async () => {
    const fake = makeFake({
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "PKM-065",
          quantity: 4,
          reserved_quantity: 0,
          sold_quantity: 1,
        },
      ],
      orders: [
        {
          id: "order-1",
          business_id: "biz-1",
          marketplace: "shopify",
          external_order_id: "#1001",
          order_status: "awaiting_fulfillment",
          fulfillment_status: "unfulfilled",
          stock_deducted: true,
          stock_restored: false,
        },
      ],
      order_items: [
        {
          id: "order-item-1",
          business_id: "biz-1",
          order_id: "order-1",
          inventory_item_id: "inv-1",
          external_line_id: "line-1",
          sku: "PKM-065",
          card_name: "Pikachu",
          quantity: 1,
          quantity_restored: 0,
        },
      ],
    });
    applyMock(fake, "cancellation");

    const result = await processMarketplaceOrder(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-shop",
      order: shopifyOrder({
        isCanceled: true,
        isEligibleForStockDeduction: false,
        orderStatus: "canceled",
        fulfillmentStatus: "canceled",
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.syncQueued).toBe(2);
    expect(fake.tables.inventory_items[0].quantity).toBe(5);
    const queued = fake.tables.inventory_sync_queue;
    expect(queued.find((job) => job.listing_id === "listing-keep")?.target_quantity).toBe(5);
    expect(queued.find((job) => job.listing_id === "listing-dup")?.target_quantity).toBe(0);
  });

  it("queues both duplicate same-account listings after a refund restock", async () => {
    const fake = makeFake({
      inventory_items: [
        {
          id: "inv-1",
          business_id: "biz-1",
          sku: "PKM-065",
          quantity: 4,
          reserved_quantity: 0,
          sold_quantity: 1,
        },
      ],
      orders: [
        {
          id: "order-1",
          business_id: "biz-1",
          marketplace: "shopify",
          external_order_id: "#1001",
          order_status: "awaiting_fulfillment",
          fulfillment_status: "unfulfilled",
          stock_deducted: true,
          stock_restored: false,
        },
      ],
      order_items: [
        {
          id: "order-item-1",
          business_id: "biz-1",
          order_id: "order-1",
          inventory_item_id: "inv-1",
          external_line_id: "line-1",
          sku: "PKM-065",
          card_name: "Pikachu",
          quantity: 1,
          quantity_restored: 0,
        },
      ],
    });
    applyMock(fake, "refund");

    const result = await processMarketplaceOrder(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-shop",
      order: shopifyOrder({
        isEligibleForStockDeduction: false,
        refundLines: [
          {
            refundId: "refund-1",
            lineId: "line-1",
            sku: "PKM-065",
            quantity: 1,
            restock: true,
          },
        ],
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.syncQueued).toBe(2);
    expect(fake.tables.inventory_items[0].quantity).toBe(5);
    const queued = fake.tables.inventory_sync_queue;
    expect(queued.find((job) => job.listing_id === "listing-keep")?.target_quantity).toBe(5);
    expect(queued.find((job) => job.listing_id === "listing-dup")?.target_quantity).toBe(0);
  });
});
