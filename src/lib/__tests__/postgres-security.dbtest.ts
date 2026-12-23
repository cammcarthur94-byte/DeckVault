import { randomUUID } from "node:crypto";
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

async function createUser(): Promise<string> {
  const id = randomUUID();
  await harness.query("insert into auth.users (id, email) values ($1::uuid, $2)", [
    id,
    `${id.slice(0, 8)}@security.test`,
  ]);
  return id;
}

async function createBusiness(ownerId: string): Promise<string> {
  const id = randomUUID();
  await harness.query(
    "insert into public.businesses (id, name, slug, created_by) values ($1::uuid, $2, $3, $4::uuid)",
    [id, `Security ${id.slice(0, 6)}`, `security-${id}`, ownerId]
  );
  await harness.query(
    "insert into public.business_members (business_id, user_id, role) values ($1::uuid, $2::uuid, 'owner')",
    [id, ownerId]
  );
  return id;
}

async function createInventoryItem(
  businessId: string,
  sku: string,
  quantity = 3
): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.inventory_items
      (id, business_id, sku, card_name, game_slug, quantity, reserved_quantity, currency, listing_status)
     values ($1::uuid, $2::uuid, $3, 'Pikachu', 'pokemon', $4, 0, 'USD', 'unlisted')`,
    [id, businessId, sku, quantity]
  );
  return id;
}

async function seedEntitlement(businessId: string): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.business_entitlements
      (id, business_id, plan_key, plan_name, monthly_scan_quota, unlimited_scans, status)
     values ($1::uuid, $2::uuid, 'test_plan', 'Test plan', 10, false, 'active')`,
    [id, businessId]
  );
  return id;
}

async function seedUsageEvent(
  businessId: string,
  userId: string
): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.scan_usage_events
      (id, business_id, user_id, source_type, idempotency_key, quota_period_start)
     values ($1::uuid, $2::uuid, $3::uuid, 'desktop_upload', $4, current_date)`,
    [id, businessId, userId, `usage-${id}`]
  );
  return id;
}

describe("real PostgreSQL permission security", () => {
  it("blocks anonymous inventory writes and keeps rows unchanged", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const itemId = await createInventoryItem(businessId, "ANON-1", 3);

    const anonInsert = () =>
      harness.withAuth({ role: "anon", userId: null }, (client) =>
        client.query(
          `insert into public.inventory_items
            (business_id, sku, card_name, game_slug, quantity, reserved_quantity, currency, listing_status)
           values ($1::uuid, 'ANON-HACK', 'Pikachu', 'pokemon', 99, 0, 'USD', 'unlisted')`,
          [businessId]
        )
      );
    await expect(anonInsert()).rejects.toMatchObject({ code: "42501" });

    const updateResult = await harness.withAuth(
      { role: "anon", userId: null },
      (client) =>
        client.query(
          "update public.inventory_items set quantity = 999 where id = $1::uuid",
          [itemId]
        )
    );
    expect(updateResult.rowCount).toBe(0);

    const deleteResult = await harness.withAuth(
      { role: "anon", userId: null },
      (client) =>
        client.query(
          "delete from public.inventory_items where id = $1::uuid",
          [itemId]
        )
    );
    expect(deleteResult.rowCount).toBe(0);

    const anonSelect = await harness.withAuth(
      { role: "anon", userId: null },
      (client) =>
        client.query(
          "select quantity from public.inventory_items where id = $1::uuid",
          [itemId]
        )
    );
    expect(anonSelect.rows).toHaveLength(0);

    const after = await harness.query<{ quantity: number }>(
      "select quantity from public.inventory_items where id = $1::uuid",
      [itemId]
    );
    expect(after.rows[0].quantity).toBe(3);
    const count = await harness.query<{ count: string }>(
      "select count(*) from public.inventory_items where business_id = $1::uuid",
      [businessId]
    );
    expect(Number(count.rows[0].count)).toBe(1);
  });

  it("prevents users and anonymous clients from changing entitlements", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const entitlementId = await seedEntitlement(businessId);

    const visible = await harness.withAuth(
      { role: "authenticated", userId: owner },
      (client) =>
        client.query<{ monthly_scan_quota: number }>(
          "select monthly_scan_quota from public.business_entitlements where id = $1::uuid",
          [entitlementId]
        )
    );
    expect(visible.rows).toEqual([{ monthly_scan_quota: 10 }]);

    const mutations = [
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query(
            "update public.business_entitlements set monthly_scan_quota = 999999, unlimited_scans = true where id = $1::uuid",
            [entitlementId]
          )
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query(
            "delete from public.business_entitlements where id = $1::uuid",
            [entitlementId]
          )
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query(
            `insert into public.business_entitlements
              (business_id, plan_key, plan_name, monthly_scan_quota)
             values ($1::uuid, 'self_created', 'Self created', 999999)`,
            [businessId]
          )
        ),
      () =>
        harness.withAuth({ role: "anon", userId: null }, (client) =>
          client.query(
            "select * from public.business_entitlements where business_id = $1::uuid",
            [businessId]
          )
        ),
    ];
    for (const mutate of mutations) {
      await expect(mutate()).rejects.toMatchObject({ code: "42501" });
    }

    const after = await harness.query<{
      monthly_scan_quota: number;
      unlimited_scans: boolean;
    }>(
      "select monthly_scan_quota, unlimited_scans from public.business_entitlements where id = $1::uuid",
      [entitlementId]
    );
    expect(after.rows[0]).toEqual({ monthly_scan_quota: 10, unlimited_scans: false });
    const count = await harness.query<{ count: string }>(
      "select count(*) from public.business_entitlements where business_id = $1::uuid",
      [businessId]
    );
    expect(Number(count.rows[0].count)).toBe(1);
  });

  it("prevents users from changing or deleting scan usage records", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const usageId = await seedUsageEvent(businessId, owner);

    const visible = await harness.withAuth(
      { role: "authenticated", userId: owner },
      (client) =>
        client.query<{ id: string }>(
          "select id from public.scan_usage_events where business_id = $1::uuid",
          [businessId]
        )
    );
    expect(visible.rows.map((row) => row.id)).toEqual([usageId]);

    const mutations = [
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query(
            "delete from public.scan_usage_events where id = $1::uuid",
            [usageId]
          )
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query(
            "update public.scan_usage_events set source_type = 'tampered' where id = $1::uuid",
            [usageId]
          )
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query(
            `insert into public.scan_usage_events
              (business_id, user_id, source_type, idempotency_key, quota_period_start)
             values ($1::uuid, $2::uuid, 'tampered', $3, current_date)`,
            [businessId, owner, `usage-hack-${randomUUID()}`]
          )
        ),
    ];
    for (const mutate of mutations) {
      await expect(mutate()).rejects.toMatchObject({ code: "42501" });
    }

    const after = await harness.query<{ count: string; source_type: string }>(
      "select count(*)::text as count, min(source_type) as source_type from public.scan_usage_events where business_id = $1::uuid",
      [businessId]
    );
    expect(after.rows[0]).toEqual({ count: "1", source_type: "desktop_upload" });
  });

  it("blocks cross-tenant reads, writes, and scan RPC use", async () => {
    const ownerA = await createUser();
    const ownerB = await createUser();
    const businessA = await createBusiness(ownerA);
    const businessB = await createBusiness(ownerB);
    const itemA = await createInventoryItem(businessA, "TENANT-A", 4);
    await seedEntitlement(businessA);
    await seedUsageEvent(businessA, ownerA);

    const catalogId = randomUUID();
    await harness.query(
      `insert into public.card_catalog
        (id, game_slug, external_provider, external_id, card_name, set_name)
       values ($1::uuid, 'pokemon', 'test', $2, 'Pikachu', 'Test Set')`,
      [catalogId, `tenant-${catalogId}`]
    );
    const sessionId = randomUUID();
    await harness.query(
      `insert into public.scan_sessions (id, business_id, name, status)
       values ($1::uuid, $2::uuid, 'Tenant A session', 'active')`,
      [sessionId, businessA]
    );
    const scanItemId = randomUUID();
    await harness.query(
      `insert into public.scan_items
        (id, business_id, session_id, source_type, front_image_path, status, matched_catalog_id, idempotency_key)
       values ($1::uuid, $2::uuid, $3::uuid, 'desktop_upload', 'test.jpg', 'matched', $4::uuid, $5)`,
      [scanItemId, businessA, sessionId, catalogId, `tenant-scan-${scanItemId}`]
    );

    const visible = await harness.withAuth(
      { role: "authenticated", userId: ownerB },
      async (client) => {
        const inventory = await client.query(
          "select id from public.inventory_items where business_id = $1::uuid",
          [businessA]
        );
        const entitlements = await client.query(
          "select id from public.business_entitlements where business_id = $1::uuid",
          [businessA]
        );
        const usage = await client.query(
          "select id from public.scan_usage_events where business_id = $1::uuid",
          [businessA]
        );
        return {
          inventory: inventory.rows.length,
          entitlements: entitlements.rows.length,
          usage: usage.rows.length,
        };
      }
    );
    expect(visible).toEqual({ inventory: 0, entitlements: 0, usage: 0 });

    const updateResult = await harness.withAuth(
      { role: "authenticated", userId: ownerB },
      (client) =>
        client.query(
          "update public.inventory_items set quantity = 99 where id = $1::uuid",
          [itemA]
        )
    );
    expect(updateResult.rowCount).toBe(0);

    const deleteResult = await harness.withAuth(
      { role: "authenticated", userId: ownerB },
      (client) =>
        client.query("delete from public.inventory_items where id = $1::uuid", [
          itemA,
        ])
    );
    expect(deleteResult.rowCount).toBe(0);

    await expect(
      harness.withAuth({ role: "authenticated", userId: ownerB }, (client) =>
        client.query(
          `insert into public.inventory_items
            (business_id, sku, card_name, game_slug, quantity, reserved_quantity, currency, listing_status)
           values ($1::uuid, 'CROSS-TENANT', 'Pikachu', 'pokemon', 1, 0, 'USD', 'unlisted')`,
          [businessA]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });

    const rpcResult = await harness.withAuth(
      { role: "authenticated", userId: ownerB },
      (client) =>
        client.query<{ result: { status: string } }>(
          `select public.add_scan_item_to_inventory(
             $1::uuid, $2::uuid, $3::uuid, $4::uuid, null, 1, null, 'cross tenant'
           ) as result`,
          [businessA, ownerB, scanItemId, itemA]
        )
    );
    expect(rpcResult.rows[0].result.status).toBe("forbidden");

    const after = await harness.query<{ quantity: number }>(
      "select quantity from public.inventory_items where id = $1::uuid",
      [itemA]
    );
    expect(after.rows[0].quantity).toBe(4);
    const crossRows = await harness.query<{ count: string }>(
      "select count(*) from public.inventory_items where business_id = $1::uuid and sku = 'CROSS-TENANT'",
      [businessA]
    );
    expect(Number(crossRows.rows[0].count)).toBe(0);

    // Owner B still has full normal access to their own workspace.
    const own = await harness.withAuth(
      { role: "authenticated", userId: ownerB },
      (client) =>
        client.query(
          "select id from public.business_members where business_id = $1::uuid and user_id = $2::uuid",
          [businessB, ownerB]
        )
    );
    expect(own.rows).toHaveLength(1);
  });

  it("protects cron execution logs from client roles and runs the response sync safely", async () => {
    const userId = await createUser();

    await expect(
      harness.withAuth({ role: "anon", userId: null }, (client) =>
        client.query("select * from public.cron_execution_log")
      )
    ).rejects.toMatchObject({ code: "42501" });

    await expect(
      harness.withAuth({ role: "authenticated", userId }, (client) =>
        client.query("select * from public.cron_execution_log")
      )
    ).rejects.toMatchObject({ code: "42501" });

    const visible = await harness.withAuth({ role: "service_role" }, (client) =>
      client.query<{ count: number }>(
        "select count(*)::int as count from public.cron_execution_log"
      )
    );
    expect(visible.rows[0].count).toBe(0);

    const synced = await harness.query<{ updated: number }>(
      "select public.sync_deckledger_cron_responses() as updated"
    );
    expect(Number(synced.rows[0].updated)).toBe(0);
  });

  it("keeps service-role writes, rate-limit RPC, and monitoring functional", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const entitlementId = await seedEntitlement(businessId);

    const updated = await harness.withAuth({ role: "service_role" }, (client) =>
      client.query(
        "update public.business_entitlements set monthly_scan_quota = 50 where id = $1::uuid returning monthly_scan_quota",
        [entitlementId]
      )
    );
    expect(updated.rows[0].monthly_scan_quota).toBe(50);

    const insertedUsage = await harness.withAuth({ role: "service_role" }, (client) =>
      client.query(
        `insert into public.scan_usage_events
          (business_id, user_id, source_type, idempotency_key, quota_period_start)
         values ($1::uuid, $2::uuid, 'desktop_upload', $3, current_date) returning id`,
        [businessId, owner, `service-usage-${randomUUID()}`]
      )
    );
    expect(insertedUsage.rows).toHaveLength(1);

    const insertedError = await harness.withAuth({ role: "service_role" }, (client) =>
      client.query(
        `insert into public.application_error_events
          (business_id, category, event, severity, message, request_id)
         values ($1::uuid, 'application', 'security_test_event', 'error', 'test', 'req-security-test')
         returning id`,
        [businessId]
      )
    );
    expect(insertedError.rows).toHaveLength(1);

    const bucket = `security-test-${randomUUID()}`;
    const rateLimitCall = () =>
      harness.withAuth({ role: "service_role" }, (client) =>
        client.query<{
          allowed: boolean;
          remaining: number;
          retry_after_seconds: number;
        }>(
          "select * from public.consume_rate_limit($1, 2, 60)",
          [bucket]
        )
      );
    const first = await rateLimitCall();
    const second = await rateLimitCall();
    const third = await rateLimitCall();
    expect([first.rows[0].allowed, second.rows[0].allowed, third.rows[0].allowed]).toEqual([
      true,
      true,
      false,
    ]);
    expect(third.rows[0].remaining).toBe(0);
    expect(third.rows[0].retry_after_seconds).toBeGreaterThan(0);

    const stored = await harness.query<{ count: number }>(
      "select count from public.api_rate_limits where bucket_key = $1",
      [bucket]
    );
    expect(stored.rows[0].count).toBe(2);

    await expect(
      harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
        client.query("select * from public.consume_rate_limit($1, 2, 60)", [bucket])
      )
    ).rejects.toMatchObject({ code: "42501" });
  });
});
