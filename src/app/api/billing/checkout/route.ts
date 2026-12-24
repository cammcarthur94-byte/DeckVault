import { NextResponse } from "next/server";
import { z } from "zod";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { defaultEntitlement } from "@/lib/entitlements";
import { buildCheckoutForm } from "@/lib/billing/checkout-form";
import {
  isStripeCheckoutConfigured,
  stripeRequest,
} from "@/lib/billing/stripe";

const checkoutSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("subscription"),
    planKey: z.enum(["starter", "pro_seller", "shop_studio"]),
    interval: z.enum(["monthly", "annual"]).default("monthly"),
  }),
  z.object({
    kind: z.literal("topup"),
    packKey: z.string().trim().min(1),
  }),
  z.object({
    kind: z.literal("test_drive"),
  }),
]);

function getAppUrl(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000"
  ).replace(/\/+$/, "");
}

export async function POST(request: Request) {
  if (!isStripeCheckoutConfigured()) {
    return NextResponse.json(
      {
        error:
          "Billing is not configured. Add STRIPE_SECRET_KEY to enable checkout.",
      },
      { status: 503 }
    );
  }

  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Admin or Owner role required to manage billing." },
      { status: 403 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Server billing storage is not configured." },
      { status: 503 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = checkoutSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid checkout request." },
      { status: 400 }
    );
  }

  const businessId = tenant.activeBusiness.id;
  const appUrl = getAppUrl();

  // Load or create the Stripe customer for this business.
  const { data: entitlementRow, error: entitlementError } = await admin
    .from("business_entitlements")
    .select("billing_customer_id, billing_provider")
    .eq("business_id", businessId)
    .maybeSingle();

  if (entitlementError) {
    return NextResponse.json(
      {
        error:
          "Billing storage is not ready. Apply migration 0035 before checkout.",
      },
      { status: 503 }
    );
  }

  let customerId: string | null =
    entitlementRow?.billing_provider === "stripe" &&
    typeof entitlementRow.billing_customer_id === "string"
      ? entitlementRow.billing_customer_id
      : null;

  if (!customerId) {
    const customerForm: Record<string, string> = {
      "metadata[business_id]": businessId,
    };
    if (tenant.user.email) customerForm.email = tenant.user.email;
    if (tenant.activeBusiness.name) {
      customerForm.name = tenant.activeBusiness.name;
    }

    const customer = await stripeRequest<{ id?: string }>("/customers", {
      method: "POST",
      form: customerForm,
    });
    if (!customer.data?.id) {
      return NextResponse.json(
        { error: customer.error || "Could not create a Stripe customer." },
        { status: 502 }
      );
    }
    customerId = customer.data.id;

    if (entitlementRow) {
      const { error } = await admin
        .from("business_entitlements")
        .update({
          billing_provider: "stripe",
          billing_customer_id: customerId,
          updated_at: new Date().toISOString(),
        })
        .eq("business_id", businessId);
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
    } else {
      const defaults = defaultEntitlement(businessId);
      const { error } = await admin.from("business_entitlements").insert({
        business_id: businessId,
        plan_key: defaults.planKey,
        plan_name: defaults.planName,
        status: "active",
        monthly_scan_quota: defaults.unlimitedScans
          ? null
          : defaults.monthlyScanQuota,
        unlimited_scans: defaults.unlimitedScans,
        max_connected_marketplaces: defaults.maxConnectedMarketplaces,
        max_users: defaults.maxUsers,
        billing_provider: "stripe",
        billing_customer_id: customerId,
      });
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
    }
  }

  const built = buildCheckoutForm({
    input: parsed.data,
    businessId,
    customerId,
    appUrl,
  });
  if (!built.form) {
    return NextResponse.json(
      { error: built.error || "Invalid checkout request." },
      { status: built.status ?? 400 }
    );
  }

  const session = await stripeRequest<{ url?: string }>("/checkout/sessions", {
    method: "POST",
    form: built.form,
  });
  if (!session.data?.url) {
    return NextResponse.json(
      { error: session.error || "Could not create a Stripe checkout session." },
      { status: 502 }
    );
  }

  return NextResponse.json({ url: session.data.url });
}
