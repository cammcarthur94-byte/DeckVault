import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";
import {
  consumeScanUsage,
  defaultEntitlement,
  effectiveMonthlyScanQuota,
  getBusinessEntitlement,
} from "@/lib/entitlements";
import {
  getRateLimitConfig,
  resetRateLimitMemoryForTests,
} from "@/lib/rate-limit";

const migration0015 = readFileSync(
  path.join(
    process.cwd(),
    "supabase/migrations/0015_saas_production_infrastructure.sql"
  ),
  "utf8"
);
const migration0016 = readFileSync(
  path.join(
    process.cwd(),
    "supabase/migrations/0016_critical_security_and_quota_fixes.sql"
  ),
  "utf8"
);

const originalQuota = process.env.DEFAULT_MONTHLY_SCAN_QUOTA;

afterEach(() => {
  resetRateLimitMemoryForTests();
  if (originalQuota === undefined) delete process.env.DEFAULT_MONTHLY_SCAN_QUOTA;
  else process.env.DEFAULT_MONTHLY_SCAN_QUOTA = originalQuota;
  vi.restoreAllMocks();
});

describe("0016 entitlement and scan usage access control", () => {
  it("removes every client write policy and table privilege", () => {
    for (const policy of [
      "business_entitlements_owner_insert",
      "business_entitlements_owner_update",
      "business_entitlements_owner_delete",
      "scan_usage_events_staff_insert",
      "scan_usage_events_owner_delete",
    ]) {
      expect(migration0016).toMatch(
        new RegExp(`drop policy if exists "${policy}"`, "i")
      );
    }
    expect(migration0016).not.toMatch(
      /create policy[\s\S]*?on public\.(business_entitlements|scan_usage_events)\s+for (insert|update|delete)/i
    );
    expect(migration0016).toMatch(
      /revoke select, insert, update, delete, truncate\s+on public\.business_entitlements\s+from public, anon, authenticated;/i
    );
    expect(migration0016).toMatch(
      /revoke select, insert, update, delete, truncate\s+on public\.scan_usage_events\s+from public, anon, authenticated;/i
    );
  });

  it("preserves tenant-scoped reads for workspace members and blocks anonymous reads", () => {
    expect(migration0015).toMatch(
      /create policy "business_entitlements_tenant_select" on public\.business_entitlements\s+for select using \(public\.is_business_member\(business_id\)\);/i
    );
    expect(migration0015).toMatch(
      /create policy "scan_usage_events_tenant_select" on public\.scan_usage_events\s+for select using \(public\.is_business_member\(business_id\)\);/i
    );
    expect(migration0016).not.toMatch(
      /drop policy if exists "(business_entitlements|scan_usage_events)_tenant_select"/i
    );
    expect(migration0016).toMatch(
      /grant select on public\.business_entitlements to authenticated;/i
    );
    expect(migration0016).toMatch(
      /grant select on public\.scan_usage_events to authenticated;/i
    );
    expect(migration0016).not.toMatch(
      /grant select on public\.(business_entitlements|scan_usage_events) to anon/i
    );
  });

  it("treats members, admins, and owners the same for writes: none may write from a client session", () => {
    // Older policies allowed owner/admin/staff roles. They are all removed.
    expect(migration0015).toContain("has_business_role(business_id, array['owner', 'admin'])");
    expect(migration0015).toContain(
      "has_business_role(business_id, array['owner', 'admin', 'staff'])"
    );
    expect(migration0016).toMatch(
      /drop policy if exists "business_entitlements_owner_update"[\s\S]*?drop policy if exists "scan_usage_events_owner_delete"/i
    );
    expect(migration0016).not.toMatch(
      /create policy[^;]*has_business_role\([^)]*\)[^;]*on public\.(business_entitlements|scan_usage_events)/i
    );
  });

  it("keeps cross-tenant access blocked through membership checks", () => {
    expect(migration0016).toMatch(
      /if not public\.is_business_member\(p_business_id\) then\s+raise exception 'Not a member of this business';/i
    );
    expect(migration0015).toMatch(
      /business_entitlements_tenant_select[\s\S]*?is_business_member\(business_id\)/i
    );
    expect(migration0015).toMatch(
      /scan_usage_events_tenant_select[\s\S]*?is_business_member\(business_id\)/i
    );
  });

  it("keeps service-role table and function access working", () => {
    expect(migration0016).toMatch(
      /grant all on public\.business_entitlements to service_role;/i
    );
    expect(migration0016).toMatch(
      /grant all on public\.scan_usage_events to service_role;/i
    );
    expect(migration0016).toMatch(
      /grant execute on function public\.consume_scan_usage\(uuid, uuid, uuid, uuid, text, text, integer, boolean\)\s+to authenticated, service_role;/i
    );
    expect(migration0016).toMatch(
      /grant execute on function public\.consume_scan_usage\(uuid, uuid, uuid, uuid, text, text, integer\)\s+to authenticated, service_role;/i
    );
  });
});

describe("0016 quota model and RPC hardening", () => {
  it("uses an explicit unlimited flag and rejects ambiguous quota rows", () => {
    expect(migration0016).toMatch(
      /add column if not exists unlimited_scans boolean not null default false;/i
    );
    expect(migration0016).toMatch(
      /add constraint business_entitlements_scan_quota_explicit check \(/i
    );
    expect(migration0016).toMatch(
      /unlimited_scans = false and monthly_scan_quota is not null/i
    );
    expect(migration0016).toMatch(
      /elsif v_quota is null then\s+-- Missing quota data is never unlimited\. Use the explicit default\./i
    );
    expect(migration0016).toMatch(
      /if not v_unlimited and v_used >= v_quota then/i
    );
  });

  it("binds authenticated scan usage to auth.uid and ignores caller-supplied user IDs", () => {
    expect(migration0016).toMatch(
      /v_is_service := coalesce\(auth\.role\(\), ''\) = 'service_role';/i
    );
    expect(migration0016).toMatch(/v_caller_uid := auth\.uid\(\);/i);
    expect(migration0016).toMatch(
      /if p_user_id is not null and p_user_id <> v_caller_uid then\s+raise exception 'User ID does not match authenticated user';/i
    );
    expect(migration0016).toMatch(/v_user_id := v_caller_uid;/i);
    expect(migration0016).toMatch(
      /insert into public\.scan_usage_events \([\s\S]*?\) values \([\s\S]*?v_user_id,/i
    );
  });

  it("keeps the legacy 7-argument wrapper safe and never unlimited by default", () => {
    expect(migration0016).toMatch(
      /create or replace function public\.consume_scan_usage\([\s\S]*?p_default_quota integer\s*\)[\s\S]*?p_default_quota,\s+false\s+\);/i
    );
  });

  it("restricts rate-limit RPC execution to service_role only", () => {
    const grant = migration0016.match(
      /grant execute on function public\.consume_rate_limit\([^;]+;/i
    );
    expect(grant?.[0]).toMatch(/to service_role;\s*$/i);
    expect(grant?.[0]).not.toMatch(/to\s+(public|anon|authenticated)/i);
    expect(migration0016).toMatch(
      /revoke all on function public\.consume_rate_limit\(text, integer, integer\)\s+from public, anon, authenticated;/i
    );
    expect(migration0016).toMatch(/p_bucket_key ~ '\\s'/i);
  });
});

describe("TypeScript quota rules match SQL rules", () => {
  it("uses the default quota at 500 and honors a numeric override", () => {
    delete process.env.DEFAULT_MONTHLY_SCAN_QUOTA;
    expect(defaultEntitlement("biz-1")).toMatchObject({
      monthlyScanQuota: 500,
      unlimitedScans: false,
    });
    expect(effectiveMonthlyScanQuota(defaultEntitlement("biz-1"))).toBe(500);

    process.env.DEFAULT_MONTHLY_SCAN_QUOTA = "25";
    const plan = defaultEntitlement("biz-1");
    expect(plan).toMatchObject({ monthlyScanQuota: 25, unlimitedScans: false });
    expect(effectiveMonthlyScanQuota(plan)).toBe(25);
  });

  it("represents an unlimited default explicitly instead of using missing quota", () => {
    process.env.DEFAULT_MONTHLY_SCAN_QUOTA = "unlimited";
    const plan = defaultEntitlement("biz-1");
    expect(plan).toMatchObject({ monthlyScanQuota: null, unlimitedScans: true });
    expect(effectiveMonthlyScanQuota(plan)).toBeNull();
  });

  it("never treats a database null quota as unlimited without the explicit flag", async () => {
    process.env.DEFAULT_MONTHLY_SCAN_QUOTA = "7";
    const fake = createFakeSupabase({
      tables: {
        business_entitlements: [
          {
            id: "ent-legacy",
            business_id: "biz-1",
            plan_key: "legacy",
            plan_name: "Legacy",
            status: "active",
            monthly_scan_quota: null,
          },
        ],
      },
    });
    const { entitlement } = await getBusinessEntitlement(fake.client, "biz-1");
    expect(entitlement.unlimitedScans).toBe(false);
    expect(effectiveMonthlyScanQuota(entitlement)).toBe(7);
  });

  it("uses unlimited only when unlimited_scans is true", async () => {
    process.env.DEFAULT_MONTHLY_SCAN_QUOTA = "7";
    const fake = createFakeSupabase({
      tables: {
        business_entitlements: [
          {
            id: "ent-unlimited",
            business_id: "biz-1",
            plan_key: "unlimited",
            plan_name: "Unlimited",
            status: "active",
            monthly_scan_quota: null,
            unlimited_scans: true,
          },
        ],
      },
    });
    const { entitlement } = await getBusinessEntitlement(fake.client, "biz-1");
    expect(entitlement.unlimitedScans).toBe(true);
    expect(effectiveMonthlyScanQuota(entitlement)).toBeNull();
  });

  it("blocks suspended and canceled plans with quota 0", () => {
    expect(
      effectiveMonthlyScanQuota({
        ...defaultEntitlement("biz-1"),
        status: "suspended",
      })
    ).toBe(0);
    expect(
      effectiveMonthlyScanQuota({
        ...defaultEntitlement("biz-1"),
        status: "canceled",
        unlimitedScans: true,
        monthlyScanQuota: null,
      })
    ).toBe(0);
  });

  it("passes explicit default quota and unlimited flags to the atomic RPC", async () => {
    process.env.DEFAULT_MONTHLY_SCAN_QUOTA = "unlimited";
    const calls: Array<Record<string, unknown>> = [];
    const fake = createFakeSupabase({
      rpc: (fn, args) => {
        expect(fn).toBe("consume_scan_usage");
        calls.push(args);
        return {
          data: [
            {
              allowed: true,
              already_recorded: false,
              used: 1,
              quota: null,
              period_start: "2026-12-01",
              resets_at: "2027-01-01T00:00:00Z",
            },
          ],
          error: null,
        };
      },
    });
    const result = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      sourceType: "desktop_upload",
      idempotencyKey: "scan:unlimited-1",
    });
    expect(calls[0]).toMatchObject({
      p_default_quota: null,
      p_default_unlimited: true,
      p_user_id: "user-1",
    });
    expect(result).toMatchObject({
      allowed: true,
      quota: null,
      remaining: null,
    });
  });

  it("does not treat missing quota data as unlimited in the fallback path", async () => {
    process.env.DEFAULT_MONTHLY_SCAN_QUOTA = "1";
    const fake = createFakeSupabase({
      tables: {
        business_entitlements: [
          {
            id: "ent-missing",
            business_id: "biz-1",
            plan_key: "broken",
            plan_name: "Broken",
            status: "active",
            monthly_scan_quota: null,
            unlimited_scans: false,
          },
        ],
        scan_usage_events: [],
      },
    });
    const first = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      sourceType: "desktop_upload",
      idempotencyKey: "scan:fallback-1",
    });
    expect(first).toMatchObject({ allowed: true, quota: 1, used: 1 });
    const second = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      sourceType: "desktop_upload",
      idempotencyKey: "scan:fallback-2",
    });
    expect(second).toMatchObject({
      allowed: false,
      quotaExceeded: true,
      quota: 1,
      used: 1,
    });
  });

  it("handles concurrent quota consumption and idempotent retries atomically", async () => {
    process.env.DEFAULT_MONTHLY_SCAN_QUOTA = "2";
    let used = 0;
    const keys = new Set<string>();
    let chain: Promise<unknown> = Promise.resolve();

    const fake = createFakeSupabase({
      rpc: (fn, args) => {
        if (fn !== "consume_scan_usage") {
          return { data: null, error: { message: "unexpected RPC" } };
        }
        const task = chain.then(() => {
          const key = String(args.p_idempotency_key);
          if (keys.has(key)) {
            return {
              data: [
                {
                  allowed: true,
                  already_recorded: true,
                  used,
                  quota: 2,
                  period_start: "2026-12-01",
                  resets_at: "2027-01-01T00:00:00Z",
                },
              ],
              error: null,
            };
          }
          if (used >= 2) {
            return {
              data: [
                {
                  allowed: false,
                  already_recorded: false,
                  used,
                  quota: 2,
                  period_start: "2026-12-01",
                  resets_at: "2027-01-01T00:00:00Z",
                },
              ],
              error: null,
            };
          }
          used += 1;
          keys.add(key);
          return {
            data: [
              {
                allowed: true,
                already_recorded: false,
                used,
                quota: 2,
                period_start: "2026-12-01",
                resets_at: "2027-01-01T00:00:00Z",
              },
            ],
            error: null,
          };
        });
        chain = task;
        return task;
      },
    });

    const results = await Promise.all(
      ["k1", "k2", "k3", "k4"].map((key) =>
        consumeScanUsage(fake.client, {
          businessId: "biz-1",
          userId: "user-1",
          sourceType: "desktop_upload",
          idempotencyKey: key,
        })
      )
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(2);
    expect(results.filter((r) => !r.allowed && r.quotaExceeded)).toHaveLength(2);
    expect(used).toBe(2);

    const retry = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      sourceType: "desktop_upload",
      idempotencyKey: "k1",
    });
    expect(retry).toMatchObject({ allowed: true, alreadyRecorded: true });
    expect(used).toBe(2);
  });
});

describe("rate limit scopes", () => {
  it("defines server-side limits for the newly protected endpoints", () => {
    expect(getRateLimitConfig("finish_verify")).toMatchObject({ windowSeconds: 60 });
    expect(getRateLimitConfig("catalog_image")).toMatchObject({ windowSeconds: 60 });
    expect(getRateLimitConfig("catalog_search")).toMatchObject({ windowSeconds: 60 });
    expect(getRateLimitConfig("bulk")).toMatchObject({ windowSeconds: 60 });
    expect(getRateLimitConfig("scan_upload").limit).toBeGreaterThan(0);
    expect(getRateLimitConfig("publish").limit).toBeGreaterThan(0);
    expect(getRateLimitConfig("import").limit).toBeGreaterThan(0);
  });
});
