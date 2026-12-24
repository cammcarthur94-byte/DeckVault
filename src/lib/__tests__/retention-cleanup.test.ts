import { promises as fs } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/helpers/fake-supabase";
import {
  PRIVACY_REQUEST_RETENTION_DAYS,
  UNINSTALLED_SHOP_RETENTION_DAYS,
  runRetentionCleanup,
} from "@/lib/marketplaces/retention";
import { runRetentionCleanupRequest } from "@/app/api/cron/retention-cleanup/route";

const NOW = new Date("2026-12-24T12:00:00.000Z");
const daysAgo = (days: number) =>
  new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

function makeFake() {
  return createFakeSupabase({
    tables: {
      shopify_privacy_requests: [
      {
        id: "req-old-pending",
        business_id: "biz-1",
        connection_id: "conn-uninstalled",
        shop_domain: "old-shop.myshopify.com",
        request_type: "customers/data_request",
        status: "pending",
        requested_at: daysAgo(40),
        created_at: daysAgo(40),
        updated_at: daysAgo(40),
      },
      {
        id: "req-recent-pending",
        business_id: "biz-1",
        connection_id: "conn-active",
        shop_domain: "active-shop.myshopify.com",
        request_type: "customers/data_request",
        status: "pending",
        requested_at: daysAgo(5),
        created_at: daysAgo(5),
        updated_at: daysAgo(5),
      },
      {
        id: "req-old-handled",
        business_id: "biz-1",
        connection_id: "conn-active",
        shop_domain: "active-shop.myshopify.com",
        request_type: "customers/data_request",
        status: "handled",
        requested_at: daysAgo(60),
        handled_at: daysAgo(40),
        created_at: daysAgo(60),
        updated_at: daysAgo(40),
      },
      {
        id: "req-recent-handled",
        business_id: "biz-1",
        connection_id: "conn-active",
        shop_domain: "active-shop.myshopify.com",
        request_type: "customers/data_request",
        status: "handled",
        requested_at: daysAgo(20),
        handled_at: daysAgo(10),
        created_at: daysAgo(20),
        updated_at: daysAgo(10),
      },
      {
        id: "req-manual-shop",
        business_id: "biz-1",
        connection_id: "conn-manual",
        shop_domain: "manual-shop.myshopify.com",
        request_type: "customers/data_request",
        status: "pending",
        requested_at: daysAgo(3),
        created_at: daysAgo(3),
        updated_at: daysAgo(3),
      },
    ],
    marketplace_connections: [
      {
        id: "conn-uninstalled",
        business_id: "biz-1",
        provider: "shopify",
        shop_domain: "old-shop.myshopify.com",
        status: "disconnected",
        account_identifier: "old-shop.myshopify.com",
        settings: { channel: "shopify" },
        auth_error: "Shopify app was uninstalled from the store.",
        updated_at: daysAgo(40),
      },
      {
        id: "conn-recent-uninstall",
        business_id: "biz-1",
        provider: "shopify",
        shop_domain: "recent-shop.myshopify.com",
        status: "disconnected",
        account_identifier: "recent-shop.myshopify.com",
        settings: {},
        auth_error: "Shopify app was uninstalled from the store.",
        updated_at: daysAgo(5),
      },
      {
        id: "conn-manual",
        business_id: "biz-1",
        provider: "shopify",
        shop_domain: "manual-shop.myshopify.com",
        status: "disconnected",
        account_identifier: "manual-shop.myshopify.com",
        settings: {},
        auth_error: null,
        updated_at: daysAgo(40),
      },
      {
        id: "conn-active",
        business_id: "biz-1",
        provider: "shopify",
        shop_domain: "active-shop.myshopify.com",
        status: "connected",
        account_identifier: "active-shop.myshopify.com",
        settings: {},
        auth_error: null,
        updated_at: daysAgo(90),
      },
    ],
    orders: [
      {
        id: "order-old-shop",
        business_id: "biz-1",
        marketplace: "shopify",
        connection_id: "conn-uninstalled",
        external_order_id: "1001",
      },
      {
        id: "order-recent-shop",
        business_id: "biz-1",
        marketplace: "shopify",
        connection_id: "conn-recent-uninstall",
        external_order_id: "1002",
      },
      {
        id: "order-manual-shop",
        business_id: "biz-1",
        marketplace: "shopify",
        connection_id: "conn-manual",
        external_order_id: "1003",
      },
      {
        id: "order-active",
        business_id: "biz-1",
        marketplace: "shopify",
        connection_id: "conn-active",
        external_order_id: "1004",
      },
    ],
    marketplace_listings: [
      { id: "listing-old", business_id: "biz-1", connection_id: "conn-uninstalled" },
      { id: "listing-active", business_id: "biz-1", connection_id: "conn-active" },
    ],
      marketplace_credentials: [
        { id: "cred-old", business_id: "biz-1", connection_id: "conn-uninstalled" },
        { id: "cred-recent", business_id: "biz-1", connection_id: "conn-recent-uninstall" },
        { id: "cred-active", business_id: "biz-1", connection_id: "conn-active" },
      ],
    },
  });
}

const originalCronSecret = process.env.CRON_SECRET;

afterEach(() => {
  if (originalCronSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = originalCronSecret;
});

describe("Retention cleanup", () => {
  it("uses 30-day retention periods for privacy requests and uninstalled shops", () => {
    expect(PRIVACY_REQUEST_RETENTION_DAYS).toBe(30);
    expect(UNINSTALLED_SHOP_RETENTION_DAYS).toBe(30);
  });

  it("deletes old privacy requests and purges only uninstalled Shopify shops older than 30 days", async () => {
    const fake = makeFake();
    const result = await runRetentionCleanup(fake.client, { now: NOW });

    expect(result).toMatchObject({
      ok: true,
      deletedPendingPrivacyRequests: 1,
      deletedHandledPrivacyRequests: 1,
      purgedUninstalledShops: 1,
      purgedOrders: 1,
      purgedListings: 1,
      errors: [],
    });

    const requestIds = fake.tables.shopify_privacy_requests.map((r) => r.id);
    expect(requestIds).not.toContain("req-old-pending");
    expect(requestIds).not.toContain("req-old-handled");
    expect(requestIds).toContain("req-recent-pending");
    expect(requestIds).toContain("req-recent-handled");
    expect(requestIds).toContain("req-manual-shop");

    const orderIds = fake.tables.orders.map((o) => o.id);
    expect(orderIds).not.toContain("order-old-shop");
    expect(orderIds).toContain("order-recent-shop");
    expect(orderIds).toContain("order-manual-shop");
    expect(orderIds).toContain("order-active");

    expect(fake.tables.marketplace_listings.map((l) => l.id)).toEqual(["listing-active"]);

    const credIds = fake.tables.marketplace_credentials.map((c) => c.id);
    expect(credIds).not.toContain("cred-old");
    expect(credIds).toContain("cred-recent");
    expect(credIds).toContain("cred-active");

    const uninstalled = fake.tables.marketplace_connections.find(
      (c) => c.id === "conn-uninstalled"
    );
    expect(uninstalled).toMatchObject({
      status: "disconnected",
      account_identifier: "[redacted-shop]",
      settings: {},
    });

    const manual = fake.tables.marketplace_connections.find((c) => c.id === "conn-manual");
    expect(manual?.account_identifier).toBe("manual-shop.myshopify.com");
    const recent = fake.tables.marketplace_connections.find(
      (c) => c.id === "conn-recent-uninstall"
    );
    expect(recent?.account_identifier).toBe("recent-shop.myshopify.com");
  });

  it("is idempotent when run again on the same data", async () => {
    const fake = makeFake();
    await runRetentionCleanup(fake.client, { now: NOW });
    const second = await runRetentionCleanup(fake.client, { now: NOW });
    expect(second).toMatchObject({
      ok: true,
      deletedPendingPrivacyRequests: 0,
      deletedHandledPrivacyRequests: 0,
      purgedUninstalledShops: 0,
      purgedOrders: 0,
      purgedListings: 0,
      errors: [],
    });
  });
});

describe("Retention cleanup cron endpoint", () => {
  it("rejects missing and wrong secrets", async () => {
    process.env.CRON_SECRET = "test-cron-secret-value";
    const fake = makeFake();

    const missing = await runRetentionCleanupRequest(
      new Request("https://example.test/api/cron/retention-cleanup", { method: "GET" }),
      { supabase: fake.client, now: NOW }
    );
    expect(missing.status).toBe(401);

    const wrong = await runRetentionCleanupRequest(
      new Request("https://example.test/api/cron/retention-cleanup", {
        method: "GET",
        headers: { authorization: "Bearer wrong-secret" },
      }),
      { supabase: fake.client, now: NOW }
    );
    expect(wrong.status).toBe(401);
  });

  it("returns 503 when CRON_SECRET is not configured", async () => {
    delete process.env.CRON_SECRET;
    const fake = makeFake();
    const response = await runRetentionCleanupRequest(
      new Request("https://example.test/api/cron/retention-cleanup", {
        method: "GET",
        headers: { authorization: "Bearer any-value" },
      }),
      { supabase: fake.client, now: NOW }
    );
    expect(response.status).toBe(503);
  });

  it("accepts the configured bearer secret and runs cleanup", async () => {
    process.env.CRON_SECRET = "test-cron-secret-value";
    const fake = makeFake();
    const response = await runRetentionCleanupRequest(
      new Request("https://example.test/api/cron/retention-cleanup", {
        method: "GET",
        headers: { authorization: "Bearer test-cron-secret-value" },
      }),
      { supabase: fake.client, now: NOW }
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      deletedPendingPrivacyRequests: 1,
      deletedHandledPrivacyRequests: 1,
      purgedUninstalledShops: 1,
    });
  });
});

describe("Retention cleanup cron migration", () => {
  it("registers a daily Supabase Cron job for the retention endpoint", async () => {
    const root = process.cwd();
    const migration = await fs.readFile(
      path.join(root, "supabase", "migrations", "0034_retention_cleanup.sql"),
      "utf8"
    );

    expect(migration).toContain("'retention-cleanup'");
    expect(migration).toContain("'/api/cron/retention-cleanup'");
    expect(migration).toContain("'deckledger-retention-cleanup'");
    expect(migration).toContain("'40 3 * * *'");
    expect(migration).toContain("public.configure_deckledger_cron_jobs()");
    expect(migration).not.toMatch(/Bearer\s+[A-Za-z0-9._-]{12,}/i);

    const vercelConfig = JSON.parse(
      await fs.readFile(path.join(root, "vercel.json"), "utf8")
    ) as { crons?: unknown[] };
    expect(vercelConfig.crons ?? []).toEqual([]);
  });
});
