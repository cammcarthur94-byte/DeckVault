export const MANUAL_APPROVAL_REASON =
  "Manual approval required before any marketplace price change.";

export interface ApprovableRecommendation {
  status: string;
  approvalReason?: string | null;
}

/**
 * Every repricing run must wait for explicit user approval. Automatic-rule
 * recommendations are queued as pending_approval instead of being pushed.
 */
export function requireManualApprovalForRecommendations<
  T extends ApprovableRecommendation,
>(recommendations: readonly T[]): T[] {
  return recommendations.map((recommendation) =>
    recommendation.status === "ready_auto_apply"
      ? {
          ...recommendation,
          status: "pending_approval",
          approvalReason:
            recommendation.approvalReason ?? MANUAL_APPROVAL_REASON,
        }
      : recommendation
  );
}
