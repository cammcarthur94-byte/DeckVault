import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";
import {
  checkMarketplaceConnectionAllowance,
  consumeScanUsage,
  effectiveMonthlyScanQuota,
  getBusinessEntitlement,
  getScanQuotaPeriod,
  getScanUsageSummary,
  scanQuotaExceededMessage,
} from "@/lib/entitlements";
import { getPlanDefinition, type PlanKey } from "@/lib/billing/plans";
import { SUPPORTED_GAMES } from "@/lib/config/games";

const migration0035 = readFileSync(
  path.join(
    process.cwd(),
    "supabase/migrations/0035_pricing_plans_and_limits.sql"
  ),
  "utf8"
);

const CURRENT_PERIOD = (() => {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
})();

const NEXT_RESET = (() => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
})();

function currentPeriodEvents(count: number, businessId = "biz-1") {
  return Array.from({ length: count }, (_, index) => ({
    id: `evt-${index + 1}`,
    business_id: businessId,
    idempotency_key: `seed:${index + 1}`,
    quota_period_start: CURRENT_PERIOD,
  }));
}

function planEntitlementRow(
  planKey: PlanKey | "trial",
  overrides: Record<string, unknown> = {}
) {
  const plan = getPlanDefinition(planKey);
  const isTrial = planKey === "trial";
  return {
    id: "ent-1",
    business_id: "biz-1",
    plan_key: planKey,
    plan_name: plan ? plan.name : "7-Day Trial",
    status: isTrial ? "trialing" : "active",
    monthly_scan_quota: isTrial ? 50 : plan!.monthlyScanQuota,
    unlimited_scans: false,
    max_connected_marketplaces: isTrial ? 1 : plan!.marketplaceLimit,
    max_users: isTrial ? 1 : plan!.seatLimit,
    trial_ends_at: isTrial
      ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
      : null,
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

/**
 * Test double for the consume_scan_usage SQL RPC. It mirrors migration 0035:
 * monthly quota first, then rollover credits only for active/past_due plans.
 */
function createQuotaBackedSupabase(options: {
  planKey: PlanKey | "trial";
  entitlementOverrides?: Record<string, unknown>;
  events?: number;
  credits?: Array<Record<string, unknown>>;
}) {
  const entitlement = planEntitlementRow(
    options.planKey,
    options.entitlementOverrides ?? {}
  );
  return createFakeSupabase({
    tables: {
      business_entitlements: [entitlement],
      scan_usage_events: currentPeriodEvents(options.events ?? 0),
      scan_credit_grants: options.credits ?? [],
    },
    rpc: (fn, args, tables) => {
      if (fn !== "consume_scan_usage") {
        return { data: null, error: { message: `Unexpected RPC ${fn}` } };
      }
      const row = tables.business_entitlements[0] ?? {};
      const businessId = String(args.p_business_id);
      const key = String(args.p_idempotency_key);
      const list = tables.scan_usage_events;
      const existing = list.find(
        (event) => event.business_id === businessId && event.idempotency_key === key
      );
      const used = list.filter(
        (event) =>
          event.business_id === businessId &&
          event.quota_period_start === CURRENT_PERIOD
      ).length;
      const quota = Number(row.monthly_scan_quota ?? 0);
      const status = String(row.status ?? "active");
      const trialing = status === "trialing";
      const trialExpired =
        trialing &&
        typeof row.trial_ends_at === "string" &&
        Date.parse(row.trial_ends_at) <= Date.now();
      const effectiveQuota = status === "suspended" || status === "canceled" || trialExpired
        ? 0
        : quota;

      const reply = (allowed: boolean, already: boolean) => ({
        data: [
          {
            allowed,
            already_recorded: already,
            used: allowed && !already ? used + 1 : used,
            quota: effectiveQuota,
            period_start: CURRENT_PERIOD,
            resets_at: NEXT_RESET,
          },
        ],
        error: null,
      });

      if (existing) return reply(true, true);

      let allowed = false;
      if (used < effectiveQuota) {
        allowed = true;
      } else if (!trialing && (status === "active" || status === "past_due")) {
        const now = Date.now();
        const credit = tables.scan_credit_grants.find(
          (grant) =>
            grant.business_id === businessId &&
            Number(grant.scans_remaining ?? 0) > 0 &&
            (!grant.expires_at || Date.parse(String(grant.expires_at)) > now)
        );
        if (credit) {
          credit.scans_remaining = Number(credit.scans_remaining) - 1;
          allowed = true;
        }
      }

      if (allowed) {
        list.push({
          id: `evt-${list.length + 1}`,
          business_id: businessId,
          idempotency_key: key,
          quota_period_start: CURRENT_PERIOD,
        });
      }
      return reply(allowed, false);
    },
  });
}

describe("Plan catalog limits match each tier", () => {
  it("Starter, Pro Seller, and Shop / Studio expose the enforced limits", () => {
    expect(getPlanDefinition("starter")).toMatchObject({
      monthlyScanQuota: 3000,
      inventoryLimit: 25000,
      marketplaceLimit: 1,
      seatLimit: 1,
    });
    expect(getPlanDefinition("pro_seller")).toMatchObject({
      monthlyScanQuota: 8000,
      inventoryLimit: null,
      marketplaceLimit: 3,
      seatLimit: 1,
    });
    expect(getPlanDefinition("shop_studio")).toMatchObject({
      monthlyScanQuota: 20000,
      inventoryLimit: null,
      marketplaceLimit: null,
      seatLimit: 5,
    });
  });

  it("all 12 games are available to every plan (no per-game gating)", () => {
    expect(SUPPORTED_GAMES).toHaveLength(12);
    expect(SUPPORTED_GAMES.some((game) => game.category === "sports")).toBe(true);
    for (const plan of ["starter", "pro_seller", "shop_studio"] as const) {
      expect(
        getPlanDefinition(plan)!.features.some((f) =>
          f.toLowerCase().includes("all 12 tcg")
        )
      ).toBe(true);
    }
  });
});

describe("Monthly scan quotas per tier", () => {
  it("Starter allows scan #3,000 and blocks scan #3,001 with an upgrade/top-up prompt", async () => {
    const fake = createQuotaBackedSupabase({
      planKey: "starter",
      events: 2999,
    });
    const last = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      sourceType: "desktop_upload",
      idempotencyKey: "scan:3000",
    });
    expect(last).toMatchObject({
      allowed: true,
      used: 3000,
      quota: 3000,
      remaining: 0,
    });

    const blocked = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      sourceType: "desktop_upload",
      idempotencyKey: "scan:3001",
    });
    expect(blocked).toMatchObject({
      allowed: false,
      used: 3000,
      quota: 3000,
      remaining: 0,
      quotaExceeded: true,
    });
    const message = scanQuotaExceededMessage(blocked);
    expect(message).toContain("3,000");
    expect(message).toContain("Upgrade your plan or add a top-up scan pack");
    expect(fake.tables.scan_usage_events).toHaveLength(3000);
  });

  it("Pro Seller allows scan #8,000 and blocks scan #8,001", async () => {
    const fake = createQuotaBackedSupabase({
      planKey: "pro_seller",
      events: 7999,
    });
    const last = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      sourceType: "desktop_upload",
      idempotencyKey: "scan:8000",
    });
    expect(last).toMatchObject({ allowed: true, used: 8000, quota: 8000 });

    const blocked = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      sourceType: "desktop_upload",
      idempotencyKey: "scan:8001",
    });
    expect(blocked).toMatchObject({ allowed: false, quotaExceeded: true });
  });

  it("Shop / Studio allows scan #20,000 and blocks scan #20,001", async () => {
    const fake = createQuotaBackedSupabase({
      planKey: "shop_studio",
      events: 19999,
    });
    const last = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      sourceType: "mobile_qr",
      idempotencyKey: "scan:20000",
    });
    expect(last).toMatchObject({ allowed: true, used: 20000, quota: 20000 });

    const blocked = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      sourceType: "mobile_qr",
      idempotencyKey: "scan:20001",
    });
    expect(blocked).toMatchObject({ allowed: false, quotaExceeded: true });
  });

  it("retrying the same scan key never consumes a second scan", async () => {
    const fake = createQuotaBackedSupabase({ planKey: "starter", events: 0 });
    const first = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      sourceType: "desktop_upload",
      idempotencyKey: "scan:same",
    });
    const retry = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      sourceType: "desktop_upload",
      idempotencyKey: "scan:same",
    });
    expect(first).toMatchObject({ allowed: true, alreadyRecorded: false, used: 1 });
    expect(retry).toMatchObject({ allowed: true, alreadyRecorded: true, used: 1 });
    expect(fake.tables.scan_usage_events).toHaveLength(1);
  });

  it("top-up credits are spent after the monthly quota and roll over", async () => {
    const fake = createQuotaBackedSupabase({
      planKey: "starter",
      events: 3000,
      credits: [
        {
          id: "credit-1",
          business_id: "biz-1",
          source: "topup",
          pack_key: "topup_1000",
          scans_granted: 1000,
          scans_remaining: 1000,
          rolls_over: true,
          expires_at: null,
        },
      ],
    });
    const firstOver = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      sourceType: "desktop_upload",
      idempotencyKey: "scan:3001",
    });
    expect(firstOver).toMatchObject({ allowed: true, quotaExceeded: false });
    expect(fake.tables.scan_credit_grants[0].scans_remaining).toBe(999);

    // Summary reports the remaining bonus credits and does not show exceeded.
    const { summary } = await getScanUsageSummary(fake.client, {
      businessId: "biz-1",
    });
    expect(summary.bonusCredits).toBe(999);
    expect(summary.remaining).toBe(999);
    expect(summary.quotaExceeded).toBe(false);
  });

  it("expired Test Drive credits are ignored in the usage summary", async () => {
    const fake = createFakeSupabase({
      tables: {
        business_entitlements: [
          {
            id: "ent-1",
            business_id: "biz-1",
            plan_key: "test_drive",
            plan_name: "Test Drive Pack",
            status: "active",
            monthly_scan_quota: 0,
            unlimited_scans: false,
            max_connected_marketplaces: 0,
            max_users: 1,
            trial_ends_at: null,
          },
        ],
        scan_usage_events: [],
        scan_credit_grants: [
          {
            id: "expired",
            business_id: "biz-1",
            scans_remaining: 200,
            expires_at: "2020-01-01T00:00:00.000Z",
          },
          {
            id: "active",
            business_id: "biz-1",
            scans_remaining: 50,
            expires_at: new Date(Date.now() + 86400000).toISOString(),
          },
        ],
      },
    });
    const { summary } = await getScanUsageSummary(fake.client, {
      businessId: "biz-1",
    });
    expect(summary.bonusCredits).toBe(50);
  });

  it("trials get 50 scans and cannot spend rollover top-up credits", async () => {
    const fake = createQuotaBackedSupabase({
      planKey: "trial",
      events: 50,
      credits: [
        {
          id: "credit-1",
          business_id: "biz-1",
          source: "topup",
          scans_remaining: 1000,
          expires_at: null,
        },
      ],
    });
    const blocked = await consumeScanUsage(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      sourceType: "mobile_qr",
      idempotencyKey: "scan:51",
    });
    expect(blocked).toMatchObject({ allowed: false, quotaExceeded: true });
    expect(fake.tables.scan_credit_grants[0].scans_remaining).toBe(1000);
  });

  it("an expired trial has 0 scans and cannot connect marketplaces", async () => {
    const fake = createFakeSupabase({
      tables: {
        business_entitlements: [
          planEntitlementRow("trial", {
            trial_ends_at: "2020-01-01T00:00:00.000Z",
          }),
        ],
        marketplace_connections: [],
      },
    });
    const { entitlement } = await getBusinessEntitlement(fake.client, "biz-1");
    expect(entitlement.trialExpired).toBe(true);
    expect(effectiveMonthlyScanQuota(entitlement)).toBe(0);

    const allowance = await checkMarketplaceConnectionAllowance(fake.client, {
      businessId: "biz-1",
    });
    expect(allowance.allowed).toBe(false);
    expect(allowance.limit).toBe(0);
  });
});

describe("Monthly scan counter reset on billing cycle renewal", () => {
  it("uses a new UTC month period on the 1st of the next month", () => {
    const december = getScanQuotaPeriod(new Date("2026-12-31T23:59:59.000Z"));
    expect(december.periodStart).toBe("2026-12-01");
    expect(december.resetsAt).toBe("2027-01-01T00:00:00.000Z");

    const january = getScanQuotaPeriod(new Date("2027-01-01T00:00:00.000Z"));
    expect(january.periodStart).toBe("2027-01-01");
    expect(january.resetsAt).toBe("2027-02-01T00:00:00.000Z");
  });

  it("previous-month scans do not count against the new month", async () => {
    const fake = createFakeSupabase({
      tables: {
        business_entitlements: [planEntitlementRow("starter")],
        scan_usage_events: Array.from({ length: 3000 }, (_, index) => ({
          id: `old-${index}`,
          business_id: "biz-1",
          idempotency_key: `old:${index}`,
          quota_period_start: "2026-11-01",
        })),
        scan_credit_grants: [],
      },
    });
    const { summary } = await getScanUsageSummary(fake.client, {
      businessId: "biz-1",
      now: new Date("2026-12-02T10:00:00.000Z"),
    });
    expect(summary.periodStart).toBe("2026-12-01");
    expect(summary.used).toBe(0);
    expect(summary.remaining).toBe(3000);
    expect(summary.quotaExceeded).toBe(false);
  });
});

describe("Marketplace connection limits per tier", () => {
  async function allowanceFor(
    planKey: PlanKey | "trial",
    existingConnections: number,
    overrides: Record<string, unknown> = {}
  ) {
    const fake = createFakeSupabase({
      tables: {
        business_entitlements: [planEntitlementRow(planKey, overrides)],
        marketplace_connections: Array.from({ length: existingConnections }, (_, i) => ({
          id: `conn-${i + 1}`,
          business_id: "biz-1",
        })),
      },
    });
    return checkMarketplaceConnectionAllowance(fake.client, {
      businessId: "biz-1",
    });
  }

  it("Starter allows 1 marketplace and blocks connecting a 2nd", async () => {
    expect((await allowanceFor("starter", 0)).allowed).toBe(true);
    const blocked = await allowanceFor("starter", 1);
    expect(blocked.allowed).toBe(false);
    expect(blocked.limit).toBe(1);
    expect(blocked.error).toContain("1 marketplace connection");
  });

  it("Pro Seller allows 3 marketplaces and blocks connecting a 4th", async () => {
    expect((await allowanceFor("pro_seller", 0)).allowed).toBe(true);
    expect((await allowanceFor("pro_seller", 2)).allowed).toBe(true);
    const blocked = await allowanceFor("pro_seller", 3);
    expect(blocked.allowed).toBe(false);
    expect(blocked.limit).toBe(3);
    expect(blocked.error).toContain("3 marketplace connections");
  });

  it("Shop / Studio allows unlimited marketplace connections", async () => {
    expect((await allowanceFor("shop_studio", 0)).limit).toBeNull();
    expect((await allowanceFor("shop_studio", 25)).allowed).toBe(true);
  });

  it("counts a connected Cardmarket CSV channel toward Starter and Pro Seller limits", async () => {
    async function allowanceWithCardmarket(planKey: PlanKey) {
      const fake = createFakeSupabase({
        tables: {
          business_entitlements: [planEntitlementRow(planKey)],
          marketplace_connections: [
            {
              id: "conn-1",
              business_id: "biz-1",
              provider: "cardmarket",
              status: "csv_only",
            },
            { id: "conn-2", business_id: "biz-1", provider: "ebay" },
            { id: "conn-3", business_id: "biz-1", provider: "tcgplayer" },
          ],
        },
      });
      return checkMarketplaceConnectionAllowance(fake.client, {
        businessId: "biz-1",
      });
    }
    const starter = await allowanceWithCardmarket("starter");
    expect(starter.allowed).toBe(false);
    expect(starter.current).toBe(3);
    expect(starter.limit).toBe(1);
    const pro = await allowanceWithCardmarket("pro_seller");
    expect(pro.allowed).toBe(false);
    expect(pro.limit).toBe(3);
  });

  it("suspended and canceled plans allow 0 marketplace connections", async () => {
    expect(
      (await allowanceFor("pro_seller", 0, { status: "suspended" })).allowed
    ).toBe(false);
    expect(
      (await allowanceFor("pro_seller", 0, { status: "canceled" })).allowed
    ).toBe(false);
  });
});

describe("Downgrade handling keeps existing data and blocks new additions", () => {
  it("Pro Seller with 3 connections downgraded to Starter cannot add a 4th or extra sync, and existing connections stay", async () => {
    const fake = createFakeSupabase({
      tables: {
        business_entitlements: [
          planEntitlementRow("starter", { plan_key: "starter" }),
        ],
        marketplace_connections: [
          { id: "conn-1", business_id: "biz-1" },
          { id: "conn-2", business_id: "biz-1" },
          { id: "conn-3", business_id: "biz-1" },
        ],
      },
    });
    const result = await checkMarketplaceConnectionAllowance(fake.client, {
      businessId: "biz-1",
    });
    expect(result.allowed).toBe(false);
    expect(result.current).toBe(3);
    expect(result.limit).toBe(1);
    expect(result.error).toContain("1 marketplace connection");
    expect(result.error).toContain("3 already configured");
    // Existing rows are not deleted by the allowance check.
    expect(fake.tables.marketplace_connections).toHaveLength(3);
  });

  it("inventory limit trigger only blocks new inserts and never deletes existing cards", () => {
    expect(migration0035).toMatch(
      /create trigger enforce_inventory_item_limit\s+before insert on public\.inventory_items/i
    );
    expect(migration0035).not.toMatch(
      /create trigger enforce_inventory_item_limit[\s\S]{0,120}(delete|truncate)/i
    );
    expect(migration0035).toMatch(/when 'starter' then 25000/i);
    expect(migration0035).toMatch(/when 'trial' then 25000/i);
    expect(migration0035).toMatch(/else null\s+end;/i);
    expect(migration0035).toMatch(/Inventory limit reached\. This plan allows up to % inventory items\./i);
  });
});

describe("Database limit rules in migration 0035", () => {
  it("trial trigger gives new businesses 7 days, 50 scans, 1 marketplace, and 1 seat", () => {
    expect(migration0035).toMatch(/after insert on public\.businesses/i);
    expect(migration0035).toMatch(/now\(\) \+ interval '7 days'/i);
    expect(migration0035).toMatch(/values \([\s\S]*?'trial',[\s\S]*?'7-Day Trial',[\s\S]*?'trialing',[\s\S]*?50,[\s\S]*?false,[\s\S]*?1,[\s\S]*?1,/i);
  });

  it("seat trigger allows 5 seats on Shop / Studio and 1 on lower tiers", () => {
    expect(migration0035).toMatch(
      /when 'starter' then 1\s+when 'trial' then 1\s+when 'pro_seller' then 1\s+when 'shop_studio' then 5/i
    );
    expect(migration0035).toMatch(/create trigger enforce_business_member_limit\s+before insert on public\.business_members/i);
    expect(migration0035).toMatch(/Team seat limit reached\. This plan allows up to % workspace seat%/i);
  });

  it("scan RPC uses the monthly quota first, then credits for paid plans only", () => {
    expect(migration0035).toMatch(
      /if v_unlimited or \(v_quota is not null and v_used < v_quota\) then/i
    );
    expect(migration0035).toMatch(/if v_status in \('active', 'past_due'\) then/i);
    expect(migration0035).toMatch(
      /update public\.scan_credit_grants\s+set scans_remaining = scans_remaining - 1/i
    );
    expect(migration0035).toMatch(/where cg\.business_id = p_business_id\s+and cg\.scans_remaining > 0\s+and \(cg\.expires_at is null or cg\.expires_at > now\(\)\)/i);
    expect(migration0035).toMatch(/v_status = 'trialing'[\s\S]*?v_trial_ends_at <= now\(\)/i);
  });

  it("credit grants are service-role only and tenant readable", () => {
    expect(migration0035).toMatch(
      /revoke all on function public\.grant_scan_credits\([^)]*\)\s+from public, anon, authenticated;/i
    );
    expect(migration0035).toMatch(
      /grant execute on function public\.grant_scan_credits\([^)]*\)\s+to service_role;/i
    );
    expect(migration0035).toMatch(/create policy "scan_credit_grants_tenant_select" on public\.scan_credit_grants\s+for select using \(public\.is_business_member\(business_id\)\);/i);
  });
});
