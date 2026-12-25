// src/lib/scanning/__tests__/telemetry.test.ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const adminMock = vi.hoisted(() => ({
  client: null as SupabaseClient | null,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: vi.fn(() => adminMock.client),
}));

function createMockSupabase(
  insertImpl: (payload: Record<string, unknown>) => Promise<{ error: { message: string } | null }> = async () => ({
    error: null,
  })
) {
  const insert = vi.fn(insertImpl);
  const from = vi.fn(() => ({ insert }));
  const client = { from } as unknown as SupabaseClient;
  return { client, from, insert };
}

async function loadTelemetryModule(envValue?: string) {
  vi.resetModules();
  if (envValue === undefined) {
    delete process.env.SCAN_TELEMETRY_ENABLED;
  } else {
    process.env.SCAN_TELEMETRY_ENABLED = envValue;
  }
  return await import("../telemetry");
}

describe("scan telemetry helper", () => {
  const originalEnv = process.env.SCAN_TELEMETRY_ENABLED;
  let infoSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    adminMock.client = null;
    infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    adminMock.client = null;
    vi.unstubAllEnvs();
    infoSpy.mockRestore();
    warnSpy.mockRestore();
    errorSpy.mockRestore();
    if (originalEnv === undefined) {
      delete process.env.SCAN_TELEMETRY_ENABLED;
    } else {
      process.env.SCAN_TELEMETRY_ENABLED = originalEnv;
    }
    vi.restoreAllMocks();
  });

  describe("recordScanTelemetry", () => {
    it("inserts a normalized payload and emits a structured log", async () => {
      const { recordScanTelemetry } = await loadTelemetryModule("true");
      const { client, from, insert } = createMockSupabase();
      adminMock.client = client;

      await recordScanTelemetry(client, {
        sessionId: "sess-1",
        scanItemId: "item-1",
        stage: "preprocess",
        outcome: "ok",
        durationMs: -12.7, // should clamp to 0
        rawBytes: 420000,
        processedBytes: 180000,
      });

      expect(from).toHaveBeenCalledWith("scan_telemetry_events");
      expect(insert).toHaveBeenCalledTimes(1);
      expect(insert).toHaveBeenCalledWith({
        session_id: "sess-1",
        scan_item_id: "item-1",
        stage: "preprocess",
        outcome: "ok",
        duration_ms: 0,
        raw_bytes: 420000,
        processed_bytes: 180000,
        api_calls: 0,
        input_tokens: null,
        output_tokens: null,
        detected_game: null,
        device_platform: null,
        error_code: null,
        meta: {},
      });
      expect(infoSpy).toHaveBeenCalledWith("[scan_telemetry]", expect.any(String));
    });

    it("routes inserts through the admin client when it is configured", async () => {
      const { recordScanTelemetry } = await loadTelemetryModule("true");
      const admin = createMockSupabase();
      const user = createMockSupabase();
      adminMock.client = admin.client;

      await recordScanTelemetry(user.client, {
        stage: "upload",
        outcome: "ok",
        durationMs: 12,
      });

      expect(admin.insert).toHaveBeenCalledTimes(1);
      expect(user.insert).not.toHaveBeenCalled();
      expect(admin.from).toHaveBeenCalledWith("scan_telemetry_events");
    });

    it("logs locally without throwing when supabase client is null", async () => {
      const { recordScanTelemetry } = await loadTelemetryModule();

      await expect(
        recordScanTelemetry(null, {
          stage: "game_router",
          outcome: "skipped",
          durationMs: 1.4,
          apiCalls: 0,
        })
      ).resolves.toBeUndefined();

      expect(infoSpy).toHaveBeenCalledTimes(1);
      const logged = JSON.parse(infoSpy.mock.calls[0][1] as string);
      expect(logged.outcome).toBe("skipped");
      expect(logged.duration_ms).toBe(1);
    });

    it("does not fall back to the user client when the admin client is missing", async () => {
      const { recordScanTelemetry } = await loadTelemetryModule("true");
      const user = createMockSupabase();

      await recordScanTelemetry(user.client, {
        stage: "upload",
        outcome: "ok",
        durationMs: 10,
      });

      expect(user.from).not.toHaveBeenCalled();
      expect(user.insert).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        "[scan_telemetry] Admin client unconfigured; skipping DB write."
      );
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it("logs an explicit production error when the admin client is missing", async () => {
      vi.stubEnv("NODE_ENV", "production");
      const { recordScanTelemetry } = await loadTelemetryModule("true");
      const user = createMockSupabase();

      await recordScanTelemetry(user.client, {
        stage: "catalog_match",
        outcome: "ok",
        durationMs: 25,
      });

      expect(user.insert).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith(
        "[scan_telemetry] SUPABASE_SECRET_KEY is missing in production; telemetry writes skipped (user client blocked by migration 0043)."
      );
    });

    it("does not throw when Supabase returns an insert error", async () => {
      const { recordScanTelemetry } = await loadTelemetryModule();
      const { client } = createMockSupabase(async () => ({
        error: { message: "permission denied for table scan_telemetry_events" },
      }));
      adminMock.client = client;

      await expect(
        recordScanTelemetry(client, {
          stage: "inventory_save",
          outcome: "ok",
          durationMs: 45,
        })
      ).resolves.toBeUndefined();

      expect(warnSpy).toHaveBeenCalledWith(
        "[scan_telemetry] insert failed:",
        "permission denied for table scan_telemetry_events"
      );
    });

    it("does not throw when Supabase insert rejects unexpectedly", async () => {
      const { recordScanTelemetry } = await loadTelemetryModule();
      const boom = new Error("network timeout");
      const { client } = createMockSupabase(async () => {
        throw boom;
      });
      adminMock.client = client;

      await expect(
        recordScanTelemetry(client, {
          stage: "upload",
          outcome: "retry",
          durationMs: 1200,
        })
      ).resolves.toBeUndefined();

      expect(warnSpy).toHaveBeenCalledWith("[scan_telemetry] unexpected error:", boom);
    });

    it("skips both logging and DB writes when SCAN_TELEMETRY_ENABLED=false", async () => {
      const { recordScanTelemetry } = await loadTelemetryModule("false");
      const { client, from, insert } = createMockSupabase();

      await recordScanTelemetry(client, {
        stage: "card_extraction",
        outcome: "ok",
        durationMs: 850,
        apiCalls: 1,
      });

      expect(from).not.toHaveBeenCalled();
      expect(insert).not.toHaveBeenCalled();
      expect(infoSpy).not.toHaveBeenCalled();
    });

    it("remains enabled by default when SCAN_TELEMETRY_ENABLED is unset", async () => {
      const { recordScanTelemetry } = await loadTelemetryModule(undefined);
      const { client, insert } = createMockSupabase();
      adminMock.client = client;

      await recordScanTelemetry(client, {
        stage: "camera_start",
        outcome: "ok",
        durationMs: 310,
      });

      expect(insert).toHaveBeenCalledTimes(1);
    });
  });

  describe("measureScanStage", () => {
    it("returns the wrapped result and records extras and measured duration", async () => {
      const { measureScanStage } = await loadTelemetryModule();
      const { client, insert } = createMockSupabase();
      adminMock.client = client;

      const result = await measureScanStage(
        client,
        { sessionId: "sess-2", scanItemId: "item-2", stage: "game_router", apiCalls: 1 },
        async () => ({
          game: "pokemon",
          usage: { inputTokens: 120, outputTokens: 18 },
        }),
        (res) => ({
          detectedGame: res.game,
          inputTokens: res.usage.inputTokens,
          outputTokens: res.usage.outputTokens,
        })
      );

      expect(result.game).toBe("pokemon");

      // Wait a microtask since measureScanStage fires and forgets recordScanTelemetry
      await Promise.resolve();

      expect(insert).toHaveBeenCalledTimes(1);
      const payload = insert.mock.calls[0][0];
      expect(payload.outcome).toBe("ok");
      expect(payload.detected_game).toBe("pokemon");
      expect(payload.input_tokens).toBe(120);
      expect(payload.output_tokens).toBe(18);
      expect(payload.api_calls).toBe(1);
      expect(payload.duration_ms).toBeGreaterThanOrEqual(0);
    });

    it("preserves a skipped outcome and apiCalls override from extractExtras", async () => {
      const { measureScanStage } = await loadTelemetryModule();
      const { client, insert } = createMockSupabase();
      adminMock.client = client;

      const result = await measureScanStage(
        client,
        { sessionId: "sess-2", stage: "game_router", apiCalls: 1 },
        async () => ({ game: "naruto", skipped: true }),
        (res) => ({
          outcome: res.skipped ? "skipped" : "ok",
          apiCalls: res.skipped ? 0 : 1,
          detectedGame: res.game,
        })
      );

      expect(result).toEqual({ game: "naruto", skipped: true });
      await Promise.resolve();

      expect(insert).toHaveBeenCalledTimes(1);
      const payload = insert.mock.calls[0][0];
      expect(payload.outcome).toBe("skipped");
      expect(payload.api_calls).toBe(0);
      expect(payload.detected_game).toBe("naruto");
    });

    it("records error outcome and rethrows when the wrapped function rejects", async () => {
      const { measureScanStage } = await loadTelemetryModule();
      const { client, insert } = createMockSupabase();
      adminMock.client = client;
      const failure = new TypeError("Invalid image buffer");

      await expect(
        measureScanStage(
          client,
          { sessionId: "sess-3", scanItemId: "item-3", stage: "card_extraction", apiCalls: 1 },
          async () => {
            throw failure;
          }
        )
      ).rejects.toThrow(failure);

      await Promise.resolve();

      expect(insert).toHaveBeenCalledTimes(1);
      const payload = insert.mock.calls[0][0];
      expect(payload.outcome).toBe("error");
      expect(payload.error_code).toBe("TypeError");
      expect(payload.duration_ms).toBeGreaterThanOrEqual(0);
    });

    it("falls back to unknown_error when a non-Error value is thrown", async () => {
      const { measureScanStage } = await loadTelemetryModule();
      const { client, insert } = createMockSupabase();
      adminMock.client = client;

      await expect(
        measureScanStage(
          client,
          { stage: "catalog_match" },
          async () => {
            throw "unconfigured_adapter";
          }
        )
      ).rejects.toBe("unconfigured_adapter");

      await Promise.resolve();

      const payload = insert.mock.calls[0][0];
      expect(payload.outcome).toBe("error");
      expect(payload.error_code).toBe("unknown_error");
    });

    it("does not fail the wrapped operation if telemetry insert rejects", async () => {
      const { measureScanStage } = await loadTelemetryModule();
      const { client } = createMockSupabase(async () => {
        throw new Error("DB unavailable");
      });
      adminMock.client = client;

      const value = await measureScanStage(
        client,
        { stage: "inventory_save" },
        async () => ({ saved: true })
      );

      await Promise.resolve();
      await Promise.resolve();

      expect(value).toEqual({ saved: true });
      expect(warnSpy).toHaveBeenCalledWith(
        "[scan_telemetry] unexpected error:",
        expect.any(Error)
      );
    });
  });
});
