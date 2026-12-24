import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";
import {
  buildCheckoutForm,
  type CheckoutInput,
} from "@/lib/billing/checkout-form";
import {
  isStripeCheckoutConfigured,
  isStripeWebhookConfigured,
  verifyStripeSignature,
} from "@/lib/billing/stripe";
import {
  mapStripeSubscriptionStatus,
  processStripeEvent,
  type StripeEventLike,
} from "@/lib/billing/stripe-webhook";
import { TEST_DRIVE_PACK, getPlanDefinition } from "@/lib/billing/plans";

const originalSecret = process.env.STRIPE_SECRET_KEY;
const originalWebhook = process.env.STRIPE_WEBHOOK_SECRET;

afterEach(() => {
  if (originalSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
  else process.env.STRIPE_SECRET_KEY = originalSecret;
  if (originalWebhook === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
  else process.env.STRIPE_WEBHOOK_SECRET = originalWebhook;
  vi.restoreAllMocks();
});

function signHeader(payload: string, secret: string, timestamp: number): string {
  const signature = createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`)
    .digest("hex");
  return `t=${timestamp},v1=${signature}`;
}

describe("Stripe configuration stays inactive without keys", () => {
  it("reports checkout and webhook as disabled when keys are missing", () => {
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    expect(isStripeCheckoutConfigured()).toBe(false);
    expect(isStripeWebhookConfigured()).toBe(false);

    process.env.STRIPE_SECRET_KEY = "sk_test_123";
    expect(isStripeCheckoutConfigured()).toBe(true);
    expect(isStripeWebhookConfigured()).toBe(false);

    process.env.STRIPE_WEBHOOK_SECRET = "whsec_123";
    expect(isStripeWebhookConfigured()).toBe(true);
  });

  it("checkout, portal, and webhook routes return 503 when Stripe keys are missing", async () => {
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;

    const { POST: checkoutPost } = await import(
      "@/app/api/billing/checkout/route"
    );
    const { POST: portalPost } = await import("@/app/api/billing/portal/route");
    const { POST: webhookPost } = await import("@/app/api/billing/webhook/route");

    const checkoutResponse = await checkoutPost(
      new Request("http://localhost:3000/api/billing/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "subscription", planKey: "starter" }),
      })
    );
    expect(checkoutResponse.status).toBe(503);

    const portalResponse = await portalPost();
    expect(portalResponse.status).toBe(503);

    const webhookResponse = await webhookPost(
      new Request("http://localhost:3000/api/billing/webhook", {
        method: "POST",
        body: "{}",
      })
    );
    expect(webhookResponse.status).toBe(503);
  });
});

describe("Stripe webhook signature verification", () => {
  const secret = "whsec_test_secret";
  const payload = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
  const now = 1_800_000_000;

  it("accepts a valid v1 signature within the tolerance window", () => {
    expect(
      verifyStripeSignature({
        payload,
        header: signHeader(payload, secret, now),
        secret,
        nowSeconds: now,
      })
    ).toBe(true);
  });

  it("rejects a wrong secret, tampered payload, old timestamp, and missing header", () => {
    expect(
      verifyStripeSignature({
        payload,
        header: signHeader(payload, "whsec_wrong", now),
        secret,
        nowSeconds: now,
      })
    ).toBe(false);
    expect(
      verifyStripeSignature({
        payload: `${payload} `,
        header: signHeader(payload, secret, now),
        secret,
        nowSeconds: now,
      })
    ).toBe(false);
    expect(
      verifyStripeSignature({
        payload,
        header: signHeader(payload, secret, now - 301),
        secret,
        nowSeconds: now,
      })
    ).toBe(false);
    expect(
      verifyStripeSignature({ payload, header: null, secret, nowSeconds: now })
    ).toBe(false);
  });
});

describe("Checkout session form: prices and metadata", () => {
  const base = {
    businessId: "biz-1",
    customerId: "cus_1",
    appUrl: "https://deckvault.example",
  };

  const expectedPlans = [
    { planKey: "starter", monthly: 1900, annual: 18240 },
    { planKey: "pro_seller", monthly: 4900, annual: 47040 },
    { planKey: "shop_studio", monthly: 9900, annual: 95040 },
  ] as const;

  it.each(expectedPlans)(
    "$planKey creates correct monthly and annual amounts, recurring interval, and metadata",
    ({ planKey, monthly, annual }) => {
      const plan = getPlanDefinition(planKey)!;
      const monthlyForm = buildCheckoutForm({
        ...base,
        input: { kind: "subscription", planKey, interval: "monthly" },
      }).form!;
      expect(monthlyForm).toMatchObject({
        mode: "subscription",
        customer: "cus_1",
        client_reference_id: "biz-1",
        "line_items[0][price_data][currency]": "usd",
        "line_items[0][price_data][unit_amount]": String(monthly),
        "line_items[0][price_data][recurring][interval]": "month",
        "metadata[business_id]": "biz-1",
        "metadata[kind]": "subscription",
        "metadata[plan_key]": planKey,
        "metadata[billing_interval]": "monthly",
        "subscription_data[metadata][business_id]": "biz-1",
        "subscription_data[metadata][plan_key]": planKey,
        "subscription_data[metadata][billing_interval]": "monthly",
      });
      expect(monthlyForm["line_items[0][price_data][product_data][name]"]).toBe(
        `DeckLedger ${plan.name} (Monthly)`
      );
      // Inline price_data is used, not a hardcoded Stripe Price ID.
      expect(monthlyForm["line_items[0][price]"]).toBeUndefined();

      const annualForm = buildCheckoutForm({
        ...base,
        input: { kind: "subscription", planKey, interval: "annual" },
      }).form!;
      expect(annualForm).toMatchObject({
        "line_items[0][price_data][unit_amount]": String(annual),
        "line_items[0][price_data][recurring][interval]": "year",
        "metadata[billing_interval]": "annual",
        "subscription_data[metadata][billing_interval]": "annual",
      });
      expect(annualForm["line_items[0][price_data][product_data][name]"]).toBe(
        `DeckLedger ${plan.name} (Annual)`
      );
    }
  );

  it("top-up packs charge the exact pack price and carry the pack key", () => {
    const expected = [
      { packKey: "topup_1000", cents: 500 },
      { packKey: "topup_5000", cents: 1900 },
      { packKey: "topup_15000", cents: 4500 },
    ] as const;
    for (const { packKey, cents } of expected) {
      const form = buildCheckoutForm({
        ...base,
        input: { kind: "topup", packKey },
      }).form!;
      expect(form).toMatchObject({
        mode: "payment",
        "line_items[0][price_data][unit_amount]": String(cents),
        "metadata[kind]": "topup",
        "metadata[pack_key]": packKey,
      });
    }
  });

  it("the Test Drive Pack charges $5 and marks the purchase kind", () => {
    const form = buildCheckoutForm({
      ...base,
      input: { kind: "test_drive" },
    }).form!;
    expect(form).toMatchObject({
      mode: "payment",
      "line_items[0][price_data][unit_amount]": "500",
      "metadata[kind]": "test_drive",
    });
    expect(form["line_items[0][price_data][product_data][name]"]).toContain(
      `${TEST_DRIVE_PACK.scans} scans`
    );
  });

  it("rejects unknown plans and packs", () => {
    const badPlan: CheckoutInput = {
      kind: "subscription",
      planKey: "not_a_plan",
      interval: "monthly",
    };
    expect(
      buildCheckoutForm({ ...base, input: badPlan })
    ).toMatchObject({ error: "Unknown plan.", status: 400 });
    expect(
      buildCheckoutForm({
        ...base,
        input: { kind: "topup", packKey: "topup_nope" },
      })
    ).toMatchObject({ error: "Unknown top-up pack.", status: 400 });
  });
});

describe("Stripe webhook processing", () => {
  function makeAdmin(tables: Record<string, Array<Record<string, unknown>>> = {}) {
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const fake = createFakeSupabase({
      tables,
      rpc: (fn, args) => {
        rpcCalls.push({ fn, args });
        return { data: `grant-${rpcCalls.length}`, error: null };
      },
    });
    return { fake, rpcCalls };
  }

  it("maps Stripe subscription statuses to entitlement statuses", () => {
    expect(mapStripeSubscriptionStatus("active")).toBe("active");
    expect(mapStripeSubscriptionStatus("trialing")).toBe("trialing");
    expect(mapStripeSubscriptionStatus("past_due")).toBe("past_due");
    expect(mapStripeSubscriptionStatus("unpaid")).toBe("past_due");
    expect(mapStripeSubscriptionStatus("paused")).toBe("suspended");
    expect(mapStripeSubscriptionStatus("canceled")).toBe("canceled");
  });

  it.each([
    ["starter", "monthly", 3000, 1, 1, 19],
    ["pro_seller", "annual", 8000, 3, 1, 49],
    ["shop_studio", "monthly", 20000, null, 5, 99],
  ] as const)(
    "checkout.session.completed sets %s/%s on business_entitlements",
    async (planKey, interval, quota, marketplaces, seats, price) => {
      const { fake } = makeAdmin({ business_entitlements: [] });
      const plan = getPlanDefinition(planKey)!;
      const event: StripeEventLike = {
        id: "evt_checkout",
        type: "checkout.session.completed",
        data: {
          object: {
            mode: "subscription",
            payment_status: "paid",
            customer: "cus_1",
            subscription: "sub_1",
            metadata: {
              business_id: "biz-1",
              kind: "subscription",
              plan_key: planKey,
              billing_interval: interval,
            },
          },
        },
      };
      const result = await processStripeEvent(fake.client, event, {
        retrieveSubscription: async () => ({
          id: "sub_1",
          status: "active",
          items: {
            data: [
              {
                current_period_start: 1_790_000_000,
                current_period_end: 1_821_536_000,
              },
            ],
          },
        }),
      });
      expect(result.handled).toBe(true);
      expect(fake.tables.business_entitlements[0]).toMatchObject({
        business_id: "biz-1",
        plan_key: planKey,
        plan_name: plan.name,
        status: "active",
        monthly_scan_quota: quota,
        unlimited_scans: false,
        max_connected_marketplaces: marketplaces,
        max_users: seats,
        billing_provider: "stripe",
        billing_customer_id: "cus_1",
        billing_subscription_id: "sub_1",
        billing_interval: interval,
        current_period_end: new Date(1_821_536_000 * 1000).toISOString(),
        trial_ends_at: null,
      });
      expect(plan.monthlyPrice).toBe(price);
    }
  );

  it("customer.subscription.updated syncs status and period end", async () => {
    const { fake } = makeAdmin({
      business_entitlements: [
        {
          business_id: "biz-1",
          plan_key: "starter",
          status: "active",
          billing_subscription_id: "sub_9",
        },
      ],
    });
    const event: StripeEventLike = {
      id: "evt_update",
      type: "customer.subscription.updated",
      data: {
        object: {
          id: "sub_9",
          customer: "cus_9",
          status: "past_due",
          metadata: {
            business_id: "biz-1",
            plan_key: "pro_seller",
            billing_interval: "annual",
          },
          items: {
            data: [
              {
                current_period_start: 1_790_000_000,
                current_period_end: 1_830_000_000,
              },
            ],
          },
        },
      },
    };
    await processStripeEvent(fake.client, event);
    expect(fake.tables.business_entitlements[0]).toMatchObject({
      plan_key: "pro_seller",
      status: "past_due",
      monthly_scan_quota: 8000,
      max_connected_marketplaces: 3,
      billing_interval: "annual",
      billing_subscription_id: "sub_9",
      current_period_end: new Date(1_830_000_000 * 1000).toISOString(),
    });
  });

  it("customer.subscription.updated falls back to the stored subscription ID when metadata is missing", async () => {
    const { fake } = makeAdmin({
      business_entitlements: [
        {
          business_id: "biz-1",
          plan_key: "starter",
          status: "active",
          billing_subscription_id: "sub_9",
          billing_interval: "monthly",
        },
      ],
    });
    await processStripeEvent(fake.client, {
      id: "evt_update_no_meta",
      type: "customer.subscription.updated",
      data: {
        object: {
          id: "sub_9",
          customer: "cus_9",
          status: "active",
          metadata: {},
          current_period_end: 1_830_000_000,
        },
      },
    });
    expect(fake.tables.business_entitlements[0]).toMatchObject({
      plan_key: "starter",
      status: "active",
      monthly_scan_quota: 3000,
      billing_subscription_id: "sub_9",
    });
  });

  it("customer.subscription.deleted marks the entitlement canceled and keeps plan limits", async () => {
    const { fake } = makeAdmin({ business_entitlements: [] });
    await processStripeEvent(fake.client, {
      id: "evt_deleted",
      type: "customer.subscription.deleted",
      data: {
        object: {
          id: "sub_5",
          customer: "cus_5",
          status: "canceled",
          metadata: {
            business_id: "biz-1",
            plan_key: "shop_studio",
            billing_interval: "monthly",
          },
        },
      },
    });
    expect(fake.tables.business_entitlements[0]).toMatchObject({
      plan_key: "shop_studio",
      plan_name: "Shop / Studio",
      status: "canceled",
      monthly_scan_quota: 20000,
      max_connected_marketplaces: null,
      max_users: 5,
      billing_subscription_id: "sub_5",
    });
  });

  it("invoice.payment_failed marks the matching subscription past_due", async () => {
    const { fake } = makeAdmin({
      business_entitlements: [
        {
          business_id: "biz-1",
          plan_key: "starter",
          status: "active",
          billing_subscription_id: "sub_2",
        },
      ],
    });
    const result = await processStripeEvent(fake.client, {
      id: "evt_invoice_failed",
      type: "invoice.payment_failed",
      data: { object: { subscription: "sub_2" } },
    });
    expect(result.handled).toBe(true);
    expect(fake.tables.business_entitlements[0].status).toBe("past_due");
  });

  it("paid top-up checkout calls grant_scan_credits with the pack scans and no expiry", async () => {
    const { fake, rpcCalls } = makeAdmin({ business_entitlements: [] });
    const result = await processStripeEvent(fake.client, {
      id: "evt_topup",
      type: "checkout.session.completed",
      data: {
        object: {
          mode: "payment",
          payment_status: "paid",
          customer: "cus_1",
          metadata: {
            business_id: "biz-1",
            kind: "topup",
            pack_key: "topup_5000",
          },
        },
      },
    });
    expect(result.handled).toBe(true);
    expect(rpcCalls).toEqual([
      {
        fn: "grant_scan_credits",
        args: {
          p_business_id: "biz-1",
          p_source: "topup",
          p_pack_key: "topup_5000",
          p_scans: 5000,
          p_rolls_over: true,
          p_expires_at: null,
        },
      },
    ]);
  });

  it("unpaid one-time checkouts do not grant credits", async () => {
    const { fake, rpcCalls } = makeAdmin({ business_entitlements: [] });
    const result = await processStripeEvent(fake.client, {
      id: "evt_topup_unpaid",
      type: "checkout.session.completed",
      data: {
        object: {
          mode: "payment",
          payment_status: "unpaid",
          metadata: {
            business_id: "biz-1",
            kind: "topup",
            pack_key: "topup_1000",
          },
        },
      },
    });
    expect(result.handled).toBe(false);
    expect(rpcCalls).toHaveLength(0);
  });

  it("Test Drive Pack grants 250 credits for 30 days and sets a 30-day plan when no paid plan exists", async () => {
    const before = Date.now();
    const { fake, rpcCalls } = makeAdmin({
      business_entitlements: [
        {
          business_id: "biz-1",
          plan_key: "trial",
          plan_name: "7-Day Trial",
          status: "trialing",
          monthly_scan_quota: 50,
          unlimited_scans: false,
        },
      ],
    });
    await processStripeEvent(fake.client, {
      id: "evt_test_drive",
      type: "checkout.session.completed",
      data: {
        object: {
          mode: "payment",
          payment_status: "paid",
          customer: "cus_1",
          metadata: { business_id: "biz-1", kind: "test_drive" },
        },
      },
    });
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].fn).toBe("grant_scan_credits");
    expect(rpcCalls[0].args).toMatchObject({
      p_business_id: "biz-1",
      p_source: "test_drive",
      p_pack_key: "test_drive",
      p_scans: TEST_DRIVE_PACK.scans,
      p_rolls_over: false,
    });
    const expiresAt = Date.parse(String(rpcCalls[0].args.p_expires_at));
    expect(expiresAt).toBeGreaterThanOrEqual(
      before + TEST_DRIVE_PACK.durationDays * 86400000 - 1000
    );
    expect(expiresAt).toBeLessThanOrEqual(
      Date.now() + TEST_DRIVE_PACK.durationDays * 86400000 + 1000
    );
    expect(fake.tables.business_entitlements[0]).toMatchObject({
      plan_key: "test_drive",
      plan_name: "Test Drive Pack",
      status: "active",
      monthly_scan_quota: 0,
      max_connected_marketplaces: 0,
      max_users: 1,
      billing_customer_id: "cus_1",
    });
  });

  it("Test Drive Pack does not replace an active paid subscription", async () => {
    const { fake, rpcCalls } = makeAdmin({
      business_entitlements: [
        {
          business_id: "biz-1",
          plan_key: "starter",
          plan_name: "Starter",
          status: "active",
          monthly_scan_quota: 3000,
          unlimited_scans: false,
          max_connected_marketplaces: 1,
          max_users: 1,
        },
      ],
    });
    await processStripeEvent(fake.client, {
      id: "evt_test_drive_starter",
      type: "checkout.session.completed",
      data: {
        object: {
          mode: "payment",
          payment_status: "paid",
          customer: "cus_1",
          metadata: { business_id: "biz-1", kind: "test_drive" },
        },
      },
    });
    expect(rpcCalls).toHaveLength(1);
    expect(fake.tables.business_entitlements[0]).toMatchObject({
      plan_key: "starter",
      status: "active",
      monthly_scan_quota: 3000,
    });
  });
});
