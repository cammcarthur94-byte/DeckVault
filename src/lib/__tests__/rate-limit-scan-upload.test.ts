import { afterEach, describe, expect, it } from "vitest";
import { getRateLimitConfig } from "@/lib/rate-limit";

const ORIGINAL_ENV = process.env.RATE_LIMIT_SCAN_UPLOADS_PER_MINUTE;

afterEach(() => {
  if (ORIGINAL_ENV === undefined) {
    delete process.env.RATE_LIMIT_SCAN_UPLOADS_PER_MINUTE;
  } else {
    process.env.RATE_LIMIT_SCAN_UPLOADS_PER_MINUTE = ORIGINAL_ENV;
  }
});

describe("scan_upload rate limit headroom", () => {
  it("defaults to 60 per minute so auto-capture leaves room for manual captures and retries", () => {
    delete process.env.RATE_LIMIT_SCAN_UPLOADS_PER_MINUTE;
    const config = getRateLimitConfig("scan_upload");
    expect(config.limit).toBe(60);
    expect(config.windowSeconds).toBe(60);
    // Auto-capture min gap (2200ms) is about 27/min.
    expect(config.limit).toBeGreaterThan(27 * 2 - 1);
  });

  it("still honors the environment variable override", () => {
    process.env.RATE_LIMIT_SCAN_UPLOADS_PER_MINUTE = "90";
    expect(getRateLimitConfig("scan_upload").limit).toBe(90);

    process.env.RATE_LIMIT_SCAN_UPLOADS_PER_MINUTE = "12";
    expect(getRateLimitConfig("scan_upload").limit).toBe(12);
  });
});
