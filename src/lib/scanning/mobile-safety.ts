import {
  getSessionReadBlock,
  type SessionBlock,
  type SessionLifecycleFields,
} from "@/lib/scanning/session-policy";

/**
 * Ending a session only needs the read-only session check. A paused session
 * can still be finished from mobile. Completed, canceled, and expired sessions
 * cannot be ended again.
 */
export function getMobileSessionEndBlock(
  session: SessionLifecycleFields,
  now = Date.now()
): SessionBlock | null {
  return getSessionReadBlock(session, now);
}

/**
 * Saves and uploads need a live session. In addition to the read-only check,
 * a paused session is blocked until it is resumed.
 */
export function getMobileSessionMutationBlock(
  session: SessionLifecycleFields,
  now = Date.now()
): SessionBlock | null {
  const block = getMobileSessionEndBlock(session, now);
  if (block) return block;
  if (session.status === "paused") {
    return {
      status: 409,
      message: "Scanning session is paused. Resume it before saving more cards.",
    };
  }
  return null;
}

export type MobileSaveClassification =
  | { outcome: "already_added"; reason?: string }
  | { outcome: "needs_review"; reason: string }
  | { outcome: "allowed" };

/**
 * Only verified matches may be saved from mobile. Possible matches,
 * unidentified items, and items without a catalog card go to review.
 */
export function classifyMobileScanItemForSave(input: {
  status: string;
  verificationTier?: string | null;
  hasMatchedCard: boolean;
}): MobileSaveClassification {
  if (input.status === "added_to_inventory") {
    return { outcome: "already_added" };
  }
  if (input.status !== "matched") {
    return {
      outcome: "needs_review",
      reason:
        input.status === "needs_review"
          ? "This card needs review before it can be saved."
          : "Recognition is not verified for this card.",
    };
  }
  if (!input.hasMatchedCard) {
    return {
      outcome: "needs_review",
      reason: "No catalog card is attached to this match.",
    };
  }
  if (
    input.verificationTier === "possible_match" ||
    input.verificationTier === "unidentified"
  ) {
    return {
      outcome: "needs_review",
      reason: "Low-confidence match needs review before it can be saved.",
    };
  }
  return { outcome: "allowed" };
}
