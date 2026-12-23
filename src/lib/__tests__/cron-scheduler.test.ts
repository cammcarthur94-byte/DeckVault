import { promises as fs } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        in: () => chain,
        order: () => chain,
        limit: () => Promise.resolve({ data: [], error: null }),
      };
      return chain;
    },
  }),
}));

import { GET as getScanJobs } from "@/app/api/cron/scan-jobs/route";
import { GET as getMarketplaceSync } from "@/app/api/cron/marketplace-sync/route";

const originalCronSecret = process.env.CRON_SECRET;

afterEach(() => {
  if (originalCronSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = originalCronSecret;
});

describe("Supabase Cron scheduler migration", () => {
  it("defines Vault-backed jobs, schedules, endpoints, and duplicate scheduling removal", async () => {
    const root = process.cwd();
    const migration = await fs.readFile(
      path.join(root, "supabase", "migrations", "0018_supabase_cron_scheduler.sql"),
      "utf8"
    );

    expect(migration).toContain("create extension if not exists pg_cron with schema pg_catalog;");
    expect(migration).toContain("create extension if not exists pg_net with schema extensions;");
    expect(migration).toContain("deckledger_cron_secret");
    expect(migration).toContain("deckledger_app_url");
    expect(migration).toContain("public.cron_execution_log");
    expect(migration).toContain("public.queue_deckledger_cron_request");
    expect(migration).toContain("public.sync_deckledger_cron_responses");
    expect(migration).toContain("public.configure_deckledger_cron_jobs");
    expect(migration).toContain("'deckledger-scan-jobs'");
    expect(migration).toContain("'*/2 * * * *'");
    expect(migration).toContain("'/api/cron/scan-jobs'");
    expect(migration).toContain("'deckledger-marketplace-sync'");
    expect(migration).toContain("'*/10 * * * *'");
    expect(migration).toContain("'/api/cron/marketplace-sync'");
    expect(migration).toContain("skipped_overlap");
    expect(migration).toContain("timed_out");
    expect(migration).toContain("no_response");
    expect(migration).not.toMatch(/Bearer\s+[A-Za-z0-9._-]{12,}/i);

    const vercelConfig = JSON.parse(
      await fs.readFile(path.join(root, "vercel.json"), "utf8")
    ) as { crons?: unknown[] };
    expect(vercelConfig.crons ?? []).toEqual([]);
  });

  it("centralizes Vault config reads and validates the app URL origin", async () => {
    const root = process.cwd();
    const migration = await fs.readFile(
      path.join(root, "supabase", "migrations", "0019_cron_security_hardening.sql"),
      "utf8"
    );

    expect(migration).toContain("public.deckledger_cron_config");
    expect(migration).toContain("no path, query, or credentials");
    expect(migration).toContain(
      "revoke all on function public.deckledger_cron_config() from public, anon, authenticated"
    );
    expect(migration).not.toMatch(/Bearer\s+[A-Za-z0-9._-]{12,}/i);
  });
});

describe("Cron endpoint authentication", () => {
  const routes = [
    ["scan-jobs", getScanJobs],
    ["marketplace-sync", getMarketplaceSync],
  ] as const;

  for (const [name, handler] of routes) {
    it(`${name} rejects missing and wrong secrets`, async () => {
      process.env.CRON_SECRET = "test-cron-secret-value";

      const missing = await handler(
        new Request(`https://example.test/api/cron/${name}`, { method: "GET" })
      );
      expect(missing.status).toBe(401);

      const wrong = await handler(
        new Request(`https://example.test/api/cron/${name}`, {
          method: "GET",
          headers: { authorization: "Bearer wrong-secret" },
        })
      );
      expect(wrong.status).toBe(401);
    });

    it(`${name} returns 503 when CRON_SECRET is not configured`, async () => {
      delete process.env.CRON_SECRET;

      const response = await handler(
        new Request(`https://example.test/api/cron/${name}`, {
          method: "GET",
          headers: { authorization: "Bearer any-value" },
        })
      );
      expect(response.status).toBe(503);
    });

    it(`${name} accepts the configured bearer secret and reaches the worker path`, async () => {
      process.env.CRON_SECRET = "test-cron-secret-value";

      const response = await handler(
        new Request(`https://example.test/api/cron/${name}`, {
          method: "GET",
          headers: { authorization: "Bearer test-cron-secret-value" },
        })
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as Record<string, unknown>;
      if (name === "scan-jobs") {
        expect(body).toMatchObject({ ok: true, businesses: 0, results: [] });
      } else {
        expect(body).toMatchObject({ reconciled: 0, summary: [], inventorySync: {} });
      }
    });
  }
});
