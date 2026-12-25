import { describe, expect, it, vi } from "vitest";
import {
  encodeMobileCursor,
  runCursorSync,
  type MobileSyncItem,
} from "@/lib/scanning/mobile-cursor";
import { endMobileSessionWithDrain } from "@/lib/scanning/mobile-end-session";
import {
  buildSessionVariantKey,
  resolveEffectiveFinish,
} from "@/lib/scanning/finish";

function syncItem(index: number, updatedAt?: string): MobileSyncItem {
  const stamp =
    updatedAt ?? new Date(Date.parse("2026-01-01T00:00:00.000Z") + index * 1000).toISOString();
  return {
    id: `33333333-3333-4333-8333-${String(index + 1).padStart(12, "0")}`,
    status: "matched",
    cardName: `Card ${index + 1}`,
    setName: "Set",
    cardNumber: String(index + 1),
    rarity: "Rare",
    finish: "normal",
    confidenceScore: 0.95,
    verificationTier: "verified",
    reviewReason: null,
    createdAt: stamp,
    updatedAt: stamp,
    frontImageUrl: null,
    inventoryItemId: null,
    variantKey: `cat-${index + 1}|normal|en`,
  };
}

describe("shared finish helper", () => {
  it("prefers override, then verified label, then unconfirmed guard", () => {
    const card = { id: "cat-1", finish: "normal", language: "en" };
    expect(
      resolveEffectiveFinish(
        {
          finish_override: "holo",
          vision_raw: {
            foilDetection: {
              verification_status: "verified",
              catalog_finish_label: "reverse_holo",
            },
          },
        },
        card
      )
    ).toBe("holo");

    const verified = {
      vision_raw: {
        foilDetection: {
          verification_status: "verified",
          catalog_finish_label: " reverse_holo ",
        },
      },
    };
    expect(resolveEffectiveFinish(verified, card)).toBe("reverse_holo");
    expect(buildSessionVariantKey(verified, card, "cat-1")).toBe(
      "cat-1|reverse_holo|en"
    );
    expect(
      resolveEffectiveFinish(
        {
          vision_raw: {
            foilDetection: { verification_status: "likely" },
          },
        },
        card
      )
    ).toBe("unknown");
    expect(resolveEffectiveFinish({}, card)).toBe("normal");
  });
});

describe("cursor sync pagination", () => {
  it("returns and auto-saves all 25 matched items across pages", async () => {
    const allItems = Array.from({ length: 25 }, (_, index) => syncItem(index));
    const pageSize = 10;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const after = new URL(url, "http://localhost").searchParams.get("after");
      const startIndex = after
        ? allItems.findIndex(
            (item) =>
              `${item.updatedAt}|${item.id}` === after
          ) + 1
        : 0;
      const page = allItems.slice(startIndex, startIndex + pageSize);
      const last = page[page.length - 1];
      return new Response(
        JSON.stringify({
          items: page,
          nextCursor: last
            ? encodeMobileCursor({ updatedAt: last.updatedAt, id: last.id })
            : after,
          hasMore: startIndex + pageSize < allItems.length,
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });

    const saved: string[] = [];
    const result = await runCursorSync({
      token: "a".repeat(40),
      cursor: null,
      fetchImpl: fetchMock as unknown as typeof fetch,
      processItem: async (item): Promise<"done"> => {
        saved.push(item.id);
        return "done";
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(saved).toHaveLength(25);
    expect(new Set(saved).size).toBe(25);
    expect(result.processed).toBe(25);
    expect(result.stopped).toBe(false);
    expect(result.cursor).toBe(
      encodeMobileCursor({
        updatedAt: allItems[24].updatedAt,
        id: allItems[24].id,
      })
    );
  });

  it("does not advance the cursor past a paused duplicate item", async () => {
    const allItems = Array.from({ length: 3 }, (_, index) => syncItem(index));
    const fetchImpl = async () =>
      new Response(
        JSON.stringify({
          items: allItems,
          nextCursor: encodeMobileCursor({
            updatedAt: allItems[2].updatedAt,
            id: allItems[2].id,
          }),
          hasMore: false,
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    const seen: string[] = [];
    const result = await runCursorSync({
      token: "a".repeat(40),
      cursor: null,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      processItem: async (item): Promise<"done" | "stop"> => {
        seen.push(item.id);
        return item.id === allItems[1].id ? "stop" : "done";
      },
    });
    expect(seen).toHaveLength(2);
    expect(result.stopped).toBe(true);
    expect(result.processed).toBe(1);
    expect(result.cursor).toBe(
      encodeMobileCursor({
        updatedAt: allItems[0].updatedAt,
        id: allItems[0].id,
      })
    );
  });
});

describe("end session drain flow", () => {
  it("waits for a mock recognition job and save before completing with fresh summary", async () => {
    const events: string[] = [];
    let finishRecognition: (() => void) | null = null;
    const recognitionJob = new Promise<void>((resolve) => {
      finishRecognition = resolve;
    });
    let saved = false;

    const fetchMock = vi.fn(async () => {
      events.push("patch-complete");
      return new Response(
        JSON.stringify({
          ok: true,
          status: "completed",
          summary: { totalScans: 1, saved: 1, needsReview: 0, failed: 0 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });

    const endPromise = endMobileSessionWithDrain({
      token: "a".repeat(40),
      drainUploads: async () => {
        events.push("uploads-drained");
        return true;
      },
      flushMatches: async () => {
        events.push("flush-start");
        setTimeout(() => {
          events.push("recognition-resolved");
          finishRecognition?.();
        }, 5);
        await recognitionJob;
        saved = true;
        events.push("matched-saved");
        return { stopped: false };
      },
      waitForSaves: async () => {
        events.push("saves-drained");
        return saved;
      },
      fetchImpl: fetchMock as unknown as typeof fetch,
      sleep: async () => undefined,
    });

    const result = await endPromise;
    expect(result).toEqual({
      ok: true,
      status: "completed",
      summary: { totalScans: 1, saved: 1, needsReview: 0, failed: 0 },
    });
    expect(events).toEqual([
      "uploads-drained",
      "flush-start",
      "recognition-resolved",
      "matched-saved",
      "saves-drained",
      "patch-complete",
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries after 409 pending responses and completes after drains", async () => {
    let flushCalls = 0;
    let patchCalls = 0;
    const progress: string[] = [];
    const fetchImpl = vi.fn(async () => {
      patchCalls += 1;
      if (patchCalls === 1) {
        return new Response(
          JSON.stringify({
            error: "Session still has pending scans.",
            code: "SESSION_PENDING",
            pendingUploads: 0,
            pendingRecognition: 1,
            pendingSaves: 1,
          }),
          { status: 409, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          status: "completed",
          summary: { totalScans: 2, saved: 1, needsReview: 1, failed: 0 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });

    const result = await endMobileSessionWithDrain({
      token: "a".repeat(40),
      drainUploads: async () => true,
      flushMatches: async () => {
        flushCalls += 1;
        return { stopped: false };
      },
      waitForSaves: async () => true,
      onProgress: (message) => progress.push(message),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep: async () => undefined,
      retryDelayMs: 0,
      maxAttempts: 3,
    });

    expect(result.ok).toBe(true);
    expect(flushCalls).toBe(2);
    expect(patchCalls).toBe(2);
    expect(progress).toContain("Finishing 2 remaining scans...");
  });

  it("stops before PATCH when a duplicate confirmation is pending", async () => {
    const fetchMock = vi.fn();
    const result = await endMobileSessionWithDrain({
      token: "a".repeat(40),
      drainUploads: async () => true,
      flushMatches: async () => ({ stopped: true }),
      waitForSaves: async () => true,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("DUPLICATE_CONFIRMATION");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
