import { beforeEach, describe, expect, it, vi } from "vitest";

type FakeError = { code?: string; message?: string; status?: number };

const mocks = vi.hoisted(() => ({
  env: {
    supabaseUrl: "https://example.supabase.co",
    supabaseAnonKey: "test-key",
    appUrl: "https://app.example.test",
    mobileAppUrl: null,
    mobileAppUrlSource: null,
    appUrlError: null,
    isSupabaseConfigured: true,
    googleAuthEnabled: true,
    appleAuthEnabled: true,
  },
  serviceRoleConfigured: true,
  client: null as unknown,
}));

vi.mock("@/lib/config/env", () => ({
  getPublicEnv: vi.fn(() => ({ ...mocks.env })),
  isServiceRoleConfigured: vi.fn(() => mocks.serviceRoleConfigured),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: vi.fn(() => mocks.client),
}));

import { GET } from "@/app/api/health/route";
import { classifyReadinessError } from "@/lib/health/readiness";

type HandlerResult = { error?: FakeError | null } | "throw";

function makeClient(
  handler: (table: string, column: string) => HandlerResult
): unknown {
  return {
    from(table: string) {
      return {
        select(column: string) {
          return {
            async limit() {
              const result = handler(table, column);
              if (result === "throw") {
                throw new Error("connect ECONNREFUSED 127.0.0.1:5432");
              }
              return { error: result.error ?? null };
            },
          };
        },
      };
    },
  };
}

function healthyClient(
  overrides: Record<string, HandlerResult> = {}
): unknown {
  return makeClient((table, column) => {
    const key = `${table}.${column}`;
    if (key in overrides) return overrides[key];
    if (`${table}.*` in overrides) return overrides[`${table}.*`];
    return { error: null };
  });
}

async function getHealth(query = "") {
  const res = await GET(
    new Request(`http://localhost/api/health${query}`, { method: "GET" })
  );
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  mocks.env.isSupabaseConfigured = true;
  mocks.serviceRoleConfigured = true;
  mocks.client = healthyClient();
});

describe("health and readiness endpoints", () => {
  it("returns liveness without exposing database configuration", async () => {
    mocks.env.isSupabaseConfigured = false;
    const { status, body } = await getHealth("?mode=live");
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: "ok", check: "liveness" });
    expect(body.supabase).toBeUndefined();
  });

  it("returns 200 and marks all checks ok for a healthy database", async () => {
    const { status, body } = await getHealth();
    expect(status).toBe(200);
    expect(body).toMatchObject({
      status: "ok",
      check: "readiness",
      ready: true,
      supabase: {
        configured: true,
        serviceRoleConfigured: true,
        databaseReachable: true,
        schemaReady: true,
        missingTables: [],
        missingColumns: [],
        missingMigrations: [],
        diagnostic: null,
      },
    });
    expect(body.supabase.tableChecks.games).toBe("ok");
    expect(body.supabase.tableChecks.api_rate_limits).toBe("ok");
    expect(body.supabase.tableChecks.business_entitlements).toBe("ok");
    expect(body.supabase.tableChecks.scan_usage_events).toBe("ok");
    expect(body.supabase.columnChecks["business_entitlements.unlimited_scans"]).toBe("ok");
  });

  it("returns 503 when a required table is missing", async () => {
    mocks.client = healthyClient({
      "business_entitlements.*": {
        error: {
          code: "42P01",
          message: 'relation "public.business_entitlements" does not exist',
        },
      },
    });
    const { status, body } = await getHealth();
    expect(status).toBe(503);
    expect(body.ready).toBe(false);
    expect(body.supabase.databaseReachable).toBe(true);
    expect(body.supabase.schemaReady).toBe(false);
    expect(body.supabase.missingTables).toContain("business_entitlements");
    expect(body.supabase.tableChecks.business_entitlements).toBe("missing");
    expect(body.supabase.diagnostic).toContain("Missing required tables");
  });

  it("returns 503 when a required migration column is missing", async () => {
    mocks.client = healthyClient({
      "business_entitlements.unlimited_scans": {
        error: {
          code: "42703",
          message: 'column "unlimited_scans" does not exist',
        },
      },
    });
    const { status, body } = await getHealth();
    expect(status).toBe(503);
    expect(body.ready).toBe(false);
    expect(body.supabase.databaseReachable).toBe(true);
    expect(body.supabase.schemaReady).toBe(false);
    expect(body.supabase.missingColumns).toContain(
      "business_entitlements.unlimited_scans"
    );
    expect(body.supabase.missingMigrations).toContain(
      "0016_critical_security_and_quota_fixes.sql"
    );
    expect(body.supabase.diagnostic).toContain("Missing required schema");
  });

  it("returns 503 for invalid credentials without leaking raw errors", async () => {
    mocks.client = makeClient(() => ({
      error: { code: "401", message: "Invalid API key: supersecret-value" },
    }));
    const { status, body } = await getHealth();
    expect(status).toBe(503);
    expect(body.ready).toBe(false);
    expect(body.supabase.databaseReachable).toBe(true);
    expect(body.supabase.schemaReady).toBe(false);
    expect(body.supabase.diagnostic).toBe("Database credentials were rejected.");
    expect(JSON.stringify(body)).not.toContain("supersecret-value");
    expect(JSON.stringify(body)).not.toContain("Invalid API key");
  });

  it("returns 503 when the database service is unavailable", async () => {
    mocks.client = makeClient(() => "throw");
    const { status, body } = await getHealth();
    expect(status).toBe(503);
    expect(body.ready).toBe(false);
    expect(body.supabase.databaseReachable).toBe(false);
    expect(body.supabase.schemaReady).toBe(false);
    expect(body.supabase.diagnostic).toBe("Database service is unavailable.");
    expect(JSON.stringify(body)).not.toContain("ECONNREFUSED");
    expect(JSON.stringify(body)).not.toContain("127.0.0.1");
  });

  it("does not need anonymous access to protected tables", async () => {
    // The trusted server client can read protected tables that reject anon.
    const { status, body } = await getHealth();
    expect(status).toBe(200);
    expect(body.ready).toBe(true);
    expect(body.supabase.tableChecks.business_entitlements).toBe("ok");
    expect(body.supabase.tableChecks.scan_usage_events).toBe("ok");
    expect(body.supabase.tableChecks.api_rate_limits).toBe("ok");
    expect(body.supabase.tableChecks.application_error_events).toBe("ok");
  });

  it("distinguishes authorization restrictions from an outage", async () => {
    expect(
      classifyReadinessError({
        code: "42501",
        message: "permission denied for table business_entitlements",
      })
    ).toBe("permission");
    expect(classifyReadinessError({ code: "ECONNREFUSED" })).toBe("unavailable");

    mocks.client = makeClient((table) =>
      table === "business_entitlements"
        ? {
            error: {
              code: "42501",
              message: "permission denied for table business_entitlements",
            },
          }
        : { error: null }
    );
    const { status, body } = await getHealth();
    expect(status).toBe(503);
    expect(body.supabase.databaseReachable).toBe(true);
    expect(body.supabase.tableChecks.business_entitlements).toBe("restricted");
    expect(body.supabase.diagnostic).toBe(
      "Database authorization rejected a required schema check."
    );
    expect(body.supabase.diagnostic).not.toContain("unavailable");
  });

  it("returns 503 when server database credentials are not configured", async () => {
    mocks.serviceRoleConfigured = false;
    mocks.client = null;
    const { status, body } = await getHealth();
    expect(status).toBe(503);
    expect(body.ready).toBe(false);
    expect(body.supabase.diagnostic).toBe(
      "Server database credentials are not configured."
    );
  });
});
