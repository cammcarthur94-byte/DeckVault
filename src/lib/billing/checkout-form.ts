import {
  TEST_DRIVE_PACK,
  getPlanDefinition,
  getTopUpPack,
} from "@/lib/billing/plans";

export type CheckoutInput =
  | { kind: "subscription"; planKey: string; interval: "monthly" | "annual" }
  | { kind: "topup"; packKey: string }
  | { kind: "test_drive" };

export interface CheckoutFormResult {
  form?: Record<string, string>;
  error?: string;
  status?: number;
}

/**
 * Builds the Stripe Checkout session form body. Amounts come from the plan
 * catalog and are sent as inline price_data in US cents, so no Stripe Price
 * IDs are required.
 */
export function buildCheckoutForm(params: {
  input: CheckoutInput;
  businessId: string;
  customerId: string;
  appUrl: string;
}): CheckoutFormResult {
  const { input, businessId, customerId, appUrl } = params;
  const form: Record<string, string> = {
    customer: customerId,
    client_reference_id: businessId,
    success_url: `${appUrl}/settings?section=billing&checkout=success`,
    cancel_url: `${appUrl}/settings?section=billing&checkout=canceled`,
    "metadata[business_id]": businessId,
  };

  if (input.kind === "subscription") {
    const plan = getPlanDefinition(input.planKey);
    if (!plan) {
      return { error: "Unknown plan.", status: 400 };
    }
    const annual = input.interval === "annual";
    const unitAmount = Math.round(
      (annual ? plan.annualPrice : plan.monthlyPrice) * 100
    );

    form.mode = "subscription";
    form["line_items[0][quantity]"] = "1";
    form["line_items[0][price_data][currency]"] = "usd";
    form["line_items[0][price_data][unit_amount]"] = String(unitAmount);
    form["line_items[0][price_data][recurring][interval]"] = annual
      ? "year"
      : "month";
    form["line_items[0][price_data][product_data][name]"] =
      `DeckLedger ${plan.name} (${annual ? "Annual" : "Monthly"})`;
    form["metadata[kind]"] = "subscription";
    form["metadata[plan_key]"] = plan.key;
    form["metadata[billing_interval]"] = input.interval;
    form["subscription_data[metadata][business_id]"] = businessId;
    form["subscription_data[metadata][kind]"] = "subscription";
    form["subscription_data[metadata][plan_key]"] = plan.key;
    form["subscription_data[metadata][billing_interval]"] = input.interval;
    return { form };
  }

  if (input.kind === "topup") {
    const pack = getTopUpPack(input.packKey);
    if (!pack) {
      return { error: "Unknown top-up pack.", status: 400 };
    }
    form.mode = "payment";
    form["line_items[0][quantity]"] = "1";
    form["line_items[0][price_data][currency]"] = "usd";
    form["line_items[0][price_data][unit_amount]"] = String(
      Math.round(pack.price * 100)
    );
    form["line_items[0][price_data][product_data][name]"] =
      `DeckLedger ${pack.name}`;
    form["metadata[kind]"] = "topup";
    form["metadata[pack_key]"] = pack.key;
    return { form };
  }

  form.mode = "payment";
  form["line_items[0][quantity]"] = "1";
  form["line_items[0][price_data][currency]"] = "usd";
  form["line_items[0][price_data][unit_amount]"] = String(
    Math.round(TEST_DRIVE_PACK.price * 100)
  );
  form["line_items[0][price_data][product_data][name]"] =
    `DeckLedger ${TEST_DRIVE_PACK.name} (${TEST_DRIVE_PACK.scans} scans, ${TEST_DRIVE_PACK.durationDays} days)`;
  form["metadata[kind]"] = "test_drive";
  return { form };
}
