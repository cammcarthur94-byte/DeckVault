import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";

const mocks = vi.hoisted(() => ({
  fake: null as FakeSupabase | null,
  afterCallbacks: [] as Array<() => void | Promise<void>>,
  tenant: {
    status: "ready" as const,
    activeBusiness: { id: "biz-1" },
    activeRole: "owner" as const,
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => mocks.fake?.client ?? null),
}));

vi.mock("@/lib/tenant/context", () => ({
  getTenantContext: vi.fn(async () => mocks.tenant),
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

vi.mock("@/lib/scanning/job-queue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/scanning/job-queue")>();
  return {
    ...actual,
    processQueuedScanJobs: vi.fn(async () => ({
      processed: 0,
      failed: 0,
      remaining: 0,
    })),
  };
});

import { POST } from "@/app/api/scanning/sessions/[sessionId]/upload/route";
import { processQueuedScanJobs } from "@/lib/scanning/job-queue";

const SESSION_ID = "sess-1";
const FRONT_BYTES = new TextEncoder().encode("fake-card-image-bytes");
const NOW = new Date().toISOString();

function contentHash(sessionId = SESSION_ID, bytes = FRONT_BYTES): string {
  return createHash("sha256").update(sessionId).update(bytes).digest("hex");
}

function makeUploadRequest(asyncMode = true): Request {
  const form = new FormData();
  form.set("front", new File([FRONT_BYTES], "front.jpg", { type: "image/jpeg" }));
  form.set("sourceType", "desktop_upload");
  return new Request(
    `http://localhost/api/scanning/sessions/${SESSION_ID}/upload${asyncMode ? "?async=true" : ""}`,
    { method: "POST", body: form }
  );
}

function makeFake(tables: Record<string, Array<Record<string, unknown>>> = {}) {
  const fake = createFakeSupabase({
    tables: {
      scan_sessions: [
        {
          id: SESSION_ID,
          business_id: "biz-1",
          status: "active",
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

async function runPost(request = makeUploadRequest()) {
  return POST(request, { params: Promise.resolve({ sessionId: SESSION_ID }) });
}

beforeEach(() => {
  mocks.afterCallbacks.length = 0;
  vi.mocked(processQueuedScanJobs).mockClear();
});

afterEach(() => {
  mocks.fake = null;
});

describe("Desktop upload route retry handling", () => {
  it("reprocesses a failed upload with a new path and resets the queued job", async () => {
    const hash = contentHash();
    const fake = makeFake({
      scan_items: [
        {
          id: "item-1",
          business_id: "biz-1",
          session_id: SESSION_ID,
          idempotency_key: hash,
          source_type: "desktop_upload",
          front_image_path: "biz-1/sess-1/old-front.jpg",
          back_image_path: "biz-1/sess-1/old-back.jpg",
          status: "failed",
          error_message: "old error",
          review_reason: "old reason",
          confidence_score: 0.2,
          matched_catalog_id: "old-catalog",
          condition_estimate: "near_mint",
          market_price_snapshot: 5,
          currency: "USD",
          price_source: "old-source",
          price_retrieved_at: NOW,
          created_at: NOW,
          updated_at: NOW,
        },
      ],
      background_jobs: [
        {
          id: "job-1",
          business_id: "biz-1",
          job_type: "scan_recognition",
          status: "failed",
          attempts: 3,
          max_attempts: 3,
          last_error: "old job error",
          idempotency_key: hash,
          payload: { scanItemId: "item-1" },
          created_at: NOW,
          updated_at: NOW,
        },
      ],
    });

    const res = await runPost();
    const body = await res.json();

    expect(res.status).toBe(202);
    expect(body).toMatchObject({
      scanItemId: "item-1",
      status: "queued",
      queued: true,
    });
    expect(fake.uploads).toHaveLength(1);
    expect(fake.uploads[0].path).toMatch(/^biz-1\/sess-1\/item-1-.+-front\.jpg$/);
    expect(fake.uploads[0].path).not.toBe("biz-1/sess-1/old-front.jpg");

    const item = fake.tables.scan_items[0];
    expect(item.status).toBe("queued");
    expect(item.front_image_path).toBe(fake.uploads[0].path);
    expect(item.back_image_path).toBe("biz-1/sess-1/old-back.jpg");
    expect(item.error_message).toBeNull();
    expect(item.review_reason).toBeNull();
    expect(item.confidence_score).toBeNull();
    expect(item.matched_catalog_id).toBeNull();
    expect(item.market_price_snapshot).toBeNull();

    const job = fake.tables.background_jobs[0];
    expect(fake.tables.background_jobs).toHaveLength(1);
    expect(job.id).toBe("job-1");
    expect(job.status).toBe("queued");
    expect(job.attempts).toBe(0);
    expect(job.last_error).toBeNull();
    expect(job.payload).toMatchObject({
      scanItemId: "item-1",
      sessionId: SESSION_ID,
      frontImagePath: fake.uploads[0].path,
      backImagePath: "biz-1/sess-1/old-back.jpg",
    });

    expect(mocks.afterCallbacks).toHaveLength(1);
    await mocks.afterCallbacks[0]();
    expect(processQueuedScanJobs).toHaveBeenCalledTimes(1);
  });

  it("reprocesses an upload left in stale processing", async () => {
    const hash = contentHash();
    const old = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const fake = makeFake({
      scan_items: [
        {
          id: "item-stale",
          business_id: "biz-1",
          session_id: SESSION_ID,
          idempotency_key: hash,
          status: "processing",
          front_image_path: "biz-1/sess-1/stale-front.jpg",
          back_image_path: null,
          created_at: old,
          updated_at: old,
        },
      ],
    });

    const res = await runPost();
    const body = await res.json();

    expect(res.status).toBe(202);
    expect(body.scanItemId).toBe("item-stale");
    expect(fake.tables.scan_items).toHaveLength(1);
    expect(fake.tables.scan_items[0].status).toBe("queued");
    expect(fake.tables.scan_items[0].front_image_path).toBe(fake.uploads[0].path);
    expect(fake.tables.background_jobs).toHaveLength(1);
    expect(fake.tables.background_jobs[0].status).toBe("queued");
  });

  it("skips a fresh processing duplicate without uploading or queueing", async () => {
    const hash = contentHash();
    const fake = makeFake({
      scan_items: [
        {
          id: "item-active",
          business_id: "biz-1",
          session_id: SESSION_ID,
          idempotency_key: hash,
          status: "processing",
          front_image_path: "biz-1/sess-1/active-front.jpg",
          back_image_path: null,
          created_at: NOW,
          updated_at: NOW,
        },
      ],
    });

    const res = await runPost();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      duplicate: true,
      scanItemId: "item-active",
      status: "processing",
      message: "This image is already being processed.",
    });
    expect(fake.uploads).toHaveLength(0);
    expect(fake.tables.background_jobs).toHaveLength(0);
    expect(fake.tables.scan_items[0].status).toBe("processing");
  });

  it("skips a completed duplicate and keeps the existing record", async () => {
    const hash = contentHash();
    const fake = makeFake({
      scan_items: [
        {
          id: "item-done",
          business_id: "biz-1",
          session_id: SESSION_ID,
          idempotency_key: hash,
          status: "matched",
          front_image_path: "biz-1/sess-1/done-front.jpg",
          back_image_path: null,
          created_at: NOW,
          updated_at: NOW,
        },
      ],
    });

    const res = await runPost();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      duplicate: true,
      scanItemId: "item-done",
      status: "matched",
      message: "Duplicate image already processed in this session.",
    });
    expect(fake.uploads).toHaveLength(0);
    expect(fake.tables.scan_items[0].status).toBe("matched");
    expect(fake.tables.scan_items[0].front_image_path).toBe(
      "biz-1/sess-1/done-front.jpg"
    );
  });

  it("queues a fresh async upload once", async () => {
    const fake = makeFake();
    const res = await runPost();
    const body = await res.json();

    expect(res.status).toBe(202);
    expect(body).toMatchObject({ status: "queued", queued: true });
    expect(fake.tables.scan_items).toHaveLength(1);
    expect(fake.tables.scan_items[0].status).toBe("queued");
    expect(fake.tables.background_jobs).toHaveLength(1);
    expect(fake.tables.background_jobs[0].status).toBe("queued");
    expect(fake.tables.background_jobs[0].attempts).toBe(0);
    expect(fake.tables.background_jobs[0].payload).toMatchObject({
      scanItemId: body.scanItemId,
      sessionId: SESSION_ID,
      frontImagePath: fake.uploads[0].path,
    });
  });
});
