import { describe, expect, it } from "vitest";
import { resolveInitialSessionState } from "@/lib/scanning/session-selection";
import type { ScanSessionRecord } from "@/components/scanning/types";

function session(
  id: string,
  overrides: Partial<ScanSessionRecord> = {}
): ScanSessionRecord {
  return {
    id,
    business_id: "business-1",
    name: `Session ${id}`,
    status: "active",
    qr_token: "token",
    total_items: 3,
    processed_items: 3,
    needs_review_items: 1,
    created_at: "2026-12-25T00:00:00Z",
    updated_at: "2026-12-25T00:00:00Z",
    ...overrides,
  };
}

describe("resolveInitialSessionState", () => {
  it("shows the launcher when no session is requested", () => {
    expect(resolveInitialSessionState(null, [session("newest")])).toEqual({
      activeSessionId: null,
      activeSession: null,
      intakeMode: "choose",
    });
  });

  it("keeps the requested session id even when the session is not in the initial list", () => {
    expect(resolveInitialSessionState("requested", [session("newest")])).toEqual(
      {
        activeSessionId: "requested",
        activeSession: null,
        intakeMode: "upload",
      }
    );
  });

  it("opens the requested session instead of falling back to the newest session", () => {
    const requested = session("requested", { total_items: 14 });
    expect(
      resolveInitialSessionState("requested", [session("newest"), requested])
    ).toEqual({
      activeSessionId: "requested",
      activeSession: requested,
      intakeMode: "upload",
    });
  });
});
