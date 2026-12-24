import type { PlanDefinition } from "@/lib/billing/plans";

export const PAID_PLAN_ORDER = ["starter", "pro_seller", "shop_studio"] as const;
export type PaidPlanKey = (typeof PAID_PLAN_ORDER)[number];

export interface PricingViewer {
  isAuthenticated: boolean;
  currentPlanKey: string | null;
  planStatus: string | null;
}

export interface PricingCardAction {
  label: string;
  href: string;
  current: boolean;
  disabled: boolean;
}

const SETTINGS_BILLING_HREF = "/settings?section=billing";

export function isPaidSubscriber(viewer: PricingViewer): boolean {
  if (!viewer.isAuthenticated) return false;
  const key = (viewer.currentPlanKey ?? "").trim().toLowerCase();
  const status = (viewer.planStatus ?? "").trim().toLowerCase();
  return (
    (PAID_PLAN_ORDER as readonly string[]).includes(key) &&
    (status === "active" || status === "trialing" || status === "past_due")
  );
}

export function getPricingCardAction(
  plan: PlanDefinition,
  viewer: PricingViewer
): PricingCardAction {
  if (!viewer.isAuthenticated) {
    return {
      label: plan.ctaLabel,
      href: "/signup",
      current: false,
      disabled: false,
    };
  }

  // Logged in, but not on a paid plan (no row, trial, test drive, canceled,
  // suspended, past trial). Send them to billing, never straight to the app.
  if (!isPaidSubscriber(viewer)) {
    return {
      label: "Choose Plan",
      href: SETTINGS_BILLING_HREF,
      current: false,
      disabled: false,
    };
  }

  const currentKey = (viewer.currentPlanKey ?? "").trim().toLowerCase();
  if (plan.key === currentKey) {
    return {
      label: "Current Plan",
      href: SETTINGS_BILLING_HREF,
      current: true,
      disabled: true,
    };
  }

  const currentRank = PAID_PLAN_ORDER.indexOf(currentKey as PaidPlanKey);
  const planRank = PAID_PLAN_ORDER.indexOf(plan.key as PaidPlanKey);
  return {
    label: planRank > currentRank ? "Upgrade" : "Downgrade",
    href: SETTINGS_BILLING_HREF,
    current: false,
    disabled: false,
  };
}

export function shouldShowManageBilling(viewer: PricingViewer): boolean {
  return viewer.isAuthenticated && isPaidSubscriber(viewer);
}
