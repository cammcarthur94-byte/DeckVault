import { planHasFeature } from "@/lib/billing/features";
import type { SiftRuleRecord } from "@/lib/sift/types";

const BASIC_SIFT_FIELDS = new Set(["market_value", "is_holo_or_reverse"]);
const BASIC_SIFT_ACTIONS = new Set(["keep", "flag_for_review"]);

export const BASIC_SIFT_UPGRADE_MESSAGE =
  "Starter includes 1 basic sifting rule (flag by value or foil). Upgrade to Pro Seller for custom multi-rule sifting and bin routing.";

export type SiftRulePlanInput = Pick<
  SiftRuleRecord,
  "is_active" | "logic_operator" | "conditions" | "actions"
>;

/**
 * Starter and trial workspaces can keep one basic rule that flags by market
 * value or foil. Pro Seller and Shop / Studio unlock custom multi-rule sifting,
 * combined conditions, nested groups, and all sift actions.
 *
 * Pass the full rule list the business would have after the write.
 */
export function validateSiftRulesForPlan(
  planKey: string,
  rules: readonly SiftRulePlanInput[]
): string | null {
  if (planHasFeature(planKey, "custom_sifting_rules")) return null;

  const activeCount = rules.filter((rule) => rule.is_active).length;
  if (activeCount > 1) return BASIC_SIFT_UPGRADE_MESSAGE;

  for (const rule of rules) {
    if (rule.logic_operator !== "AND") return BASIC_SIFT_UPGRADE_MESSAGE;
    if (rule.conditions.length > 2) return BASIC_SIFT_UPGRADE_MESSAGE;

    for (const condition of rule.conditions) {
      if ("kind" in condition) return BASIC_SIFT_UPGRADE_MESSAGE;
      if (!BASIC_SIFT_FIELDS.has(condition.field)) {
        return BASIC_SIFT_UPGRADE_MESSAGE;
      }
    }

    for (const action of rule.actions) {
      if (!BASIC_SIFT_ACTIONS.has(action.type)) {
        return BASIC_SIFT_UPGRADE_MESSAGE;
      }
    }
  }

  return null;
}
