import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";

const mocks = vi.hoisted(() => ({ fake: null as FakeSupabase | null }));

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => mocks.fake?.client ?? null),
}));

import { normalizeShopifyOrder } from "@/lib/inventory/order-events";
import {
  handleShopifyCustomerDataRequest,
  handleShopifyCustomerRedact,
  handleShopifyShopRedact,
  parseShopifyPrivacyPayload,
} from "@/lib/marketplaces/shopify-privacy";
import {
  encryptMarketplaceToken,
  decryptMarketplaceToken,
} from "@/lib/marketplaces/crypto";
import { POST } from "@/app/api/marketplaces/shopify/webhooks/route";

function makeFake(): FakeSupabase {
  const fake = createFakeSupabase({
    tables: {
      marketplace_connections: [
        {
          id: "conn-1",
          business_id: "biz-1",
          provider: "shopify",
          shop_domain: "my-shop.myshopify.com",
          status: "connected",
          account_identifier: "My Shop",
          settings: { shopDomain: "my-shop.myshopify.com" },
        },
        {
          id: "conn-2",
          business_id: "biz-2",
          provider: "shopify",
          shop_domain: "other-shop.myshopify.com",
          status: "connected",
          account_identifier: "Other Shop",
          settings: {},
        },
      ],
      orders: [
        {
          id: "order-1",
          business_id: "biz-1",
          connection_id: "conn-1",
          marketplace: "shopify",
          external_order_id: "#1001",
          customer_reference: "buyer@example.com",
          raw_payload: { id: 1001, email: "buyer@example.com" },
        },
        {
          id: "order-2",
          business_id: "biz-1",
          connection_id: "conn-1",
          marketplace: "shopify",
          external_order_id: "#2002",
          customer_reference: "other@example.com",
          raw_payload: { id: 2002, email: "other@example.com" },
        },
        {
          id: "order-3",
          business_id: "biz-2",
          connection_id: "conn-2",
          marketplace: "shopify",
          external_order_id: "#1001",
          customer_reference: "buyer@example.com",
          raw_payload: { email: "buyer@example.com" },
        },
      ],
      marketplace_credentials: [
        { id: "cred-1", business_id: "biz-1", connection_id: "conn-1" },
        { id: "cred-2", business_id: "biz-2", connection_id: "conn-2" },
      ],
      marketplace_listings: [
        { id: "listing-1", business_id: "biz-1", connection_id: "conn-1" },
        { id: "listing-2", business_id: "biz-2", connection_id: "conn-2" },
      ],
    },
  });
  mocks.fake = fake;
  return fake;
}

describe("Shopify privacy payload parsing", () => {
  it("normalizes customer and shop fields", () => {
    const parsed = parseShopifyPrivacyPayload({
      shop_id: 42,
      shop_domain: "My-Shop.myshopify.com",
      customer: { id: 7, email: "Buyer@Example.com ", phone: "+15550001" },
      orders_requested: [1001, "2002", 1001],
      data_request: { id: "req-1" },
    });
    expect(parsed).toEqual({
      shopDomain: "my-shop.myshopify.com",
      shopId: "42",
      customerId: "7",
      customerEmail: "buyer@example.com",
      customerPhone: "+15550001",
      ordersRequested: ["1001", "2002"],
      dataRequestId: "req-1",
    });
  });

  it("reads orders_to_redact for customers/redact", () => {
    const parsed = parseShopifyPrivacyPayload({
      shop_domain: "my-shop.myshopify.com",
      customer: { email: "a@b.com" },
      orders_to_redact: [55],
    });
    expect(parsed.ordersRequested).toEqual(["55"]);
  });
});

describe("Shopify order data minimization", () => {
  it("does not store customer email, name, phone, or addresses", () => {
    const restOrder = {
      id: 1001,
      name: "#1001",
      email: "buyer@example.com",
      phone: "+15550001",
      created_at: "2026-12-01T10:00:00Z",
      financial_status: "paid",
      fulfillment_status: "unfulfilled",
      currency: "USD",
      total_price: "20.00",
      customer: { first_name: "Jane", last_name: "Doe", email: "buyer@example.com" },
      billing_address: { address1: "1 Main St", city: "Toronto" },
      shipping_address: { address1: "1 Main St", city: "Toronto" },
      line_items: [
        { id: 11, sku: "PKM-1", title: "Pikachu", quantity: 2, price: "10.00" },
      ],
    };
    const normalized = normalizeShopifyOrder(restOrder);
    expect(normalized.customerReference).toBeNull();
    const serialized = JSON.stringify(normalized.raw);
    expect(serialized).not.toContain("buyer@example.com");
    expect(serialized).not.toContain("Jane");
    expect(serialized).not.toContain("1 Main St");
    expect(serialized).not.toContain("+15550001");
    expect(normalized.raw).toMatchObject({
      id: "1001",
      name: "#1001",
      financial_status: "PAID",
      total_value: 20,
      line_items: [{ sku: "PKM-1", quantity: 2, unit_price: 10 }],
    });
  });
});

describe("Shopify privacy webhook handlers", () => {
  it("reports matching orders for customers/data_request without changing data", async () => {
    const fake = makeFake();
    const payload = parseShopifyPrivacyPayload({
      shop_domain: "my-shop.myshopify.com",
      customer: { email: "buyer@example.com" },
      orders_requested: ["1001"],
      data_request: { id: "req-1" },
    });
    const result = await handleShopifyCustomerDataRequest(fake.client, payload);
    expect(result).toMatchObject({
      ok: true,
      matchedConnections: 1,
      matchedOrders: 1,
      updatedOrders: 0,
      requestsRecorded: 1,
    });
    expect(fake.tables.orders[0].customer_reference).toBe("buyer@example.com");
    const requests = fake.tables.shopify_privacy_requests ?? [];
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      business_id: "biz-1",
      shop_domain: "my-shop.myshopify.com",
      shopify_data_request_id: "req-1",
      customer_email: "buyer@example.com",
      status: "pending",
      order_references: ["#1001"],
    });
    expect(
      (requests[0].order_data as Array<{ external_order_id?: string }>)[0]
        .external_order_id
    ).toBe("#1001");
  });

  it("scrubs customer reference and raw payload for matching orders only", async () => {
    const fake = makeFake();
    const payload = parseShopifyPrivacyPayload({
      shop_domain: "my-shop.myshopify.com",
      customer: { email: "buyer@example.com" },
      orders_to_redact: ["1001"],
    });
    const result = await handleShopifyCustomerRedact(fake.client, payload);
    expect(result).toMatchObject({ ok: true, matchedOrders: 1, updatedOrders: 1 });
    // Matched by raw order id 1001 on order-1.
    expect(fake.tables.orders[0].customer_reference).toBeNull();
    expect(fake.tables.orders[0].raw_payload).toBeNull();
    // Different customer/order in the same shop stays unchanged.
    expect(fake.tables.orders[1].customer_reference).toBe("other@example.com");
    // Other shop stays unchanged.
    expect(fake.tables.orders[2].customer_reference).toBe("buyer@example.com");
  });

  it("matches legacy orders by email reference when no order id matches", async () => {
    const fake = makeFake();
    const payload = parseShopifyPrivacyPayload({
      shop_domain: "my-shop.myshopify.com",
      customer: { email: "BUYER@example.com" },
      orders_requested: [],
    });
    const result = await handleShopifyCustomerRedact(fake.client, payload);
    expect(result.updatedOrders).toBe(1);
    expect(fake.tables.orders[0].customer_reference).toBeNull();
    expect(fake.tables.orders[1].customer_reference).toBe("other@example.com");
  });

  it("erases shop data and credentials for shop/redact and keeps other shops", async () => {
    const fake = makeFake();
    const payload = parseShopifyPrivacyPayload({
      shop_id: 42,
      shop_domain: "my-shop.myshopify.com",
    });
    const result = await handleShopifyShopRedact(fake.client, payload);
    expect(result).toMatchObject({
      ok: true,
      matchedConnections: 1,
      deletedListings: 1,
    });
    expect(fake.tables.orders.filter((o) => o.business_id === "biz-1")).toHaveLength(0);
    expect(fake.tables.orders.filter((o) => o.business_id === "biz-2")).toHaveLength(1);
    expect(fake.tables.marketplace_credentials.map((c) => c.id)).toEqual(["cred-2"]);
    expect(fake.tables.marketplace_listings.map((l) => l.id)).toEqual(["listing-2"]);
    const conn = fake.tables.marketplace_connections.find((c) => c.id === "conn-1");
    expect(conn?.status).toBe("disconnected");
    expect(conn?.account_identifier).toBe("[redacted-shop]");
    expect(conn?.settings).toEqual({});
  });
});

describe("Shopify privacy webhook route", () => {
  const SECRET = "test_shopify_client_secret";
  let savedEnv: Record<string, string | undefined>;

  beforeEach(() => {
    savedEnv = {
      SHOPIFY_CLIENT_SECRET: process.env.SHOPIFY_CLIENT_SECRET,
      SHOPIFY_CLIENT_ID: process.env.SHOPIFY_CLIENT_ID,
      NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
      SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    };
    process.env.SHOPIFY_CLIENT_SECRET = SECRET;
    process.env.SHOPIFY_CLIENT_ID = "test_client_id";
    process.env.NEXT_PUBLIC_APP_URL = "https://deckledger.example";
    process.env.SUPABASE_SECRET_KEY = "service-key";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://supabase.example";
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    mocks.fake = null;
  });

  function signedRequest(topic: string, payload: unknown) {
    const body = JSON.stringify(payload);
    const hmac = createHmac("sha256", SECRET).update(body, "utf8").digest("base64");
    return new Request("https://deckledger.example/api/marketplaces/shopify/webhooks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-shopify-topic": topic,
        "x-shopify-shop-domain": "my-shop.myshopify.com",
        "x-shopify-hmac-sha256": hmac,
      },
      body,
    });
  }

  it("routes customers/redact to the redact handler and returns 200", async () => {
    const fake = makeFake();
    const res = await POST(
      signedRequest("customers/redact", {
        shop_id: 42,
        shop_domain: "my-shop.myshopify.com",
        customer: { email: "buyer@example.com" },
        orders_to_redact: [1001],
      })
    );
    expect(res.status).toBe(200);
    expect(fake.tables.orders[0].customer_reference).toBeNull();
    expect(fake.tables.orders[1].customer_reference).toBe("other@example.com");
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      topic: "customers/redact",
      updatedOrders: 1,
    });
  });

  it("routes shop/redact to the shop redact handler", async () => {
    const fake = makeFake();
    const res = await POST(
      signedRequest("shop/redact", {
        shop_id: 42,
        shop_domain: "my-shop.myshopify.com",
      })
    );
    expect(res.status).toBe(200);
    expect(fake.tables.orders.filter((o) => o.business_id === "biz-1")).toHaveLength(0);
    expect(fake.tables.marketplace_credentials.map((c) => c.id)).toEqual(["cred-2"]);
  });

  it("rejects privacy webhooks with a bad HMAC before any write", async () => {
    const fake = makeFake();
    const body = JSON.stringify({ shop_domain: "my-shop.myshopify.com" });
    const req = new Request("https://deckledger.example/api/marketplaces/shopify/webhooks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-shopify-topic": "shop/redact",
        "x-shopify-shop-domain": "my-shop.myshopify.com",
        "x-shopify-hmac-sha256": "invalid",
      },
      body,
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(fake.tables.orders).toHaveLength(3);
  });

  it("lists the three mandatory privacy topics as app-config managed", async () => {
    const { SHOPIFY_COMPLIANCE_WEBHOOK_TOPICS, SHOPIFY_REQUIRED_WEBHOOK_TOPICS } =
      await import("@/lib/marketplaces/shopify");
    const compliance = SHOPIFY_COMPLIANCE_WEBHOOK_TOPICS.map((t) => t.restTopic);
    expect(compliance).toEqual([
      "customers/data_request",
      "customers/redact",
      "shop/redact",
    ]);
    const adminApi = SHOPIFY_REQUIRED_WEBHOOK_TOPICS.map((t) => t.restTopic);
    expect(adminApi).not.toContain("customers/data_request");
  });
});

describe("marketplace encryption key rotation", () => {
  const NEW_KEY = "b".repeat(64);
  const OLD_KEY = "a".repeat(64);
  let saved: { current?: string; previous?: string };

  beforeEach(() => {
    saved = {
      current: process.env.MARKETPLACE_ENCRYPTION_KEY,
      previous: process.env.MARKETPLACE_ENCRYPTION_KEY_PREVIOUS,
    };
    process.env.MARKETPLACE_ENCRYPTION_KEY = OLD_KEY;
    delete process.env.MARKETPLACE_ENCRYPTION_KEY_PREVIOUS;
  });

  afterEach(() => {
    if (saved.current === undefined) delete process.env.MARKETPLACE_ENCRYPTION_KEY;
    else process.env.MARKETPLACE_ENCRYPTION_KEY = saved.current;
    if (saved.previous === undefined) delete process.env.MARKETPLACE_ENCRYPTION_KEY_PREVIOUS;
    else process.env.MARKETPLACE_ENCRYPTION_KEY_PREVIOUS = saved.previous;
  });

  it("decrypts old tokens with the previous key and new tokens with the current key", () => {
    const oldToken = encryptMarketplaceToken("shpat_old");
    process.env.MARKETPLACE_ENCRYPTION_KEY = NEW_KEY;
    process.env.MARKETPLACE_ENCRYPTION_KEY_PREVIOUS = OLD_KEY;

    expect(decryptMarketplaceToken(oldToken)).toBe("shpat_old");
    const newToken = encryptMarketplaceToken("shpat_new");
    expect(decryptMarketplaceToken(newToken)).toBe("shpat_new");

    delete process.env.MARKETPLACE_ENCRYPTION_KEY_PREVIOUS;
    expect(decryptMarketplaceToken(newToken)).toBe("shpat_new");
    expect(() => decryptMarketplaceToken(oldToken)).toThrow(
      /Could not decrypt marketplace token/
    );
  });
});
