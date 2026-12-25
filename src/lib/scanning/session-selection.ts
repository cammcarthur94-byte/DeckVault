import type { ScanSessionRecord } from "@/components/scanning/types";

export type ScanIntakeMode = "choose" | "upload" | "qr";

/**
 * Resolves the initial scanning workspace state from the URL session param.
 * A requested session id is never replaced by another session, so a stale or
 * missing id shows a load/not-found state instead of silently opening a
 * different (often empty) batch.
 */
export function resolveInitialSessionState(
  initialSessionId: string | null | undefined,
  initialSessions: ScanSessionRecord[]
): {
  activeSessionId: string | null;
  activeSession: ScanSessionRecord | null;
  intakeMode: ScanIntakeMode;
} {
  if (!initialSessionId) {
    return {
      activeSessionId: null,
      activeSession: null,
      intakeMode: "choose",
    };
  }

  return {
    activeSessionId: initialSessionId,
    activeSession:
      initialSessions.find((session) => session.id === initialSessionId) ?? null,
    intakeMode: "upload",
  };
}
