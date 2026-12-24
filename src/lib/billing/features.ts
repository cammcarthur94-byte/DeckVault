import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getBusinessEntitlement,
  type BusinessEntitlement,
} from "@/lib/entitlements";

export type PlanFeature =
  | "desktop_folder_upload"
  | "custom_sifting_rules"
  | "pick_lists"
  | "rule_based_repricing"
  | "hardware_scanner"
  | "multi_station_sifting"
  | "bulk_repricing"
  | "api_webhooks";

export type PaidFeaturePlan = "pro_seller" | "shop_studio";

const STARTER_FEATURES: readonly PlanFeature[] = [];

const PRO_FEATURES: readonly PlanFeature[] = [
  "desktop_folder_upload",
  "custom_sifting_rules",
  "pick_lists",
  "rule_based_repricing",
];

const SHOP_FEATURES: readonly PlanFeature[] = [
  ...PRO_FEATURES,
  "hardware_scanner",
  "multi_station_sifting",
  "bulk_repricing",
  "api_webhooks",
];

export const FEATURE_LABELS: Record<PlanFeature, string> = {
  desktop_folder_upload: "Desktop folder batch upload",
  custom_sifting_rules: "Custom multi-rule sifting",
  pick_lists: "PDF and CSV pick lists",
  rule_based_repricing: "Rule-based repricing",
  hardware_scanner: "Automated and hardware scanner support",
  multi_station_sifting: "Multi-station sifting and staff pick lists",
  bulk_repricing: "Bulk repricing workflows",
  api_webhooks: "Webhook and API access",
};

/**
 * Starter, the 7-day trial, the Test Drive Pack, and workspaces without a
 * configured plan get the Starter feature set. Pro Seller and Shop / Studio
 * unlock the higher features.
 */
export function featuresForPlan(
  planKey: string | null | undefined
): readonly PlanFeature[] {
  switch ((planKey ?? "").trim().toLowerCase()) {
    case "pro_seller":
      return PRO_FEATURES;
    case "shop_studio":
      return SHOP_FEATURES;
    default:
      return STARTER_FEATURES;
  }
}

export function planHasFeature(
  planKey: string | null | undefined,
  feature: PlanFeature
): boolean {
  return featuresForPlan(planKey).includes(feature);
}

export function requiredPlanForFeature(feature: PlanFeature): PaidFeaturePlan {
  return SHOP_FEATURES.includes(feature) && !PRO_FEATURES.includes(feature)
    ? "shop_studio"
    : "pro_seller";
}

export interface FeatureGateResult {
  allowed: boolean;
  feature: PlanFeature;
  planKey: string;
  requiredPlan: PaidFeaturePlan;
  message: string;
}

type EntitlementLike = Pick<
  BusinessEntitlement,
  "planKey" | "status" | "trialExpired" | "planName"
>;

export function evaluateFeatureGate(
  entitlement: EntitlementLike,
  feature: PlanFeature
): FeatureGateResult {
  const requiredPlan = requiredPlanForFeature(feature);
  const planKey = String(entitlement.planKey || "unknown");
  const label = FEATURE_LABELS[feature];

  if (
    entitlement.status === "suspended" ||
    entitlement.status === "canceled" ||
    entitlement.trialExpired
  ) {
    return {
      allowed: false,
      feature,
      planKey,
      requiredPlan,
      message: `This workspace plan is inactive. Reactivate billing in Settings > Billing to use ${label}.`,
    };
  }

  if (planHasFeature(entitlement.planKey, feature)) {
    return {
      allowed: true,
      feature,
      planKey,
      requiredPlan,
      message: "",
    };
  }

  const requiredName =
    requiredPlan === "shop_studio" ? "Shop / Studio" : "Pro Seller";
  const currentName = entitlement.planName || planKey;
  return {
    allowed: false,
    feature,
    planKey,
    requiredPlan,
    message: `${label} is not included in the ${currentName} plan. Upgrade to ${requiredName} in Settings > Billing.`,
  };
}

export async function checkBusinessFeature(
  supabase: SupabaseClient,
  businessId: string,
  feature: PlanFeature
): Promise<FeatureGateResult> {
  const { entitlement } = await getBusinessEntitlement(supabase, businessId);
  return evaluateFeatureGate(entitlement, feature);
}

export function featureGatePayload(gate: FeatureGateResult) {
  return {
    error: gate.message,
    code: "PLAN_FEATURE_REQUIRED",
    feature: gate.feature,
    requiredPlan: gate.requiredPlan,
  };
}
