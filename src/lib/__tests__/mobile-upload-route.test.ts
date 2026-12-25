import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";

const mocks = vi.hoisted(() => ({
  fake: null as FakeSupabase | null,
  adminEnabled: true,
  afterCallbacks: [] as Array<() => void | Promise<void>>,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: vi.fn(() =>
    mocks.adminEnabled && mocks.fake ? mocks.fake.client : null
  ),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () =>
    mocks.fake ? mocks.fake.client : null
  ),
}));

vi.mock("@/lib/api/rate-limit-guard", () => ({
  enforceRateLimit: vi.fn(async () => ({
    blocked: null,
    headers: {},
    requestId: "req-1",
  })),
}));

vi.mock("@/lib/scanning/job-queue", () => ({
  enqueueScanRecognitionJob: vi.fn(async () => ({ id: "job-1", status: "queued" })),
  processQueuedScanJobs: vi.fn(async () => ({
    processed: 0,
    failed: 0,
    remaining: 0,
  })),
}));

vi.mock("@/lib/scanning/persist", () => ({
  recomputeSessionCounters: vi.fn(async () => undefined),
}));

vi.mock("@/lib/settings/preferences", () => ({
  getPreferencesForBusiness: vi.fn(() => ({
    defaultLanguage: "auto",
    conditionMode: "automatic",
  })),
}));

vi.mock("@/lib/entitlements", () => ({
  consumeScanUsage: vi.fn(async () => ({ allowed: true })),
  scanQuotaExceededMessage: vi.fn(() => "Scan quota reached."),
}));

vi.mock("@/lib/monitoring/logger", () => ({
  logEvent: vi.fn(),
  recordBackgroundJobFailure: vi.fn(),
  recordOperationalError: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    after: (callback: () => void | Promise<void>) => {
      mocks.afterCallbacks.push(callback);
    },
  };
});

import { POST as uploadMobileScan } from "@/app/api/scanning/mobile/[token]/route";

const BIZ_ID = "11111111-1111-4111-8111-111111111111";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";
const LONG_TOKEN = "a".repeat(40);
const FRONT_BYTES = new TextEncoder().encode("fake-card-image-bytes");
const NOW = new Date().toISOString();

function contentHash(bytes = FRONT_BYTES): string {
  return createHash("sha256").update(SESSION_ID).update(bytes).digest("hex");
}

function makeFake(tables: Record<string, Array<Record<string, unknown>>> = {}) {
  const fake = createFakeSupabase({
    tables: {
      scan_sessions: [
        {
          id: SESSION_ID,
          business_id: BIZ_ID,
          qr_token: LONG_TOKEN,
          status: "active",
          created_by: "creator-user-1",
          created_at: NOW,
          updated_at: NOW,
        },
      ],
      scan_items: [],
      background_jobs: [],
      ...tables,
    },
  });
  mocks.fake = fake;
  return fake;
}

function makeRequest(options?: { back?: File; frontBytes?: Uint8Array }) {
  const form = new FormData();
  form.set(
    "front",
    new File(
      [(options?.frontBytes ?? FRONT_BYTES) as unknown as BlobPart],
      "front.jpg",
      {
      type: "image/jpeg",
    })
  );
  if (options?.back) form.set("back", options.back);
  return new Request(`http://localhost/api/scanning/mobile/${LONG_TOKEN}`, {
    method: "POST",
    body: form,
  });
}

async function runPost(request: Request) {
  return uploadMobileScan(request, {
    params: Promise.resolve({ token: LONG_TOKEN }),
  });
}

beforeEach(() => {
  mocks.fake = null;
  mocks.adminEnabled = true;
  mocks.afterCallbacks.length = 0;
});

afterEach(() => {
  mocks.fake = null;
});

describe("POST mobile upload route", () => {
  it("rejects a back image before writing the front image to storage", async () => {
    const fake = makeFake();
    const badBack = new File(["not an image"], "back.txt", {
      type: "text/plain",
    });
    const res = await runPost(makeRequest({ back: badBack }));
    expect(res.status).toBe(400);
    expect(fake.uploads).toHaveLength(0);
    expect(fake.tables.scan_items).toHaveLength(0);
  });

  it("resets stale match and price fields when reprocessing a failed item", async () => {
    const hash = contentHash();
    const fake = makeFake({
      scan_items: [
        {
          id: "item-1",
          business_id: BIZ_ID,
          session_id: SESSION_ID,
          idempotency_key: hash,
          source_type: "mobile_qr",
          front_image_path: `${BIZ_ID}/${SESSION_ID}/old-front.jpg`,
          back_image_path: null,
          status: "failed",
          game_hint: "pokemon",
          error_message: "old error",
          review_reason: "old reason",
          diagnostic_reason: "old diagnostic",
          confidence_score: 0.2,
          matched_catalog_id: "old-catalog",
          condition_estimate: "near_mint",
          market_price_snapshot: 5,
          market_price: 5,
          manual_price: 4,
          price_status: "manual",
          price_updated_at: NOW,
          currency: "USD",
          price_source: "old-source",
          price_retrieved_at: NOW,
          created_at: NOW,
          updated_at: NOW,
        },
      ],
    });

    const res = await runPost(makeRequest());
    expect(res.status).toBe(202);
    const item = fake.tables.scan_items[0];
    expect(item.status).toBe("queued");
    expect(item.matched_catalog_id).toBeNull();
    expect(item.condition_estimate).toBeNull();
    expect(item.market_price_snapshot).toBeNull();
    expect(item.market_price).toBeNull();
    expect(item.manual_price).toBeNull();
    expect(item.price_status).toBe("unavailable");
    expect(item.currency).toBeNull();
    expect(item.price_source).toBeNull();
    expect(item.price_retrieved_at).toBeNull();
    expect(item.diagnostic_reason).toBeNull();
    expect(item.review_reason).toBeNull();
  });
});
