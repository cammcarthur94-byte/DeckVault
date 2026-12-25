import { describe, expect, it } from "vitest";
import {
  classifyMobileScanItemForSave,
  getMobileSessionEndBlock,
  getMobileSessionMutationBlock,
} from "@/lib/scanning/mobile-safety";
import { getSessionUploadBlock } from "@/lib/scanning/session-policy";

describe("Mobile session mutation safety", () => {
  const fresh = new Date().toISOString();

  it("blocks saving on completed, canceled, expired, and paused sessions", () => {
    expect(
      getMobileSessionMutationBlock({
        status: "active",
        created_at: fresh,
        updated_at: fresh,
      })
    ).toBeNull();
    expect(
      getMobileSessionMutationBlock({
        status: "completed",
        created_at: fresh,
        updated_at: fresh,
      })?.status
    ).toBe(410);
    expect(
      getMobileSessionMutationBlock({
        status: "canceled",
        created_at: fresh,
        updated_at: fresh,
      })?.status
    ).toBe(410);
    expect(
      getMobileSessionMutationBlock({
        status: "active",
        created_at: "2020-01-01T00:00:00.000Z",
        updated_at: "2020-01-01T00:00:00.000Z",
      })?.status
    ).toBe(410);
    expect(
      getMobileSessionMutationBlock({
        status: "paused",
        created_at: fresh,
        updated_at: fresh,
      })?.status
    ).toBe(409);
  });

  it("ends a paused session while keeps live checks for saves and uploads", () => {
    const paused = { status: "paused", created_at: fresh, updated_at: fresh };
    const completed = { status: "completed", created_at: fresh, updated_at: fresh };
    expect(getMobileSessionEndBlock(paused)).toBeNull();
    expect(getMobileSessionMutationBlock(paused)?.status).toBe(409);
    expect(getSessionUploadBlock(paused)?.status).toBe(409);
    expect(getMobileSessionEndBlock(completed)?.status).toBe(410);
    expect(getMobileSessionMutationBlock(completed)?.status).toBe(410);
    expect(getSessionUploadBlock(completed)?.status).toBe(410);
  });

  it("allows only clean, verified matches to be saved", () => {
    expect(
      classifyMobileScanItemForSave({
        status: "matched",
        verificationTier: "verified",
        hasMatchedCard: true,
      }).outcome
    ).toBe("allowed");
    expect(
      classifyMobileScanItemForSave({
        status: "added_to_inventory",
        hasMatchedCard: true,
      }).outcome
    ).toBe("already_added");
    expect(
      classifyMobileScanItemForSave({
        status: "matched",
        verificationTier: "possible_match",
        hasMatchedCard: true,
      }).outcome
    ).toBe("needs_review");
    expect(
      classifyMobileScanItemForSave({
        status: "matched",
        verificationTier: "unidentified",
        hasMatchedCard: true,
      }).outcome
    ).toBe("needs_review");
    expect(
      classifyMobileScanItemForSave({
        status: "matched",
        verificationTier: "verified",
        hasMatchedCard: false,
      }).outcome
    ).toBe("needs_review");
    expect(
      classifyMobileScanItemForSave({
        status: "needs_review",
        verificationTier: "verified",
        hasMatchedCard: true,
      }).outcome
    ).toBe("needs_review");
  });
});
