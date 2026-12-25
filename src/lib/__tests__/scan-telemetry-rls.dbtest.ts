import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  startPglitePostgres,
  type PglitePostgresHarness,
} from "./helpers/pglite-postgres";

let harness: PglitePostgresHarness;

beforeAll(async () => {
  harness = await startPglitePostgres();
});

afterAll(async () => {
  await harness?.close();
});

const insertTelemetry = `
  insert into public.scan_telemetry_events (stage, outcome, duration_ms)
  values ('upload', 'ok', 12)
`;

describe("scan telemetry RLS", () => {
  it("blocks anonymous clients from writing and reading telemetry", async () => {
    await expect(
      harness.withAuth({ role: "anon" }, (client) =>
        client.query(insertTelemetry)
      )
    ).rejects.toThrow();

    await expect(
      harness.withAuth({ role: "anon" }, (client) =>
        client.query("select id from public.scan_telemetry_events")
      )
    ).rejects.toThrow();

    await expect(
      harness.withAuth({ role: "anon" }, (client) =>
        client.query("update public.scan_telemetry_events set outcome = 'error'")
      )
    ).rejects.toThrow();

    await expect(
      harness.withAuth({ role: "anon" }, (client) =>
        client.query("delete from public.scan_telemetry_events")
      )
    ).rejects.toThrow();
  });

  it("blocks signed-in user-client inserts, reads, updates, and deletes", async () => {
    await expect(
      harness.withAuth({ role: "authenticated" }, (client) =>
        client.query(insertTelemetry)
      )
    ).rejects.toThrow();

    await expect(
      harness.withAuth({ role: "authenticated" }, (client) =>
        client.query("select id from public.scan_telemetry_events")
      )
    ).rejects.toThrow();

    await expect(
      harness.withAuth({ role: "authenticated" }, (client) =>
        client.query("update public.scan_telemetry_events set outcome = 'error'")
      )
    ).rejects.toThrow();

    await expect(
      harness.withAuth({ role: "authenticated" }, (client) =>
        client.query("delete from public.scan_telemetry_events")
      )
    ).rejects.toThrow();
  });

  it("allows QR admin-client inserts and reads", async () => {
    await expect(
      harness.withAuth({ role: "service_role" }, (client) =>
        client.query(insertTelemetry)
      )
    ).resolves.toBeDefined();

    const result = await harness.withAuth({ role: "service_role" }, (client) =>
      client.query("select id from public.scan_telemetry_events")
    );
    expect(result.rows.length).toBeGreaterThan(0);

    await expect(
      harness.withAuth({ role: "service_role" }, (client) =>
        client.query("update public.scan_telemetry_events set outcome = 'error'")
      )
    ).rejects.toThrow();

    const deleted = await harness.withAuth({ role: "service_role" }, (client) =>
      client.query("delete from public.scan_telemetry_events")
    );
    expect(deleted.rowCount).toBeGreaterThan(0);
  });

  it("prunes rows older than the retention window as service role only", async () => {
    await harness.withAuth({ role: "service_role" }, (client) =>
      client.query(
        `insert into public.scan_telemetry_events (stage, outcome, duration_ms, created_at)
         values ('upload', 'ok', 5, now() - interval '60 days'),
                ('upload', 'ok', 5, now() - interval '5 days')`
      )
    );

    await expect(
      harness.withAuth({ role: "authenticated" }, (client) =>
        client.query("select public.prune_scan_telemetry_events(30)")
      )
    ).rejects.toThrow();

    const pruned = await harness.withAuth({ role: "service_role" }, (client) =>
      client.query("select public.prune_scan_telemetry_events(30) as deleted")
    );
    expect(Number(pruned.rows[0]?.deleted)).toBeGreaterThanOrEqual(1);

    const remaining = await harness.withAuth({ role: "service_role" }, (client) =>
      client.query(
        "select count(*)::int as count from public.scan_telemetry_events where created_at < now() - interval '30 days'"
      )
    );
    expect(remaining.rows[0]?.count).toBe(0);
  });
});
