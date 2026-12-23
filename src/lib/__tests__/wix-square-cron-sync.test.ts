import { afterEach, describe, expect, it } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";
import { runReconciliation } from "@/app/api/cron/marketplace-sync/route";
import { encryptMarketplaceToken } from "@/lib/marketplaces/crypto";

process.env.MARKETPLACE_ENCRYPTION_KEY =
  "test-encryption-key-for-unit-tests-only";

const originalCronSecret = process.env.CRON_SECRET;
const originalFetch = globalThis.fetch;
const FUTURE = new Date(Date.now() + 3600_000).toISOString();

afterEach(() => {
  if (originalCronSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = originalCronSecret;
  globalThis.fetch = originalFetch;
});

function makeFake(overrides: Record<string, unknown[]> = {}) {
  const base = createFakeSupabase({
    tables: {
      marketplace_connections: [
        {
          id: "conn-wix",
          business_id: "biz-1",
          provider: "wix",
          status: "connected",
          region: "US",
          currency: "USD",
          settings: { wixSiteId: "site-1" },
          last_error: null,
          last_synced_at: null,
        },
        {
          id: "conn-square",
          business_id: "biz-1",
          provider: "square",
          status: "connected",
          region: "US",
          currency: "USD",
          settings: {
            defaultLocationId: "LOC_1",
            squareLocations: [{ id: "LOC_1", name: "Main" }],
          },
          last_error: null,
          last_synced_at: null,
        },
      ],
      marketplace_credentials: [
        {
          id: "cred-wix",
          business_id: "biz-1",
          connection_id: "conn-wix",
          provider: "wix",
          encrypted_access_token: encryptMarketplaceToken("wix-token"),
          encrypted_refresh_token: null,
          token_type: "API_KEY",
          scopes: [],
          access_token_expires_at: FUTURE,
          key_version: 1,
        },
        {
          id: "cred-square",
          business_id: "biz-1",
          connection_id: "conn-square",
          provider: "square",
          encrypted_access_token: encryptMarketplaceToken("square-token"),
          encrypted_refresh_token: null,
          token_type: "Bearer",
          scopes: [],
          access_token_expires_at: FUTURE,
          key_version: 1,
        },
      ],
      marketplace_sync_jobs: [],
      marketplace_sync_logs: [],
      inventory_items: [],
      marketplace_listings: [],
      inventory_sync_queue: [],
      inventory_conflicts: [],
      inventory_order_events: [],
      orders: [],
      order_items: [],
      application_error_events: [],
      ...overrides,
    } as Record<string, Array<Record<string, unknown>>>,
  });
  return base;
}

function installFetchStub() {
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("/ecom/v1/orders/search")) {
      return new Response(
        JSON.stringify({ orders: [], metadata: { hasNext: false } }),
        { status: 200 }
      );
    }
    if (url.includes("/v2/orders/search")) {
      return new Response(JSON.stringify({ orders: [] }), { status: 200 });
    }
    if (url.includes("wixapis.com")) {
      return new Response(JSON.stringify({ orders: [] }), { status: 200 });
    }
    if (url.includes("squareup.com")) {
      return new Response(JSON.stringify({ orders: [] }), { status: 200 });
    }
    return new Response("Not found", { status: 404 });
  }) as typeof fetch;
  return calls;
}

describe("Scheduled marketplace synchronization includes Wix and Square", () => {
  it("runs Wix and Square order sync with per-connection job records", async () => {
    process.env.CRON_SECRET = "test-cron-secret-value";
    const fake = makeFake();
    const calls = installFetchStub();

    const response = await runReconciliation(
      new Request("https://example.test/api/cron/marketplace-sync", {
        method: "GET",
        headers: { authorization: "Bearer test-cron-secret-value" },
      }),
      { supabase: fake.client }
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      reconciled: number;
      summary: Array<{
        provider: string;
        ok: boolean;
        skipped?: boolean;
        jobId?: string;
      }>;
    };
    expect(body.reconciled).toBe(2);
    const wix = body.summary.find((entry) => entry.provider === "wix");
    const square = body.summary.find((entry) => entry.provider === "square");
    expect(wix?.ok).toBe(true);
    expect(square?.ok).toBe(true);
    expect(typeof wix?.jobId).toBe("string");
    expect(typeof square?.jobId).toBe("string");
    expect(calls.some((url) => url.includes("/ecom/v1/orders/search"))).toBe(true);
    expect(calls.some((url) => url.includes("/v2/orders/search"))).toBe(true);

    expect(fake.tables.marketplace_sync_jobs).toHaveLength(2);
    expect(
      fake.tables.marketplace_sync_jobs.every(
        (job) => job.status === "completed" && job.provider !== "ebay"
      )
    ).toBe(true);
    const logs = fake.tables.marketplace_sync_logs.filter(
      (log) => log.details && (log.details as Record<string, unknown>).source === "scheduled_cron"
    );
    expect(logs.map((log) => log.provider).sort()).toEqual(["square", "wix"]);
    expect(logs.every((log) => log.status === "completed")).toBe(true);
  });

  it("skips a connection when a sync job is already running and still runs the other", async () => {
    process.env.CRON_SECRET = "test-cron-secret-value";
    const fake = makeFake({
      marketplace_sync_jobs: [
        {
          id: "running-square-job",
          business_id: "biz-1",
          connection_id: "conn-square",
          provider: "square",
          job_type: "scheduled_orders",
          status: "running",
          started_at: new Date().toISOString(),
        },
      ],
    });
    installFetchStub();

    const response = await runReconciliation(
      new Request("https://example.test/api/cron/marketplace-sync", {
        method: "GET",
        headers: { authorization: "Bearer test-cron-secret-value" },
      }),
      { supabase: fake.client }
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      summary: Array<{ provider: string; ok: boolean; skipped?: boolean; error?: string }>;
    };
    const wix = body.summary.find((entry) => entry.provider === "wix");
    const square = body.summary.find((entry) => entry.provider === "square");
    expect(wix?.ok).toBe(true);
    expect(square?.skipped).toBe(true);
    expect(square?.ok).toBe(false);
    expect(String(square?.error)).toContain("already running");
    expect(
      fake.tables.marketplace_sync_jobs.filter(
        (job) => job.provider === "square"
      )
    ).toHaveLength(1);
  });
});
