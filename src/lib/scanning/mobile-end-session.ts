export interface EndSessionPendingCounts {
  pendingUploads?: number;
  pendingRecognition?: number;
  pendingSaves?: number;
}

export interface EndSessionSummary {
  totalScans: number;
  saved: number;
  needsReview: number;
  failed: number;
}

export interface EndSessionDrainCallbacks {
  token: string;
  drainUploads: () => Promise<boolean>;
  flushMatches: () => Promise<{
    stopped: boolean;
    reason?: "duplicate" | "failed" | "network";
  }>;
  waitForSaves: () => Promise<boolean>;
  onProgress?: (message: string) => void;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
  retryDelayMs?: number;
}

export type EndSessionDrainResult =
  | {
      ok: true;
      status: "completed";
      summary: EndSessionSummary | null;
    }
  | {
      ok: false;
      code:
        | "PENDING_WORK"
        | "DUPLICATE_CONFIRMATION"
        | "SAVE_FAILED"
        | "REQUEST_FAILED";
      error: string;
      pending?: EndSessionPendingCounts;
    };

function pendingTotal(pending?: EndSessionPendingCounts): number {
  return (
    Math.max(0, pending?.pendingUploads ?? 0) +
    Math.max(0, pending?.pendingRecognition ?? 0) +
    Math.max(0, pending?.pendingSaves ?? 0)
  );
}

/**
 * Two-step mobile end flow: drain uploads, flush matched items through the
 * cursor endpoint, wait for saves, then complete the session. A 409 from the
 * server means recognition or saves are still running, so the flow retries
 * after a short delay. The session is marked complete only after the server
 * confirms no pending work remains.
 */
export async function endMobileSessionWithDrain(
  callbacks: EndSessionDrainCallbacks
): Promise<EndSessionDrainResult> {
  const fetchImpl = callbacks.fetchImpl ?? fetch;
  const sleep =
    callbacks.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const maxAttempts = Math.max(1, callbacks.maxAttempts ?? 6);
  const retryDelayMs = Math.max(0, callbacks.retryDelayMs ?? 1200);

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    callbacks.onProgress?.("Finishing remaining scans...");

    const uploadsDone = await callbacks.drainUploads();
    if (!uploadsDone) {
      return {
        ok: false,
        code: "PENDING_WORK",
        error:
          "Some uploads are still pending or failed. Check your connection, then tap Retry end session.",
      };
    }

    const flush = await callbacks.flushMatches();
    if (flush.stopped) {
      if (flush.reason === "failed" || flush.reason === "network") {
        return {
          ok: false,
          code: "SAVE_FAILED",
          error:
            "Could not finish saving matched scans. Check your connection, then tap Retry end session.",
        };
      }
      return {
        ok: false,
        code: "DUPLICATE_CONFIRMATION",
        error:
          "Confirm or discard the duplicate scan, then tap Retry end session.",
      };
    }

    const savesDone = await callbacks.waitForSaves();
    if (!savesDone) {
      return {
        ok: false,
        code: "SAVE_FAILED",
        error:
          "Some inventory saves did not finish. Retry the failed saves, then tap Retry end session.",
      };
    }

    let res: Response;
    try {
      res = await fetchImpl(`/api/scanning/mobile/${callbacks.token}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "completed", force: false }),
      });
    } catch {
      if (attempt < maxAttempts - 1) {
        await sleep(retryDelayMs * (attempt + 1));
        continue;
      }
      return {
        ok: false,
        code: "REQUEST_FAILED",
        error:
          "Connection lost. Could not end the session. Check your connection, then tap Retry end session.",
      };
    }

    const json = (await res.json().catch(() => ({}))) as {
      error?: string;
      code?: string;
      summary?: EndSessionSummary | null;
      pendingUploads?: number;
      pendingRecognition?: number;
      pendingSaves?: number;
    };

    if (res.ok) {
      return {
        ok: true,
        status: "completed",
        summary: json.summary ?? null,
      };
    }

    if (res.status === 409 && json.code === "SESSION_PENDING") {
      const remaining = pendingTotal(json);
      callbacks.onProgress?.(
        remaining > 0
          ? `Finishing ${remaining} remaining scan${remaining === 1 ? "" : "s"}...`
          : "Finishing remaining scans..."
      );
      if (attempt < maxAttempts - 1) {
        await sleep(retryDelayMs);
        continue;
      }
      return {
        ok: false,
        code: "PENDING_WORK",
        error:
          "Some scans are still processing. Wait a moment, then tap Retry end session.",
        pending: {
          pendingUploads: json.pendingUploads,
          pendingRecognition: json.pendingRecognition,
          pendingSaves: json.pendingSaves,
        },
      };
    }

    return {
      ok: false,
      code: "REQUEST_FAILED",
      error:
        json.error ||
        "Could not end the session. Check your connection, then tap Retry end session.",
    };
  }

  return {
    ok: false,
    code: "REQUEST_FAILED",
    error:
      "Could not end the session. Check your connection, then tap Retry end session.",
  };
}
