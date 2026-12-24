import { NextResponse } from "next/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  isStripeCheckoutConfigured,
  stripeRequest,
} from "@/lib/billing/stripe";

export async function POST() {
  if (!isStripeCheckoutConfigured()) {
    return NextResponse.json(
      {
        error:
          "Billing is not configured. Add STRIPE_SECRET_KEY to enable the customer portal.",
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

  const { data: entitlementRow, error } = await admin
    .from("business_entitlements")
    .select("billing_customer_id, billing_provider")
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: "Could not load billing details." },
      { status: 500 }
    );
  }

  const customerId =
    entitlementRow?.billing_provider === "stripe" &&
    typeof entitlementRow.billing_customer_id === "string"
      ? entitlementRow.billing_customer_id
      : null;

  if (!customerId) {
    return NextResponse.json(
      { error: "No paid subscription is linked to this workspace yet." },
      { status: 400 }
    );
  }

  const appUrl = (
    process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000"
  ).replace(/\/+$/, "");

  const session = await stripeRequest<{ url?: string }>(
    "/billing_portal/sessions",
    {
      method: "POST",
      form: {
        customer: customerId,
        return_url: `${appUrl}/settings?section=billing`,
      },
    }
  );

  if (!session.data?.url) {
    return NextResponse.json(
      {
        error:
          session.error || "Could not open the Stripe customer portal.",
      },
      { status: 502 }
    );
  }

  return NextResponse.json({ url: session.data.url });
}
