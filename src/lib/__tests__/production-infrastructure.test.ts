import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";
import {
  consumeRateLimit,
  resetRateLimitMemoryForTests,
} from "@/lib/rate-limit";
import {
  checkMarketplaceConnectionAllowance,
  consumeScanUsage,
  defaultEntitlement,
  getDefaultMonthlyScanQuota,
  getScanUsageSummary,
  scanQuotaExceededMessage,
} from "@/lib/entitlements";
import {
  createRequestId,
  logEvent,
  normalizeRequestId,
  redactSensitiveData,
  redactSensitiveText,
} from "@/lib/monitoring/logger";
import { buildPaginationMeta, parsePagination } from "@/lib/api/pagination";
import { computeBusinessAnalytics } from "@/lib/analytics/reports";
import { calculateMarketplaceEstimatedFees } from "@/lib/marketplaces/fee-schedules";
import { recoverStaleInventorySyncJobs } from "@/lib/inventory/sync-worker";

const originalQuota = process.env.DEFAULT_MONTHLY_SCAN_QUOTA;

afterEach(() => {
  resetRateLimitMemoryForTests();
  if (originalQuota === undefined) delete process.env.DEFAULT_MONTHLY_SCAN_QUOTA;
  else process.env.DEFAULT_MONTHLY_SCAN_QUOTA = originalQuota;
  vi.restoreAllMocks();
});

describe("SaaS entitlements and scan usage", () => {
  it("uses a configurable default monthly quota and falls back to 500", () => {
    delete process.env.DEFAULT_MONTHLY_SCAN_QUOTA;
    expect(getDefaultMonthlyScanQuota()).toBe(500);
    process.env.DEFAULT_MONTHLY_SCAN_QUOTA = "25";
    expect(getDefaultMonthlyScanQuota()).toBe(25);
    process.env.DEFAULT_MONTHLY_SCAN_QUOTA = "0";
    expect(getDefaultMonthlyScanQuota()).toBe(Number.MAX_SAFE_INTEGER);
    process.env.DEFAULT_MONTHLY_SCAN_QUOTA = "unlimited";
    expect(getDefaultMonthlyScanQuota()).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("records scans once per idempotency key and blocks over-quota retries cleanly", async () => {
    process.env.DEFAULT_MONTHLY_SCAN_QUOTA = "2";
    const fake = createFakeSupabase({
      tables: {
        business_entitlements: [
          {
            id: "ent-1",
            business_id: "biz-1",
            plan_key: "starter",
            plan_name: "Starter",
            status: "active",
            monthly_scan_quota: 2,
          },
        ],
        scan_usage_events: [],
      },
    });

    const first = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-a",
      sessionId: "sess-1",
      sourceType: "desktop_upload",
      idempotencyKey: "scan:hash-1",
      now: new Date("2026-12-22T10:00:00Z"),
    });
    expect(first).toMatchObject({
      allowed: true,
      alreadyRecorded: false,
      used: 1,
      quota: 2,
      remaining: 1,
    });

    // Retry with the same key never consumes a second charge.
    const retry = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-a",
      sessionId: "sess-1",
      sourceType: "desktop_upload",
      idempotencyKey: "scan:hash-1",
      now: new Date("2026-12-22T10:01:00Z"),
    });
    expect(retry).toMatchObject({
      allowed: true,
      alreadyRecorded: true,
      used: 1,
    });
    expect(fake.tables.scan_usage_events).toHaveLength(1);
    expect(fake.tables.scan_usage_events[0]).toMatchObject({
      business_id: "biz-1",
      user_id: "user-a",
      quota_period_start: "2026-12-01",
    });

    const second = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-b",
      sessionId: "sess-1",
      sourceType: "mobile_qr",
      idempotencyKey: "scan:hash-2",
      now: new Date("2026-12-22T10:02:00Z"),
    });
    expect(second).toMatchObject({ allowed: true, used: 2, remaining: 0 });

    const third = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-b",
      sessionId: "sess-1",
      sourceType: "mobile_qr",
      idempotencyKey: "scan:hash-3",
      now: new Date("2026-12-22T10:03:00Z"),
    });
    expect(third).toMatchObject({
      allowed: false,
      quotaExceeded: true,
      used: 2,
      quota: 2,
      remaining: 0,
    });
    expect(scanQuotaExceededMessage(third)).toContain("resets on Jan 1, 2027 UTC");
    expect(fake.tables.scan_usage_events).toHaveLength(2);

    const { summary } = await getScanUsageSummary(fake.client, {
      businessId: "biz-1",
      userId: "user-a",
      now: new Date("2026-12-22T10:04:00Z"),
    });
    expect(summary).toMatchObject({
      used: 2,
      userUsed: 1,
      quota: 2,
      remaining: 0,
      quotaExceeded: true,
    });
    expect(summary.plan).toMatchObject({ planKey: "starter", planName: "Starter" });
  });

  it("enforces the configured marketplace connection allowance server-side", async () => {
    const fake = createFakeSupabase({
      tables: {
        business_entitlements: [
          {
            id: "ent-1",
            business_id: "biz-1",
            plan_key: "starter",
            plan_name: "Starter",
            status: "active",
            monthly_scan_quota: 100,
            max_connected_marketplaces: 1,
          },
        ],
        marketplace_connections: [
          { id: "conn-1", business_id: "biz-1", provider: "ebay" },
        ],
      },
    });
    const blocked = await checkMarketplaceConnectionAllowance(fake.client, {
      businessId: "biz-1",
    });
    expect(blocked).toMatchObject({
      allowed: false,
      current: 1,
      limit: 1,
    });
    expect(blocked.error).toContain("allows 1 marketplace connection");
  });

  it("keeps paid billing inactive by default with an honest default plan", () => {
    const plan = defaultEntitlement("biz-1");
    expect(plan).toMatchObject({
      planKey: "unconfigured",
      planName: "No billing plan connected",
      billingProvider: null,
      billingSubscriptionId: null,
      source: "default",
    });
    expect(plan.monthlyScanQuota).toBeGreaterThan(0);
  });
});

describe("rate limiting", () => {
  it("uses the database RPC when available and falls back to memory", async () => {
    const fake = createFakeSupabase({
      rpc: (fn, args) => {
        if (fn !== "consume_rate_limit") {
          return { data: null, error: { message: "unexpected RPC" } };
        }
        expect(args.p_bucket_key).toBe("publish:biz-1:user-1");
        return {
          data: [
            {
              allowed: true,
              remaining: 8,
              retry_after_seconds: 0,
              reset_at: "2026-12-22T10:01:00Z",
            },
          ],
          error: null,
        };
      },
    });
    const persisted = await consumeRateLimit(fake.client, {
      scope: "publish",
      businessId: "biz-1",
      userId: "user-1",
    });
    expect(persisted).toMatchObject({
      allowed: true,
      remaining: 8,
      persisted: true,
    });

    const fallbackFirst = await consumeRateLimit(null, {
      scope: "publish",
      businessId: "biz-2",
      userId: "user-2",
      override: { limit: 1, windowSeconds: 60 },
    });
    const fallbackSecond = await consumeRateLimit(null, {
      scope: "publish",
      businessId: "biz-2",
      userId: "user-2",
      override: { limit: 1, windowSeconds: 60 },
    });
    expect(fallbackFirst.allowed).toBe(true);
    expect(fallbackSecond).toMatchObject({ allowed: false, remaining: 0 });
    expect(fallbackSecond.retryAfterSeconds).toBeGreaterThan(0);
  });
});

describe("monitoring and log redaction", () => {
  it("redacts secrets and personal data from structured logs", () => {
    expect(
      redactSensitiveText(
        "Bearer abc.def.ghi access_token=supersecret owner@example.com"
      )
    ).toBe("Bearer [redacted] access_token=[redacted] [redacted]");
    expect(
      redactSensitiveData({
        authorization: "Bearer abc",
        password: "hunter2",
        nested: { api_key: "key-123", safe: "visible" },
        email: "person@example.com",
      })
    ).toEqual({
      authorization: "[redacted]",
      password: "[redacted]",
      nested: { api_key: "[redacted]", safe: "visible" },
      email: "[redacted]",
    });

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    logEvent("error", "test_event", {
      token: "secret-token",
      message: "login failed for a@b.com Bearer xyz",
    });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const line = String(errorSpy.mock.calls[0][0]);
    expect(line).toContain("[redacted]");
    expect(line).not.toContain("secret-token");
    expect(line).not.toContain("a@b.com");
  });

  it("validates and creates request correlation IDs", () => {
    expect(normalizeRequestId("req-12345678")).toBe("req-12345678");
    expect(normalizeRequestId("bad id with spaces")).toBeNull();
    expect(normalizeRequestId("short")).toBeNull();
    const generated = createRequestId();
    expect(normalizeRequestId(generated)).toBe(generated);
  });
});

describe("pagination helpers", () => {
  it("parses bounds, clamps page size, and reports hasMore/totalPages", () => {
    const url = new URL("https://app.test/api/orders?page=3&pageSize=500");
    const params = parsePagination(url, { defaultPageSize: 50, maxPageSize: 100 });
    expect(params).toEqual({ page: 3, pageSize: 100, from: 200, to: 299 });
    expect(
      buildPaginationMeta({ page: 3, pageSize: 100, total: 250, rowCount: 50 })
    ).toEqual({ page: 3, pageSize: 100, total: 250, hasMore: false, totalPages: 3 });
    expect(
      buildPaginationMeta({ page: 1, pageSize: 50, total: null, rowCount: 50 })
    ).toMatchObject({ hasMore: true, totalPages: null });

    const bad = parsePagination(new URL("https://app.test/api/orders?page=-2&pageSize=abc"));
    expect(bad).toEqual({ page: 1, pageSize: 50, from: 0, to: 49 });
  });
});

describe("inventory sync stale-job recovery", () => {
  it("requeues abandoned processing jobs and fails jobs with no attempts left", async () => {
    const fake = createFakeSupabase({
      tables: {
        inventory_sync_queue: [
          {
            id: "job-retry",
            business_id: "biz-1",
            status: "processing",
            attempts: 1,
            max_attempts: 5,
            updated_at: "2026-12-22T09:00:00.000Z",
          },
          {
            id: "job-fail",
            business_id: "biz-1",
            status: "processing",
            attempts: 5,
            max_attempts: 5,
            updated_at: "2026-12-22T09:00:00.000Z",
          },
          {
            id: "job-active",
            business_id: "biz-1",
            status: "processing",
            attempts: 1,
            max_attempts: 5,
            updated_at: "2026-12-22T10:20:00.000Z",
          },
        ],
      },
    });
    const result = await recoverStaleInventorySyncJobs(fake.client, {
      businessId: "biz-1",
      staleBefore: new Date("2026-12-22T10:00:00.000Z"),
      nowIso: "2026-12-22T10:30:00.000Z",
    });
    expect(result).toEqual({ requeued: 1, failed: 1 });
    const byId = Object.fromEntries(
      fake.tables.inventory_sync_queue.map((row) => [row.id, row])
    );
    expect(byId["job-retry"]).toMatchObject({
      status: "pending",
      next_attempt_at: "2026-12-22T10:30:00.000Z",
    });
    expect(byId["job-fail"]).toMatchObject({ status: "failed" });
    expect(byId["job-active"]).toMatchObject({ status: "processing" });
  });
});

describe("analytics accuracy", () => {
  it("counts completed revenue only for shipped/completed statuses (trimmed, case-insensitive)", () => {
    const report = computeBusinessAnalytics({
      inventory: [],
      scans: [],
      orders: [
        {
          marketplace: "ebay",
          order_status: " Shipped ",
          total_value: 100,
          order_date: "2026-12-01T00:00:00Z",
          currency: "USD",
          items: [],
        },
        {
          marketplace: "ebay",
          order_status: "COMPLETED",
          total_value: 50,
          order_date: "2026-12-02T00:00:00Z",
          currency: "USD",
          items: [],
        },
        {
          marketplace: "ebay",
          order_status: "awaiting_fulfillment",
          total_value: 400,
          order_date: "2026-12-03T00:00:00Z",
          currency: "USD",
          items: [],
        },
        {
          marketplace: "ebay",
          order_status: "canceled",
          total_value: 999,
          order_date: "2026-12-04T00:00:00Z",
          currency: "USD",
          items: [],
        },
      ],
    });
    expect(report.salesTotals).toEqual({
      completedOrders: 2,
      totalRevenue: 150,
      averageOrderValue: 75,
    });
    // The trend pads up to three months so a single active month still reads as a trend.
    expect(report.revenueTrend).toHaveLength(3);
    expect(report.revenueTrend.map((point) => point.key)).toEqual([
      "2026-10",
      "2026-11",
      "2026-12",
    ]);
    expect(report.revenueTrend[0]).toMatchObject({ revenue: 0, orders: 0 });
    expect(report.revenueTrend[1]).toMatchObject({ revenue: 0, orders: 0 });
    expect(report.revenueTrend[2]).toMatchObject({
      key: "2026-12",
      revenue: 150,
      orders: 2,
    });
  });

  it("uses connection region and fee override for marketplace fee estimates", () => {
    const override = {
      commissionRatePct: 7.5,
      fixedTransactionFee: 0.5,
      paymentProcessingRatePct: 2.9,
      paymentProcessingFixedFee: 0.3,
    };
    const direct = calculateMarketplaceEstimatedFees({
      provider: "ebay",
      region: "CA",
      currency: "CAD",
      listingPrice: 100,
      itemsInOrder: 1,
      sellerPaidShipping: 0,
      connectionOverride: override,
    });
    const report = computeBusinessAnalytics({
      inventory: [],
      scans: [],
      orders: [
        {
          marketplace: "ebay",
          order_status: "completed",
          total_value: 100,
          order_date: "2026-12-20T00:00:00Z",
          currency: "cad",
          region: "ca",
          connection_fee_override: override,
          items: [{ quantity: 1, unit_price: 100 }],
        },
      ],
    });
    expect(direct.totalEstimatedFees).not.toBeNull();
    expect(report.salesByMarketplace[0]?.estimatedFees).toBe(
      direct.totalEstimatedFees
    );
    expect(report.salesByMarketplace[0]).toMatchObject({
      marketplace: "EBAY",
      orderCount: 1,
      revenue: 100,
    });
  });
});
