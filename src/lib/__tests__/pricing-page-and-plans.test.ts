import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ANNUAL_DISCOUNT_PERCENT,
  PLAN_DEFINITIONS,
  TEST_DRIVE_PACK,
  TOP_UP_PACKS,
  formatPlanPrice,
  getPlanDefinition,
  type PlanKey,
} from "@/lib/billing/plans";
import {
  getPricingCardAction,
  isPaidSubscriber,
  shouldShowManageBilling,
  type PricingViewer,
} from "@/lib/billing/pricing-ui";

const pricingSectionSource = readFileSync(
  path.join(process.cwd(), "src/components/landing/pricing-section.tsx"),
  "utf8"
);
const landingPageSource = readFileSync(
  path.join(process.cwd(), "src/components/landing/landing-page.tsx"),
  "utf8"
);
const homePageSource = readFileSync(
  path.join(process.cwd(), "src/app/page.tsx"),
  "utf8"
);

const EXPECTED_PRICES: Record<
  PlanKey,
  {
    name: string;
    monthlyPrice: number;
    annualMonthlyPrice: number;
    annualPrice: number;
    monthlyLabel: string;
    annualLabel: string;
    popular: boolean;
  }
> = {
  starter: {
    name: "Starter",
    monthlyPrice: 19,
    annualMonthlyPrice: 15.2,
    annualPrice: 182.4,
    monthlyLabel: "$19/mo",
    annualLabel: "$15.20/mo billed annually ($182.40/yr)",
    popular: false,
  },
  pro_seller: {
    name: "Pro Seller",
    monthlyPrice: 49,
    annualMonthlyPrice: 39.2,
    annualPrice: 470.4,
    monthlyLabel: "$49/mo",
    annualLabel: "$39.20/mo billed annually ($470.40/yr)",
    popular: true,
  },
  shop_studio: {
    name: "Shop / Studio",
    monthlyPrice: 99,
    annualMonthlyPrice: 79.2,
    annualPrice: 950.4,
    monthlyLabel: "$99/mo",
    annualLabel: "$79.20/mo billed annually ($950.40/yr)",
    popular: false,
  },
};

describe("Pricing page: prices and annual math", () => {
  it("has exactly the 3 tiers with the exact monthly and annual prices", () => {
    expect(PLAN_DEFINITIONS).toHaveLength(3);
    for (const [key, expected] of Object.entries(EXPECTED_PRICES)) {
      const plan = getPlanDefinition(key);
      expect(plan, `missing plan ${key}`).not.toBeNull();
      expect(plan).toMatchObject({
        key,
        name: expected.name,
        monthlyPrice: expected.monthlyPrice,
        annualMonthlyPrice: expected.annualMonthlyPrice,
        annualPrice: expected.annualPrice,
        popular: expected.popular,
      });
      expect(formatPlanPrice(plan!, "monthly")).toBe(expected.monthlyLabel);
      expect(formatPlanPrice(plan!, "annual")).toBe(expected.annualLabel);
    }
  });

  it("annual totals are 12 monthly payments with the 20% discount applied", () => {
    expect(ANNUAL_DISCOUNT_PERCENT).toBe(20);
    for (const plan of PLAN_DEFINITIONS) {
      const expectedAnnual = Number(
        ((plan.monthlyPrice * 12 * (100 - ANNUAL_DISCOUNT_PERCENT)) / 100).toFixed(2)
      );
      expect(plan.annualPrice).toBe(expectedAnnual);
      expect(Number((plan.annualPrice / 12).toFixed(2))).toBe(
        plan.annualMonthlyPrice
      );
    }
  });

  it("only Pro Seller has the Most Popular badge", () => {
    expect(PLAN_DEFINITIONS.filter((plan) => plan.popular).map((p) => p.key)).toEqual([
      "pro_seller",
    ]);
  });

  it("card feature bullets match the enforced catalog limits", () => {
    const starter = getPlanDefinition("starter")!;
    expect(starter.features).toContain("3,000 high-accuracy AI scans / month");
    expect(starter.features).toContain("Up to 25,000 cards in inventory");
    expect(starter.features).toContain(
      "1 synced marketplace + ready-to-upload CSV exports (eBay, TCGplayer, Cardmarket)"
    );

    const pro = getPlanDefinition("pro_seller")!;
    expect(pro.features).toContain("8,000 high-accuracy AI scans / month");
    expect(pro.features).toContain("Unlimited inventory storage");
    expect(pro.features).toContain(
      "3 synced marketplaces with automatic oversell protection"
    );
    expect(pro.features).toContain(
      "Rule-based repricing with a manual approval queue (nothing reprices without your okay)"
    );

    const shop = getPlanDefinition("shop_studio")!;
    expect(shop.features).toContain("20,000 high-accuracy AI scans / month");
    expect(shop.features).toContain(
      "Unlimited inventory & unlimited marketplace channels"
    );
    expect(shop.features).toContain("Up to 5 team seats included");
  });

  it("test drive and top-up pack prices match the pricing copy", () => {
    expect(TEST_DRIVE_PACK).toMatchObject({
      price: 5,
      scans: 250,
      durationDays: 30,
      creditWindowDays: 14,
    });
    expect(
      TOP_UP_PACKS.map((p) => ({
        scans: p.scans,
        price: p.price,
        perThousand: p.costPerThousand,
      }))
    ).toEqual([
      { scans: 1000, price: 5, perThousand: 5 },
      { scans: 5000, price: 19, perThousand: 3.8 },
      { scans: 15000, price: 45, perThousand: 3 },
    ]);
    for (const pack of TOP_UP_PACKS) {
      expect(pack.rolloverPolicy).toBe("Rolls over while subscribed");
    }
  });
});

describe("Pricing page: button state by user", () => {
  const starter = getPlanDefinition("starter")!;
  const pro = getPlanDefinition("pro_seller")!;
  const shop = getPlanDefinition("shop_studio")!;

  it("A. logged-out visitor sees Start 7-Day Trial and is routed to signup", () => {
    const viewer: PricingViewer = {
      isAuthenticated: false,
      currentPlanKey: null,
      planStatus: null,
    };
    for (const plan of [starter, pro, shop]) {
      const action = getPricingCardAction(plan, viewer);
      expect(action).toMatchObject({
        label: "Start 7-Day Trial",
        href: "/signup",
        disabled: false,
        current: false,
      });
      expect(action.href).not.toBe("/dashboard");
    }
    expect(shouldShowManageBilling(viewer)).toBe(false);
  });

  it("B. logged-in user with no paid plan is routed to billing, not the dashboard", () => {
    const states: Array<[string | null, string | null]> = [
      [null, null],
      ["unconfigured", "active"],
      ["trial", "trialing"],
      ["test_drive", "active"],
      ["starter", "canceled"],
      ["pro_seller", "suspended"],
      ["trial", "canceled"],
    ];
    for (const [currentPlanKey, planStatus] of states) {
      const viewer: PricingViewer = {
        isAuthenticated: true,
        currentPlanKey,
        planStatus,
      };
      expect(isPaidSubscriber(viewer)).toBe(false);
      for (const plan of [starter, pro, shop]) {
        const action = getPricingCardAction(plan, viewer);
        expect(action).toMatchObject({
          label: "Choose Plan",
          href: "/settings?section=billing",
          disabled: false,
          current: false,
        });
        expect(action.href).not.toBe("/dashboard");
      }
      expect(shouldShowManageBilling(viewer)).toBe(false);
    }
  });

  it("C1. Starter subscriber sees Current Plan on Starter and Upgrade on Pro/Shop", () => {
    const viewer: PricingViewer = {
      isAuthenticated: true,
      currentPlanKey: "starter",
      planStatus: "active",
    };
    expect(isPaidSubscriber(viewer)).toBe(true);
    expect(getPricingCardAction(starter, viewer)).toMatchObject({
      label: "Current Plan",
      disabled: true,
      current: true,
    });
    expect(getPricingCardAction(pro, viewer)).toMatchObject({
      label: "Upgrade",
      href: "/settings?section=billing",
      disabled: false,
      current: false,
    });
    expect(getPricingCardAction(shop, viewer)).toMatchObject({
      label: "Upgrade",
      disabled: false,
    });
    expect(shouldShowManageBilling(viewer)).toBe(true);
  });

  it("C2. Pro Seller subscriber sees Current Plan, Upgrade to Shop, and Downgrade to Starter", () => {
    const viewer: PricingViewer = {
      isAuthenticated: true,
      currentPlanKey: "pro_seller",
      planStatus: "active",
    };
    expect(getPricingCardAction(starter, viewer).label).toBe("Downgrade");
    expect(getPricingCardAction(pro, viewer)).toMatchObject({
      label: "Current Plan",
      disabled: true,
      current: true,
    });
    expect(getPricingCardAction(shop, viewer).label).toBe("Upgrade");
    expect(shouldShowManageBilling(viewer)).toBe(true);
  });

  it("C3. Shop / Studio subscriber sees Current Plan on Shop and Downgrade on both lower tiers", () => {
    const viewer: PricingViewer = {
      isAuthenticated: true,
      currentPlanKey: "shop_studio",
      planStatus: "active",
    };
    expect(getPricingCardAction(starter, viewer).label).toBe("Downgrade");
    expect(getPricingCardAction(pro, viewer).label).toBe("Downgrade");
    expect(getPricingCardAction(shop, viewer)).toMatchObject({
      label: "Current Plan",
      disabled: true,
      current: true,
    });
    expect(shouldShowManageBilling(viewer)).toBe(true);
  });

  it("C4. past_due subscribers still see Manage Billing and their current plan", () => {
    const viewer: PricingViewer = {
      isAuthenticated: true,
      currentPlanKey: "pro_seller",
      planStatus: "past_due",
    };
    expect(isPaidSubscriber(viewer)).toBe(true);
    expect(getPricingCardAction(pro, viewer).label).toBe("Current Plan");
    expect(shouldShowManageBilling(viewer)).toBe(true);
  });

  it("the pricing section uses the state helper, Manage Billing, and responsive layout classes", () => {
    expect(pricingSectionSource).toContain("getPricingCardAction");
    expect(pricingSectionSource).toContain("shouldShowManageBilling");
    expect(pricingSectionSource).toContain("Manage Billing");
    expect(pricingSectionSource).toContain("action.label");
    expect(pricingSectionSource).not.toContain("Open Dashboard");
    expect(pricingSectionSource).toContain("lg:grid-cols-3");
    expect(pricingSectionSource).toContain("overflow-x-auto");
    expect(pricingSectionSource).toContain("min-w-0");
    expect(pricingSectionSource).toContain("break-words");
    // Cards must not link to the dashboard directly.
    expect(pricingSectionSource).not.toContain('href="/dashboard"');
  });

  it("landing page passes the viewer's plan and status into the pricing section", () => {
    expect(landingPageSource).toContain("currentPlanKey={currentPlanKey}");
    expect(landingPageSource).toContain("planStatus={planStatus}");
    expect(homePageSource).toContain("getBusinessEntitlement");
    expect(homePageSource).toContain("currentPlanKey");
    expect(homePageSource).toContain("planStatus");
  });
});
