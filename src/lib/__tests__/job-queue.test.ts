import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";

const mocks = vi.hoisted(() => ({
  pipeline: vi.fn(),
  persist: vi.fn(),
  recompute: vi.fn(),
}));

vi.mock("@/lib/scanning/pipeline", () => ({
  runHybridRecognitionPipeline: mocks.pipeline,
}));

vi.mock("@/lib/scanning/persist", () => ({
  persistRecognitionResult: mocks.persist,
  recomputeSessionCounters: mocks.recompute,
}));

import {
  processQueuedScanJobs,
  SCAN_JOB_TYPE,
} from "@/lib/scanning/job-queue";

const BUSINESS_ID = "biz-1";
const SESSION_ID = "sess-1";
const FRONT_PATH = "biz-1/sess-1/front.jpg";
const OLD = new Date(Date.now() - 5 * 60 * 1000).toISOString();
const NOW = new Date().toISOString();

function makeJob(overrides: Record<string, unknown> = {}) {
  return {
    id: "job-1",
    business_id: BUSINESS_ID,
    job_type: SCAN_JOB_TYPE,
    status: "queued",
    attempts: 0,
    max_attempts: 3,
    last_error: null,
    payload: {
      scanItemId: "item-1",
      sessionId: SESSION_ID,
      frontImagePath: FRONT_PATH,
      backImagePath: null,
      gameHint: null,
    },
    run_after: OLD,
    created_at: OLD,
    updated_at: OLD,
    ...overrides,
  };
}

function makeFake(
  options: {
    jobs?: Array<Record<string, unknown>>;
    items?: Array<Record<string, unknown>>;
    withFile?: boolean;
  } = {}
) {
  return createFakeSupabase({
    tables: {
      background_jobs: options.jobs ?? [makeJob()],
      scan_items: options.items ?? [
        {
          id: "item-1",
          business_id: BUSINESS_ID,
          session_id: SESSION_ID,
          status: "queued",
          created_at: NOW,
          updated_at: NOW,
        },
      ],
    },
    storedFiles:
      options.withFile === false
        ? {}
        : { [FRONT_PATH]: { bytes: new Uint8Array([1, 2, 3]), contentType: "image/jpeg" } },
  });
}

function run(fake: FakeSupabase, concurrency = 2) {
  return processQueuedScanJobs(fake.client, {
    businessId: BUSINESS_ID,
    limit: 5,
    concurrency,
  });
}

beforeEach(() => {
  mocks.pipeline.mockReset();
  mocks.persist.mockReset();
  mocks.recompute.mockReset();
  mocks.pipeline.mockResolvedValue({ status: "matched" });
  mocks.persist.mockResolvedValue(undefined);
  mocks.recompute.mockResolvedValue(undefined);
});

describe("Background scan job claiming and recovery", () => {
  it("claims a queued job, runs recognition, and marks it completed", async () => {
    const fake = makeFake();
    const result = await run(fake);

    expect(result).toEqual({ processed: 1, failed: 0, remaining: 0 });
    expect(mocks.pipeline).toHaveBeenCalledTimes(1);
    expect(mocks.persist).toHaveBeenCalledTimes(1);
    expect(fake.tables.background_jobs[0]).toMatchObject({
      status: "completed",
      attempts: 1,
      last_error: null,
    });
    expect(fake.tables.scan_items[0].status).toBe("processing");
  });

  it("does not process the same queued job twice under concurrent workers", async () => {
    const fake = makeFake();
    mocks.pipeline.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { status: "matched" };
    });

    const [first, second] = await Promise.all([
      run(fake, 3),
      run(fake, 3),
    ]);

    expect(first.processed + second.processed).toBe(1);
    expect(mocks.pipeline).toHaveBeenCalledTimes(1);
    expect(fake.tables.background_jobs[0]).toMatchObject({
      status: "completed",
      attempts: 1,
    });
  });

  it("recovers an abandoned running job and processes it on the same pass", async () => {
    const fake = makeFake({
      jobs: [makeJob({ status: "running", attempts: 1, updated_at: OLD })],
    });

    const result = await run(fake);

    expect(result).toEqual({ processed: 1, failed: 0, remaining: 0 });
    expect(mocks.pipeline).toHaveBeenCalledTimes(1);
    expect(fake.tables.background_jobs[0]).toMatchObject({
      status: "completed",
      attempts: 2,
      last_error: null,
    });
  });

  it("fails the card when an abandoned job has no attempts left", async () => {
    const fake = makeFake({
      jobs: [makeJob({ status: "running", attempts: 3, max_attempts: 3, updated_at: OLD })],
      items: [
        {
          id: "item-1",
          business_id: BUSINESS_ID,
          session_id: SESSION_ID,
          status: "processing",
          created_at: NOW,
          updated_at: NOW,
        },
      ],
    });

    const result = await run(fake);

    expect(result).toEqual({ processed: 0, failed: 0, remaining: 0 });
    expect(mocks.pipeline).not.toHaveBeenCalled();
    expect(fake.tables.background_jobs[0]).toMatchObject({
      status: "failed",
      attempts: 3,
      last_error: "Scan job exceeded attempts after interruption",
    });
    expect(fake.tables.scan_items[0]).toMatchObject({
      status: "failed",
      error_message: "Scan job exceeded attempts after interruption",
      review_reason: "Scan job exceeded attempts after interruption",
    });
    expect(mocks.recompute).toHaveBeenCalledWith(fake.client, SESSION_ID);
  });

  it("requeues a failed attempt with backoff before the last attempt", async () => {
    const fake = makeFake({ withFile: false });
    const before = Date.now();

    const result = await run(fake);

    expect(result).toEqual({ processed: 0, failed: 1, remaining: 1 });
    expect(mocks.pipeline).not.toHaveBeenCalled();
    const job = fake.tables.background_jobs[0];
    expect(job.status).toBe("queued");
    expect(job.attempts).toBe(1);
    expect(String(job.last_error)).toContain("Object not found");
    expect(Date.parse(String(job.run_after))).toBeGreaterThan(before);
    expect(fake.tables.scan_items[0].status).toBe("processing");
    expect(mocks.recompute).not.toHaveBeenCalled();
  });

  it("marks the job and card failed after the last failed attempt", async () => {
    const fake = makeFake({
      jobs: [makeJob({ attempts: 2, max_attempts: 3 })],
      withFile: false,
    });

    const result = await run(fake);

    expect(result).toEqual({ processed: 0, failed: 1, remaining: 0 });
    expect(fake.tables.background_jobs[0]).toMatchObject({
      status: "failed",
      attempts: 3,
    });
    expect(fake.tables.scan_items[0].status).toBe("failed");
    expect(fake.tables.scan_items[0].error_message).toContain("Object not found");
    expect(mocks.recompute).toHaveBeenCalledWith(fake.client, SESSION_ID);
  });

  it("requeues the item with gemini_quota_exhausted when a failed decision is retryable", async () => {
    const fake = makeFake();
    mocks.pipeline.mockResolvedValue({
      status: "failed",
      diagnosticReason: "gemini_quota_exhausted",
      retryable: true,
    });

    const result = await run(fake);

    expect(result).toEqual({ processed: 0, failed: 1, remaining: 1 });
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(fake.tables.background_jobs[0].status).toBe("queued");
    expect(fake.tables.scan_items[0]).toMatchObject({
      status: "queued",
      diagnostic_reason: "gemini_quota_exhausted",
      error_message: "gemini_quota_exhausted",
    });
  });
});
