import type { SupabaseClient } from "@supabase/supabase-js";

export interface BusinessEntitlement {
  businessId: string;
  planKey: string;
  planName: string;
  status: "active" | "trialing" | "past_due" | "suspended" | "canceled";
  monthlyScanQuota: number | null;
  unlimitedScans: boolean;
  maxConnectedMarketplaces: number | null;
  maxUsers: number | null;
  billingProvider: string | null;
  billingSubscriptionId: string | null;
  currentPeriodEnd: string | null;
  billingInterval: string | null;
  trialEndsAt: string | null;
  trialExpired: boolean;
  source: "database" | "default";
  migrationPending?: boolean;
}

export interface ScanUsageSummary {
  businessId: string;
  userId?: string | null;
  periodStart: string;
  resetsAt: string;
  used: number;
  userUsed?: number | null;
  quota: number | null;
  remaining: number | null;
  bonusCredits: number;
  quotaExceeded: boolean;
  plan: BusinessEntitlement;
}

const DEFAULT_PLAN_KEY = "unconfigured";
const DEFAULT_PLAN_NAME = "No billing plan connected";

function getDefaultQuotaPolicy(): { quota: number | null; unlimited: boolean } {
  const raw = process.env.DEFAULT_MONTHLY_SCAN_QUOTA?.trim();
  if (raw === "0" || raw?.toLowerCase() === "unlimited") {
    return { quota: null, unlimited: true };
  }
  if (!raw) return { quota: 500, unlimited: false };
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) return { quota: 500, unlimited: false };
  return { quota: Math.floor(parsed), unlimited: false };
}

export function getDefaultMonthlyScanQuota(): number {
  const policy = getDefaultQuotaPolicy();
  return policy.unlimited || policy.quota === null
    ? Number.MAX_SAFE_INTEGER
    : policy.quota;
}

export function isDefaultMonthlyScanQuotaUnlimited(): boolean {
  return getDefaultQuotaPolicy().unlimited;
}

export function getScanQuotaPeriod(now: Date = new Date()): {
  periodStart: string;
  resetsAt: string;
  resetsAtIso: string;
} {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const periodStart = new Date(Date.UTC(year, month, 1));
  const nextMonth = new Date(Date.UTC(year, month + 1, 1));
  return {
    periodStart: periodStart.toISOString().slice(0, 10),
    resetsAt: nextMonth.toISOString(),
    resetsAtIso: nextMonth.toISOString(),
  };
}

function isMissingEntitlementsTable(error: unknown): boolean {
  const err = error as { code?: string; message?: string } | null;
  const msg = (err?.message || "").toLowerCase();
  return (
    err?.code === "42P01" ||
    err?.code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table")
  );
}

export function defaultEntitlement(
  businessId: string,
  migrationPending = false
): BusinessEntitlement {
  const defaultQuota = getDefaultQuotaPolicy();
  return {
    businessId,
    planKey: DEFAULT_PLAN_KEY,
    planName: DEFAULT_PLAN_NAME,
    status: "active",
    monthlyScanQuota: defaultQuota.quota,
    unlimitedScans: defaultQuota.unlimited,
    maxConnectedMarketplaces: null,
    maxUsers: null,
    billingProvider: null,
    billingSubscriptionId: null,
    currentPeriodEnd: null,
    billingInterval: null,
    trialEndsAt: null,
    trialExpired: false,
    source: "default",
    migrationPending,
  };
}

function normalizeQuota(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.floor(num);
}

export async function getBusinessEntitlement(
  supabase: SupabaseClient,
  businessId: string
): Promise<{ entitlement: BusinessEntitlement; error?: string }> {
  const { data, error } = await supabase
    .from("business_entitlements")
    .select("*")
    .eq("business_id", businessId)
    .maybeSingle();

  if (error) {
    if (isMissingEntitlementsTable(error)) {
      return {
        entitlement: defaultEntitlement(businessId, true),
        error: "Entitlement table is not available until migration 0015 is applied.",
      };
    }
    return {
      entitlement: defaultEntitlement(businessId),
      error: error.message,
    };
  }

  if (!data) {
    return { entitlement: defaultEntitlement(businessId) };
  }

  const status = String(data.status || "active");
  const trialEndsAt = data.trial_ends_at ? String(data.trial_ends_at) : null;
  const trialEndsMs = trialEndsAt ? new Date(trialEndsAt).getTime() : NaN;
  const trialExpired =
    status === "trialing" &&
    Number.isFinite(trialEndsMs) &&
    trialEndsMs <= Date.now();
  return {
    entitlement: {
      businessId: String(data.business_id),
      planKey: String(data.plan_key || DEFAULT_PLAN_KEY),
      planName: String(data.plan_name || DEFAULT_PLAN_NAME),
      status:
        status === "trialing" ||
        status === "past_due" ||
        status === "suspended" ||
        status === "canceled"
          ? status
          : "active",
      monthlyScanQuota: normalizeQuota(data.monthly_scan_quota),
      unlimitedScans: data.unlimited_scans === true,
      maxConnectedMarketplaces: normalizeQuota(data.max_connected_marketplaces),
      maxUsers: normalizeQuota(data.max_users),
      billingProvider: data.billing_provider ? String(data.billing_provider) : null,
      billingSubscriptionId: data.billing_subscription_id
        ? String(data.billing_subscription_id)
        : null,
      currentPeriodEnd: data.current_period_end ? String(data.current_period_end) : null,
      billingInterval: data.billing_interval ? String(data.billing_interval) : null,
      trialEndsAt,
      trialExpired,
      source: "database",
    },
  };
}

export function effectiveMonthlyScanQuota(entitlement: BusinessEntitlement): number | null {
  if (
    entitlement.status === "suspended" ||
    entitlement.status === "canceled" ||
    entitlement.trialExpired
  ) {
    return 0;
  }
  // Only the explicit unlimited flag means unlimited. Missing quota data falls
  // back to the configured default quota so it can never unlock scans.
  if (entitlement.unlimitedScans) return null;
  if (entitlement.monthlyScanQuota !== null) return entitlement.monthlyScanQuota;
  return getDefaultMonthlyScanQuota();
}

export async function getScanUsageSummary(
  supabase: SupabaseClient,
  params: { businessId: string; userId?: string | null; now?: Date }
): Promise<{ summary: ScanUsageSummary; error?: string }> {
  const period = getScanQuotaPeriod(params.now);
  const { entitlement, error: entitlementError } =
    await getBusinessEntitlement(supabase, params.businessId);
  const quota = effectiveMonthlyScanQuota(entitlement);

  const usageQuery = supabase
    .from("scan_usage_events")
    .select("id", { count: "exact", head: true })
    .eq("business_id", params.businessId)
    .eq("quota_period_start", period.periodStart);
  const [{ count: usedCount, error: usedError }, userResult] = await Promise.all([
    usageQuery,
    params.userId
      ? supabase
          .from("scan_usage_events")
          .select("id", { count: "exact", head: true })
          .eq("business_id", params.businessId)
          .eq("user_id", params.userId)
          .eq("quota_period_start", period.periodStart)
      : Promise.resolve({ count: null, error: null }),
  ]);

  let used = usedCount ?? 0;
  let migrationPending = entitlement.migrationPending === true;
  let warning = entitlementError;

  if (usedError) {
    const err = usedError as { code?: string; message?: string };
    const missing =
      err.code === "42P01" ||
      err.code === "PGRST205" ||
      (err.message || "").toLowerCase().includes("does not exist");
    if (missing) {
      migrationPending = true;
      warning =
        "Scan usage tracking table is not available until migration 0015 is applied.";
      // Fallback count for pre-migration environments.
      const { count: fallbackCount } = await supabase
        .from("scan_items")
        .select("id", { count: "exact", head: true })
        .eq("business_id", params.businessId)
        .gte("created_at", `${period.periodStart}T00:00:00.000Z`);
      used = fallbackCount ?? 0;
    } else {
      warning = usedError.message || "Could not load scan usage.";
    }
  }

  const userUsed =
    userResult && "count" in userResult && typeof userResult.count === "number"
      ? userResult.count
      : null;

  // Bonus scan credits: rollover top-up packs and Test Drive packs.
  // Missing table (migration 0035 not applied yet) is treated as zero credits.
  let bonusCredits = 0;
  try {
    const { data: creditRows, error: creditError } = await supabase
      .from("scan_credit_grants")
      .select("scans_remaining, expires_at")
      .eq("business_id", params.businessId)
      .gt("scans_remaining", 0);
    if (!creditError && Array.isArray(creditRows)) {
      const nowMs = (params.now ?? new Date()).getTime();
      bonusCredits = creditRows.reduce((sum, row) => {
        const expires = (row as { expires_at?: string | null }).expires_at;
        if (expires && new Date(String(expires)).getTime() <= nowMs) return sum;
        const remaining = Number((row as { scans_remaining?: number }).scans_remaining ?? 0);
        return sum + (Number.isFinite(remaining) && remaining > 0 ? remaining : 0);
      }, 0);
    }
  } catch {
    bonusCredits = 0;
  }

  return {
    summary: {
      businessId: params.businessId,
      userId: params.userId ?? null,
      periodStart: period.periodStart,
      resetsAt: period.resetsAt,
      used,
      userUsed,
      quota,
      remaining:
        quota === null ? null : Math.max(0, quota - used) + bonusCredits,
      bonusCredits,
      quotaExceeded: quota !== null && used >= quota && bonusCredits === 0,
      plan: { ...entitlement, migrationPending },
    },
    ...(warning ? { error: warning } : {}),
  };
}

export async function checkMarketplaceConnectionAllowance(
  supabase: SupabaseClient,
  params: { businessId: string; addingCount?: number }
): Promise<{
  allowed: boolean;
  current: number;
  limit: number | null;
  entitlement: BusinessEntitlement;
  error?: string;
}> {
  const addingCount = Math.max(1, Math.floor(params.addingCount ?? 1));
  const { entitlement, error: entitlementError } = await getBusinessEntitlement(
    supabase,
    params.businessId
  );
  const statusLimit =
    entitlement.status === "suspended" ||
    entitlement.status === "canceled" ||
    entitlement.trialExpired
      ? 0
      : entitlement.maxConnectedMarketplaces;

  const { count, error } = await supabase
    .from("marketplace_connections")
    .select("id", { count: "exact", head: true })
    .eq("business_id", params.businessId);

  const current = count ?? 0;
  if (error) {
    return {
      allowed: false,
      current,
      limit: statusLimit,
      entitlement,
      error:
        entitlementError ||
        error.message ||
        "Could not verify the marketplace connection allowance.",
    };
  }
  if (statusLimit !== null && current + addingCount > statusLimit) {
    return {
      allowed: false,
      current,
      limit: statusLimit,
      entitlement,
      error: `This workspace plan allows ${statusLimit} marketplace connection${statusLimit === 1 ? "" : "s"} (${current} already configured).`,
    };
  }
  return { allowed: true, current, limit: statusLimit, entitlement };
}

export interface ConsumeScanUsageResult {
  allowed: boolean;
  alreadyRecorded: boolean;
  used: number;
  quota: number | null;
  remaining: number | null;
  periodStart: string;
  resetsAt: string;
  quotaExceeded: boolean;
  plan?: BusinessEntitlement;
  error?: string;
}

/**
 * Atomically records one scan against the business monthly quota. Retries with
 * the same idempotency key never consume a second scan.
 */
export async function consumeScanUsage(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    userId?: string | null;
    sessionId?: string | null;
    scanItemId?: string | null;
    sourceType: string;
    idempotencyKey: string;
    now?: Date;
  }
): Promise<ConsumeScanUsageResult> {
  const period = getScanQuotaPeriod(params.now);
  const defaultQuota = getDefaultQuotaPolicy();

  // Prefer the atomic database function for concurrent safety.
  try {
    const { data, error } = await supabase.rpc("consume_scan_usage", {
      p_business_id: params.businessId,
      p_user_id: params.userId ?? null,
      p_session_id: params.sessionId ?? null,
      p_scan_item_id: params.scanItemId ?? null,
      p_source_type: params.sourceType,
      p_idempotency_key: params.idempotencyKey,
      p_default_quota: defaultQuota.quota,
      p_default_unlimited: defaultQuota.unlimited,
    });
    if (!error) {
      const row = Array.isArray(data) ? data[0] : data;
      if (row && typeof row.allowed === "boolean") {
        const used = Math.max(0, Number(row.used ?? 0));
        const quota =
          row.quota === null || row.quota === undefined
            ? null
            : Math.max(0, Number(row.quota));
        return {
          allowed: row.allowed,
          alreadyRecorded: Boolean(row.already_recorded),
          used,
          quota,
          remaining: quota === null ? null : Math.max(0, quota - used),
          periodStart: row.period_start ? String(row.period_start) : period.periodStart,
          resetsAt: row.resets_at ? String(row.resets_at) : period.resetsAt,
          quotaExceeded: !row.allowed,
        };
      }
    }
  } catch {
    // Fall through to table fallback.
  }

  const { entitlement, error: entitlementError } =
    await getBusinessEntitlement(supabase, params.businessId);
  const quota = effectiveMonthlyScanQuota(entitlement);

  const { data: existing, error: existingError } = await supabase
    .from("scan_usage_events")
    .select("id")
    .eq("business_id", params.businessId)
    .eq("idempotency_key", params.idempotencyKey)
    .maybeSingle();

  if (existingError) {
    const err = existingError as { code?: string; message?: string };
    const msg = (err.message || "").toLowerCase();
    const missing =
      err.code === "42P01" ||
      err.code === "PGRST205" ||
      msg.includes("does not exist") ||
      msg.includes("could not find the table");
    if (missing) {
      return {
        allowed: false,
        alreadyRecorded: false,
        used: 0,
        quota,
        remaining: 0,
        periodStart: period.periodStart,
        resetsAt: period.resetsAt,
        quotaExceeded: false,
        plan: entitlement,
        error:
          "Scan usage tracking is not available until migration 0015 is applied.",
      };
    }
    return {
      allowed: false,
      alreadyRecorded: false,
      used: 0,
      quota,
      remaining: 0,
      periodStart: period.periodStart,
      resetsAt: period.resetsAt,
      quotaExceeded: false,
      plan: entitlement,
      error: entitlementError || existingError.message || "Could not check scan usage.",
    };
  }

  if (existing) {
    const { count } = await supabase
      .from("scan_usage_events")
      .select("id", { count: "exact", head: true })
      .eq("business_id", params.businessId)
      .eq("quota_period_start", period.periodStart);
    const used = count ?? 0;
    return {
      allowed: true,
      alreadyRecorded: true,
      used,
      quota,
      remaining: quota === null ? null : Math.max(0, quota - used),
      periodStart: period.periodStart,
      resetsAt: period.resetsAt,
      quotaExceeded: false,
      plan: entitlement,
    };
  }

  const { count: usedBefore } = await supabase
    .from("scan_usage_events")
    .select("id", { count: "exact", head: true })
    .eq("business_id", params.businessId)
    .eq("quota_period_start", period.periodStart);

  const used = usedBefore ?? 0;
  if (quota !== null && used >= quota) {
    return {
      allowed: false,
      alreadyRecorded: false,
      used,
      quota,
      remaining: 0,
      periodStart: period.periodStart,
      resetsAt: period.resetsAt,
      quotaExceeded: true,
      plan: entitlement,
    };
  }

  const { data: inserted, error: insertError } = await supabase
    .from("scan_usage_events")
    .insert({
      business_id: params.businessId,
      user_id: params.userId ?? null,
      session_id: params.sessionId ?? null,
      scan_item_id: params.scanItemId ?? null,
      source_type: params.sourceType,
      idempotency_key: params.idempotencyKey,
      quota_period_start: period.periodStart,
    })
    .select("id")
    .single();

  if (insertError) {
    const err = insertError as { code?: string; message?: string };
    const msg = (err.message || "").toLowerCase();
    if (err.code === "23505" || msg.includes("duplicate key") || msg.includes("unique")) {
      // Concurrent retry inserted the same event first. Re-read and allow.
      const { data: raced } = await supabase
        .from("scan_usage_events")
        .select("id")
        .eq("business_id", params.businessId)
        .eq("idempotency_key", params.idempotencyKey)
        .maybeSingle();
      if (raced) {
        return {
          allowed: true,
          alreadyRecorded: true,
          used: Math.max(used, 1),
          quota,
          remaining: quota === null ? null : Math.max(0, quota - Math.max(used, 1)),
          periodStart: period.periodStart,
          resetsAt: period.resetsAt,
          quotaExceeded: false,
          plan: entitlement,
        };
      }
    }
    return {
      allowed: false,
      alreadyRecorded: false,
      used,
      quota,
      remaining: quota === null ? null : Math.max(0, quota - used),
      periodStart: period.periodStart,
      resetsAt: period.resetsAt,
      quotaExceeded: false,
      plan: entitlement,
      error: insertError.message || "Could not record scan usage.",
    };
  }

  if (!inserted) {
    return {
      allowed: false,
      alreadyRecorded: false,
      used,
      quota,
      remaining: quota === null ? null : Math.max(0, quota - used),
      periodStart: period.periodStart,
      resetsAt: period.resetsAt,
      quotaExceeded: false,
      plan: entitlement,
      error: "Scan usage insert did not return a row.",
    };
  }

  const newUsed = used + 1;
  return {
    allowed: true,
    alreadyRecorded: false,
    used: newUsed,
    quota,
    remaining: quota === null ? null : Math.max(0, quota - newUsed),
    periodStart: period.periodStart,
    resetsAt: period.resetsAt,
    quotaExceeded: false,
    plan: entitlement,
  };
}

export function scanQuotaExceededMessage(result: {
  quota: number | null;
  resetsAt: string;
}): string {
  const resets = new Date(result.resetsAt);
  const label = Number.isNaN(resets.getTime())
    ? "next month"
    : resets.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      });
  const quotaLabel =
    result.quota === null ? "the plan limit" : result.quota.toLocaleString();
  return `Monthly scan quota reached (${quotaLabel} scans). The quota resets on ${label} UTC. Upgrade your plan or add a top-up scan pack to keep scanning.`;
}
