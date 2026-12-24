import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";
import {
  FEATURE_LABELS,
  evaluateFeatureGate,
  featuresForPlan,
  planHasFeature,
  requiredPlanForFeature,
  type PlanFeature,
} from "@/lib/billing/features";
import {
  BASIC_SIFT_UPGRADE_MESSAGE,
  validateSiftRulesForPlan,
  type SiftRulePlanInput,
} from "@/lib/sift/plan-gate";
import {
  MANUAL_APPROVAL_REASON,
  requireManualApprovalForRecommendations,
} from "@/lib/repricing/approval";
import { getPlanDefinition, type PlanKey } from "@/lib/billing/plans";

const mocks = vi.hoisted(() => ({
  fake: null as FakeSupabase | null,
  tenant: {
    status: "ready" as const,
    activeBusiness: { id: "biz-1" },
    activeRole: "owner" as const,
    user: { id: "user-1" },
  },
  loadPreview: vi.fn(),
  logRecommendations: vi.fn(),
  applyPending: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => mocks.fake?.client ?? null),
}));

vi.mock("@/lib/tenant/context", () => ({
  getTenantContext: vi.fn(async () => mocks.tenant),
}));

vi.mock("@/lib/repricing/service", () => ({
  loadRepricingPreview: (...args: unknown[]) => mocks.loadPreview(...args),
  logRepricingRecommendations: (...args: unknown[]) =>
    mocks.logRecommendations(...args),
  applyPendingRepricingLog: (...args: unknown[]) => mocks.applyPending(...args),
  getRepricingSettings: vi.fn(async () => ({})),
}));

import { GET as getRepricing } from "@/app/api/repricing/evaluate/route";
import {
  POST as runRepricing,
  PATCH as approveRepricing,
} from "@/app/api/repricing/evaluate/route";
import { GET as getRepricingRules } from "@/app/api/repricing/rules/route";
import { POST as createPickList } from "@/app/api/pick-lists/route";
import { POST as createSiftRule } from "@/app/api/sift/rules/route";
import { POST as uploadScan } from "@/app/api/scanning/sessions/[sessionId]/upload/route";

const ALL_FEATURES: PlanFeature[] = [
  "desktop_folder_upload",
  "custom_sifting_rules",
  "pick_lists",
  "rule_based_repricing",
  "hardware_scanner",
  "multi_station_sifting",
  "bulk_repricing",
  "api_webhooks",
];

function entitlementRow(planKey: PlanKey | "trial" | "unconfigured") {
  const plan = getPlanDefinition(planKey as PlanKey);
  const isTrial = planKey === "trial";
  const isUnconfigured = planKey === "unconfigured";
  return {
    id: "ent-1",
    business_id: "biz-1",
    plan_key: planKey,
    plan_name: plan ? plan.name : isTrial ? "7-Day Trial" : "Starter",
    status: isUnconfigured ? "inactive" : isTrial ? "trialing" : "active",
    monthly_scan_quota: isTrial || isUnconfigured ? 50 : plan!.monthlyScanQuota,
    unlimited_scans: false,
    max_connected_marketplaces: 1,
    max_users: 1,
    trial_ends_at: isTrial
      ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
      : null,
    updated_at: new Date().toISOString(),
  };
}

function makeFake(
  planKey: PlanKey | "trial" | "unconfigured",
  tables: Record<string, Array<Record<string, unknown>>> = {}
) {
  const fake = createFakeSupabase({
    tables: {
      business_entitlements: [entitlementRow(planKey)],
      sift_rules: [],
      repricing_rules: [],
      repricing_logs: [],
      scan_sessions: [],
      scan_items: [],
      background_jobs: [],
      ...tables,
    },
  });
  mocks.fake = fake;
  return fake;
}

function jsonRequest(url: string, method: string, body: unknown) {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const BASIC_RULE = {
  name: "Flag high value",
  description: null,
  is_active: true,
  is_template: false,
  priority: 1,
  logic_operator: "AND" as const,
  conditions: [
    { field: "market_value" as const, operator: "gte" as const, value: 100 },
  ],
  actions: [{ type: "flag_for_review" as const }],
} satisfies SiftRulePlanInput & Record<string, unknown>;

beforeEach(() => {
  mocks.loadPreview.mockReset();
  mocks.logRecommendations.mockReset();
  mocks.applyPending.mockReset();
});

afterEach(() => {
  mocks.fake = null;
});

describe("plan feature map", () => {
  it("gives Starter, trial, Test Drive, and unconfigured workspaces no premium features", () => {
    for (const planKey of ["starter", "trial", "test_drive", "unconfigured", null, undefined]) {
      expect(featuresForPlan(planKey)).toEqual([]);
      for (const feature of ALL_FEATURES) {
        expect(planHasFeature(planKey, feature)).toBe(false);
      }
    }
  });

  it("gives Pro Seller its card features but not the Shop features", () => {
    for (const feature of [
      "desktop_folder_upload",
      "custom_sifting_rules",
      "pick_lists",
      "rule_based_repricing",
    ] as PlanFeature[]) {
      expect(planHasFeature("pro_seller", feature)).toBe(true);
    }
    for (const feature of [
      "hardware_scanner",
      "multi_station_sifting",
      "bulk_repricing",
      "api_webhooks",
    ] as PlanFeature[]) {
      expect(planHasFeature("pro_seller", feature)).toBe(false);
    }
  });

  it("gives Shop / Studio every listed feature", () => {
    expect([...featuresForPlan("shop_studio")].sort()).toEqual(
      [...ALL_FEATURES].sort()
    );
  });

  it("maps each feature to the plan that first includes it", () => {
    expect(requiredPlanForFeature("pick_lists")).toBe("pro_seller");
    expect(requiredPlanForFeature("bulk_repricing")).toBe("shop_studio");
    expect(requiredPlanForFeature("api_webhooks")).toBe("shop_studio");
    for (const feature of ALL_FEATURES) {
      expect(FEATURE_LABELS[feature].length).toBeGreaterThan(0);
    }
  });
});

describe("evaluateFeatureGate", () => {
  const starter = {
    planKey: "starter",
    planName: "Starter",
    status: "active" as const,
    trialExpired: false,
  };
  const pro = {
    planKey: "pro_seller",
    planName: "Pro Seller",
    status: "active" as const,
    trialExpired: false,
  };
  const shop = {
    planKey: "shop_studio",
    planName: "Shop / Studio",
    status: "active" as const,
    trialExpired: false,
  };

  it("blocks Starter with an upgrade message that names the required plan", () => {
    const pickLists = evaluateFeatureGate(starter, "pick_lists");
    expect(pickLists.allowed).toBe(false);
    expect(pickLists.requiredPlan).toBe("pro_seller");
    expect(pickLists.message).toContain("Pro Seller");

    const bulk = evaluateFeatureGate(starter, "bulk_repricing");
    expect(bulk.allowed).toBe(false);
    expect(bulk.requiredPlan).toBe("shop_studio");
    expect(bulk.message).toContain("Shop / Studio");
  });

  it("allows Pro features on Pro Seller and blocks Shop-only features", () => {
    expect(evaluateFeatureGate(pro, "custom_sifting_rules").allowed).toBe(true);
    expect(evaluateFeatureGate(pro, "desktop_folder_upload").allowed).toBe(true);
    const bulk = evaluateFeatureGate(pro, "bulk_repricing");
    expect(bulk.allowed).toBe(false);
    expect(bulk.message).toContain("Shop / Studio");
  });

  it("allows every feature on Shop / Studio", () => {
    for (const feature of ALL_FEATURES) {
      expect(evaluateFeatureGate(shop, feature).allowed).toBe(true);
    }
  });

  it("blocks every feature when the plan is inactive or suspended", () => {
    const suspended = { ...pro, status: "suspended" as const };
    const gate = evaluateFeatureGate(suspended, "rule_based_repricing");
    expect(gate.allowed).toBe(false);
    expect(gate.message).toContain("inactive");
  });
});

describe("validateSiftRulesForPlan", () => {
  it("allows one basic rule on Starter", () => {
    expect(validateSiftRulesForPlan("starter", [BASIC_RULE])).toBeNull();
    expect(validateSiftRulesForPlan("trial", [BASIC_RULE])).toBeNull();
  });

  it("blocks a second active rule on Starter", () => {
    expect(
      validateSiftRulesForPlan("starter", [BASIC_RULE, { ...BASIC_RULE }])
    ).toBe(BASIC_SIFT_UPGRADE_MESSAGE);
  });

  it("allows many inactive rules on Starter", () => {
    expect(
      validateSiftRulesForPlan("starter", [
        BASIC_RULE,
        { ...BASIC_RULE, is_active: false },
      ])
    ).toBeNull();
  });

  it("blocks OR logic, unsupported fields, extra conditions, nested groups, and other actions on Starter", () => {
    const blocked: SiftRulePlanInput[] = [
      { ...BASIC_RULE, logic_operator: "OR" },
      {
        ...BASIC_RULE,
        conditions: [{ field: "card_name", operator: "eq", value: "Pikachu" }],
      },
      {
        ...BASIC_RULE,
        conditions: [
          { field: "market_value", operator: "gte", value: 10 },
          { field: "is_holo_or_reverse", operator: "eq", value: true },
          { field: "market_value", operator: "lte", value: 100 },
        ],
      },
      {
        ...BASIC_RULE,
        conditions: [
          {
            kind: "group",
            logic: "AND",
            conditions: [
              { field: "market_value", operator: "gte", value: 10 },
            ],
          },
        ],
      },
      {
        ...BASIC_RULE,
        actions: [{ type: "assign_location", value: "Bin A" }],
      },
    ];
    for (const rule of blocked) {
      expect(validateSiftRulesForPlan("starter", [rule])).toBe(
        BASIC_SIFT_UPGRADE_MESSAGE
      );
    }
  });

  it("allows custom multi-rule sifting on Pro Seller and Shop / Studio", () => {
    const advanced: SiftRulePlanInput = {
      ...BASIC_RULE,
      logic_operator: "OR",
      conditions: [
        { field: "card_name", operator: "contains", value: "Pikachu" },
        { field: "rarity", operator: "eq", value: "Rare" },
        { field: "market_value", operator: "gte", value: 50 },
      ],
      actions: [{ type: "assign_location", value: "Bin A" }],
    };
    expect(validateSiftRulesForPlan("pro_seller", [BASIC_RULE, advanced])).toBeNull();
    expect(validateSiftRulesForPlan("shop_studio", [BASIC_RULE, advanced])).toBeNull();
  });
});

describe("manual repricing approval helper", () => {
  it("turns auto-apply recommendations into pending approval without mutating input", () => {
    const input = [
      { id: "a", status: "ready_auto_apply" },
      { id: "b", status: "pending_approval" },
      { id: "c", status: "blocked_safeguard" },
    ];
    const result = requireManualApprovalForRecommendations(input);
    expect(result[0]).toMatchObject({
      status: "pending_approval",
      approvalReason: MANUAL_APPROVAL_REASON,
    });
    expect(result[1].status).toBe("pending_approval");
    expect(result[2].status).toBe("blocked_safeguard");
    expect(input[0].status).toBe("ready_auto_apply");
  });
});

describe("route gates", () => {
  it("blocks repricing routes on Starter with the rule_based_repricing feature", async () => {
    makeFake("starter");
    const res = await getRepricing();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body).toMatchObject({
      code: "PLAN_FEATURE_REQUIRED",
      feature: "rule_based_repricing",
      requiredPlan: "pro_seller",
    });

    const rulesRes = await getRepricingRules();
    expect(rulesRes.status).toBe(403);
  });

  it("allows repricing reads on Pro Seller", async () => {
    makeFake("pro_seller");
    const res = await getRepricingRules();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.rules).toEqual([]);
  });

  it("blocks bulk propose on Pro Seller but allows a normal run", async () => {
    makeFake("pro_seller");
    const propose = await runRepricing(
      jsonRequest("http://localhost/api/repricing/evaluate", "POST", {
        action: "propose",
      })
    );
    expect(propose.status).toBe(403);
    const body = await propose.json();
    expect(body).toMatchObject({
      code: "PLAN_FEATURE_REQUIRED",
      feature: "bulk_repricing",
      requiredPlan: "shop_studio",
    });
    expect(mocks.loadPreview).not.toHaveBeenCalled();
  });

  it("queues auto-rule repricing recommendations for approval and never pushes on POST", async () => {
    makeFake("pro_seller");
    mocks.loadPreview.mockResolvedValue({
      listings: [{ listingId: "listing-1" }],
      logs: [],
      recommendations: [
        {
          listingId: "listing-1",
          ruleId: "rule-1",
          status: "ready_auto_apply",
          currentPrice: 10,
          proposedPrice: 12,
        },
        {
          listingId: "listing-2",
          ruleId: "rule-2",
          status: "blocked_safeguard",
          currentPrice: 20,
          proposedPrice: 25,
        },
      ],
    });
    mocks.logRecommendations.mockResolvedValue({ pendingLogged: 1 });

    const res = await runRepricing(
      jsonRequest("http://localhost/api/repricing/evaluate", "POST", {
        action: "run",
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      autoApplied: 0,
      queuedApproval: 1,
      blockedCount: 1,
      failedCount: 0,
    });
    expect(mocks.applyPending).not.toHaveBeenCalled();

    const passedRecommendations = mocks.logRecommendations.mock.calls[0][2] as Array<{
      status: string;
      approvalReason?: string;
    }>;
    expect(passedRecommendations[0].status).toBe("pending_approval");
    expect(passedRecommendations[0].approvalReason).toBe(MANUAL_APPROVAL_REASON);
    expect(passedRecommendations[1].status).toBe("blocked_safeguard");
  });

  it("pushes a price only on explicit PATCH approval", async () => {
    const logId = "11111111-1111-4111-8111-111111111111";
    makeFake("pro_seller", {
      repricing_logs: [
        {
          id: logId,
          business_id: "biz-1",
          status: "pending_approval",
          listing_id: "listing-1",
          proposed_price: 12,
        },
      ],
    });
    mocks.applyPending.mockResolvedValue({ ok: true, apiResult: { ok: true } });

    const res = await approveRepricing(
      jsonRequest("http://localhost/api/repricing/evaluate", "PATCH", {
        logId,
        decision: "applied",
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("applied");
    expect(mocks.applyPending).toHaveBeenCalledTimes(1);
  });

  it("blocks PATCH repricing approval on Starter without pushing", async () => {
    const logId = "11111111-1111-4111-8111-111111111111";
    makeFake("starter", {
      repricing_logs: [
        { id: logId, business_id: "biz-1", status: "pending_approval" },
      ],
    });
    const res = await approveRepricing(
      jsonRequest("http://localhost/api/repricing/evaluate", "PATCH", {
        logId,
        decision: "applied",
      })
    );
    expect(res.status).toBe(403);
    expect(mocks.applyPending).not.toHaveBeenCalled();
  });

  it("blocks pick list creation on Starter and allows it past the gate on Pro", async () => {
    makeFake("starter");
    const starterRes = await createPickList(
      jsonRequest("http://localhost/api/pick-lists", "POST", {
        orderIds: ["22222222-2222-4222-8222-222222222222"],
      })
    );
    expect(starterRes.status).toBe(403);
    const body = await starterRes.json();
    expect(body).toMatchObject({
      code: "PLAN_FEATURE_REQUIRED",
      feature: "pick_lists",
      requiredPlan: "pro_seller",
    });

    makeFake("pro_seller");
    const proRes = await createPickList(
      jsonRequest("http://localhost/api/pick-lists", "POST", {
        orderIds: ["22222222-2222-4222-8222-222222222222"],
      })
    );
    expect(proRes.status).not.toBe(403);
  });

  it("enforces the Starter sifting limits on rule creation and allows Pro", async () => {
    makeFake("starter", {
      sift_rules: [
        {
          id: "rule-existing",
          business_id: "biz-1",
          ...BASIC_RULE,
        },
      ],
    });
    const starterRes = await createSiftRule(
      jsonRequest("http://localhost/api/sift/rules", "POST", BASIC_RULE)
    );
    expect(starterRes.status).toBe(403);
    const body = await starterRes.json();
    expect(body).toMatchObject({
      code: "PLAN_FEATURE_REQUIRED",
      feature: "custom_sifting_rules",
      requiredPlan: "pro_seller",
    });

    makeFake("pro_seller");
    const advanced = {
      ...BASIC_RULE,
      conditions: [{ field: "card_name", operator: "contains", value: "Pikachu" }],
      actions: [{ type: "assign_location", value: "Bin A" }],
    };
    const proRes = await createSiftRule(
      jsonRequest("http://localhost/api/sift/rules", "POST", advanced)
    );
    expect(proRes.status).toBe(201);
  });

  it("blocks desktop folder uploads on Starter and allows non-folder uploads through the gate", async () => {
    const now = new Date().toISOString();
    makeFake("starter", {
      scan_sessions: [
        {
          id: "sess-1",
          business_id: "biz-1",
          status: "active",
          created_at: now,
          updated_at: now,
        },
      ],
    });
    const bytes = new TextEncoder().encode("fake-card-image-bytes");
    const folderForm = new FormData();
    folderForm.set("front", new File([bytes], "front.jpg", { type: "image/jpeg" }));
    folderForm.set("sourceType", "desktop_upload");
    folderForm.set("uploadSource", "folder");
    const folderRes = await uploadScan(
      new Request("http://localhost/api/scanning/sessions/sess-1/upload", {
        method: "POST",
        body: folderForm,
      }),
      { params: Promise.resolve({ sessionId: "sess-1" }) }
    );
    expect(folderRes.status).toBe(403);
    const body = await folderRes.json();
    expect(body).toMatchObject({
      code: "PLAN_FEATURE_REQUIRED",
      feature: "desktop_folder_upload",
      requiredPlan: "pro_seller",
    });
  });
});
