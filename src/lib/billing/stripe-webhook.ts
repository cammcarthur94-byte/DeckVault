import type { SupabaseClient } from "@supabase/supabase-js";
import {
  TEST_DRIVE_PACK,
  TEST_DRIVE_PLAN_KEY,
  getPlanDefinition,
  getTopUpPack,
  type BillingInterval,
  type PlanDefinition,
} from "@/lib/billing/plans";

type JsonRecord = Record<string, unknown>;

export interface StripeEventLike {
  id?: string;
  type?: string;
  data?: { object?: JsonRecord };
}

export type EntitlementStatus =
  | "active"
  | "trialing"
  | "past_due"
  | "suspended"
  | "canceled";

const PAID_PLAN_KEYS = new Set(["starter", "pro_seller", "shop_studio"]);

export function mapStripeSubscriptionStatus(status: unknown): EntitlementStatus {
  switch (String(status ?? "").toLowerCase()) {
    case "active":
      return "active";
    case "trialing":
      return "trialing";
    case "past_due":
    case "unpaid":
    case "incomplete":
      return "past_due";
    case "paused":
      return "suspended";
    case "canceled":
    case "incomplete_expired":
      return "canceled";
    default:
      return "active";
  }
}

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" ? (value as JsonRecord) : {};
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function unixToIso(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return new Date(value * 1000).toISOString();
}

function getSubscriptionPeriod(subscription: JsonRecord | null): {
  start: string | null;
  end: string | null;
} {
  if (!subscription) return { start: null, end: null };
  const items = asRecord(subscription.items);
  const first = Array.isArray(items.data) ? asRecord(items.data[0]) : {};
  return {
    start: unixToIso(first.current_period_start ?? subscription.current_period_start),
    end: unixToIso(first.current_period_end ?? subscription.current_period_end),
  };
}

async function upsertPlanEntitlement(
  admin: SupabaseClient,
  params: {
    businessId: string;
    plan: PlanDefinition;
    interval: BillingInterval;
    status: EntitlementStatus;
    customerId: string | null;
    subscriptionId: string | null;
    periodStart: string | null;
    periodEnd: string | null;
  }
): Promise<void> {
  const { businessId, plan, interval, status } = params;
  const row = {
    business_id: businessId,
    plan_key: plan.key,
    plan_name: plan.name,
    status,
    monthly_scan_quota: plan.monthlyScanQuota,
    unlimited_scans: false,
    max_connected_marketplaces: plan.marketplaceLimit,
    max_users: plan.seatLimit,
    billing_provider: "stripe",
    billing_customer_id: params.customerId,
    billing_subscription_id: params.subscriptionId,
    billing_interval: interval,
    current_period_start: params.periodStart,
    current_period_end: params.periodEnd,
    trial_ends_at: null,
    updated_at: new Date().toISOString(),
  };
  const { error } = await admin
    .from("business_entitlements")
    .upsert(row, { onConflict: "business_id" });
  if (error) throw new Error(error.message);
}

async function grantCredits(
  admin: SupabaseClient,
  params: {
    businessId: string;
    source: "topup" | "test_drive";
    packKey: string;
    scans: number;
    rollsOver: boolean;
    expiresAt: string | null;
  }
): Promise<void> {
  const { error } = await admin.rpc("grant_scan_credits", {
    p_business_id: params.businessId,
    p_source: params.source,
    p_pack_key: params.packKey,
    p_scans: params.scans,
    p_rolls_over: params.rollsOver,
    p_expires_at: params.expiresAt,
  });
  if (error) throw new Error(error.message);
}

async function resolvePlanAndInterval(
  admin: SupabaseClient,
  params: {
    metaPlanKey: string | null;
    metaInterval: string | null;
    subscriptionId: string | null;
    businessId: string | null;
  }
): Promise<{
  businessId: string | null;
  plan: PlanDefinition | null;
  interval: BillingInterval;
}> {
  const interval: BillingInterval =
    params.metaInterval === "annual" ? "annual" : "monthly";
  const metaPlan = params.metaPlanKey
    ? getPlanDefinition(params.metaPlanKey)
    : null;

  if (metaPlan && params.businessId) {
    return { businessId: params.businessId, plan: metaPlan, interval };
  }

  // Fallback: find the entitlement by Stripe subscription ID.
  if (params.subscriptionId) {
    const { data } = await admin
      .from("business_entitlements")
      .select("business_id, plan_key, billing_interval")
      .eq("billing_subscription_id", params.subscriptionId)
      .maybeSingle();
    if (data) {
      const row = asRecord(data);
      const plan = getPlanDefinition(String(row.plan_key ?? "")) ?? metaPlan;
      const rowInterval: BillingInterval =
        row.billing_interval === "annual" ? "annual" : interval;
      return {
        businessId: asString(row.business_id),
        plan,
        interval: plan ? rowInterval : interval,
      };
    }
  }

  return { businessId: params.businessId, plan: metaPlan, interval };
}

export interface StripeWebhookDeps {
  retrieveSubscription?: (subscriptionId: string) => Promise<JsonRecord | null>;
}

export async function processStripeEvent(
  admin: SupabaseClient,
  event: StripeEventLike,
  deps: StripeWebhookDeps = {}
): Promise<{ handled: boolean }> {
  const type = String(event.type ?? "");
  const object = asRecord(event.data?.object);
  if (!type || !object) return { handled: false };

  if (
    type === "checkout.session.completed" ||
    type === "checkout.session.async_payment_succeeded"
  ) {
    const meta = asRecord(object.metadata);
    const businessId = asString(meta.business_id);
    const kind =
      asString(meta.kind) ??
      (object.mode === "subscription" ? "subscription" : null);
    if (!businessId || !kind) return { handled: false };

    if (kind === "subscription") {
      const plan = getPlanDefinition(asString(meta.plan_key) ?? "");
      if (!plan) {
        // Subscription events carry the metadata and will set the plan.
        return { handled: false };
      }
      const interval: BillingInterval =
        meta.billing_interval === "annual" ? "annual" : "monthly";
      const subscriptionId = asString(object.subscription);
      const customerId = asString(object.customer);
      let subscription: JsonRecord | null = null;
      if (subscriptionId && deps.retrieveSubscription) {
        try {
          subscription = await deps.retrieveSubscription(subscriptionId);
        } catch {
          subscription = null;
        }
      }
      const period = getSubscriptionPeriod(subscription);
      const status = mapStripeSubscriptionStatus(
        subscription?.status ?? "active"
      );
      await upsertPlanEntitlement(admin, {
        businessId,
        plan,
        interval,
        status,
        customerId,
        subscriptionId,
        periodStart: period.start,
        periodEnd: period.end,
      });
      return { handled: true };
    }

    // One-time purchases must be paid before credits are granted.
    if (object.payment_status !== "paid") {
      return { handled: false };
    }

    if (kind === "topup") {
      const pack = getTopUpPack(asString(meta.pack_key) ?? "");
      if (!pack) return { handled: false };
      await grantCredits(admin, {
        businessId,
        source: "topup",
        packKey: pack.key,
        scans: pack.scans,
        rollsOver: pack.rollsOver,
        expiresAt: null,
      });
      return { handled: true };
    }

    if (kind === "test_drive") {
      const expiresAt = new Date(
        Date.now() + TEST_DRIVE_PACK.durationDays * 24 * 60 * 60 * 1000
      ).toISOString();
      await grantCredits(admin, {
        businessId,
        source: "test_drive",
        packKey: TEST_DRIVE_PLAN_KEY,
        scans: TEST_DRIVE_PACK.scans,
        rollsOver: false,
        expiresAt,
      });

      // Do not replace an active paid subscription. Otherwise give the
      // business a 30-day Test Drive entitlement with 0 monthly scans, so the
      // 250 pack credits are the only scan allowance.
      const { data: existing } = await admin
        .from("business_entitlements")
        .select("plan_key, status")
        .eq("business_id", businessId)
        .maybeSingle();
      const current = asRecord(existing);
      const onPaidPlan =
        PAID_PLAN_KEYS.has(String(current.plan_key ?? "")) &&
        (current.status === "active" || current.status === "past_due");
      if (!onPaidPlan) {
        const { error } = await admin
          .from("business_entitlements")
          .upsert(
            {
              business_id: businessId,
              plan_key: TEST_DRIVE_PLAN_KEY,
              plan_name: TEST_DRIVE_PACK.name,
              status: "active",
              monthly_scan_quota: 0,
              unlimited_scans: false,
              max_connected_marketplaces: 0,
              max_users: 1,
              billing_provider: "stripe",
              billing_customer_id: asString(object.customer),
              billing_subscription_id: null,
              billing_interval: null,
              current_period_start: new Date().toISOString(),
              current_period_end: expiresAt,
              trial_ends_at: null,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "business_id" }
          );
        if (error) throw new Error(error.message);
      }
      return { handled: true };
    }

    return { handled: false };
  }

  if (
    type === "customer.subscription.created" ||
    type === "customer.subscription.updated" ||
    type === "customer.subscription.deleted"
  ) {
    const meta = asRecord(object.metadata);
    const subscriptionId = asString(object.id);
    const resolved = await resolvePlanAndInterval(admin, {
      metaPlanKey: asString(meta.plan_key),
      metaInterval: asString(meta.billing_interval),
      subscriptionId,
      businessId: asString(meta.business_id),
    });
    if (!resolved.businessId || !resolved.plan) return { handled: false };

    const deleted = type === "customer.subscription.deleted";
    const status = deleted
      ? "canceled"
      : mapStripeSubscriptionStatus(object.status);
    const period = getSubscriptionPeriod(object);
    await upsertPlanEntitlement(admin, {
      businessId: resolved.businessId,
      plan: resolved.plan,
      interval: resolved.interval,
      status,
      customerId: asString(object.customer),
      subscriptionId,
      periodStart: period.start,
      periodEnd: period.end,
    });
    return { handled: true };
  }

  if (type === "invoice.payment_failed") {
    const subscriptionId = asString(object.subscription);
    if (!subscriptionId) return { handled: false };
    const { error } = await admin
      .from("business_entitlements")
      .update({ status: "past_due", updated_at: new Date().toISOString() })
      .eq("billing_subscription_id", subscriptionId);
    if (error) throw new Error(error.message);
    return { handled: true };
  }

  return { handled: false };
}
