import { afterEach, describe, expect, it } from "vitest";
import { getMobileQrSetup, validateMobileAppUrl } from "@/lib/config/env";
import { getSafeNextPath } from "@/lib/auth/redirect";
import {
  getSessionReadBlock,
  getSessionUploadBlock,
  isStaleProcessing,
  shouldReprocessUpload,
  SCAN_SESSION_IDLE_TTL_MS,
} from "@/lib/scanning/session-policy";
import { buildMobileScanQr } from "@/lib/scanning/mobile-qr";

const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;
const originalMobileAppUrl = process.env.NEXT_PUBLIC_MOBILE_APP_URL;

afterEach(() => {
  if (originalAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
  else process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;
  if (originalMobileAppUrl === undefined) delete process.env.NEXT_PUBLIC_MOBILE_APP_URL;
  else process.env.NEXT_PUBLIC_MOBILE_APP_URL = originalMobileAppUrl;
});

describe("Phase 1: Mobile QR origin validation", () => {
  it("accepts a public HTTPS URL", () => {
    expect(validateMobileAppUrl("https://scan.deckledger.example")).toBeNull();
  });

  it("rejects localhost, private addresses, and plain HTTP", () => {
    expect(validateMobileAppUrl("http://localhost:3000")).toContain("https://");
    expect(validateMobileAppUrl("https://192.168.1.20")).toContain("private");
    expect(validateMobileAppUrl("https://10.0.0.5")).toContain("private");
    expect(validateMobileAppUrl("http://scan.deckledger.example")).toContain(
      "https://"
    );
  });

  it("returns a clear QR error instead of generating a localhost QR", async () => {
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    const qr = await buildMobileScanQr({
      qr_token: "abc123",
      status: "active",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    expect(qr.qrDataUrl).toBeNull();
    expect(qr.mobileUrl).toBeNull();
    expect(qr.qrError).toBeTruthy();
    expect(qr.qrStatus).toBe("configuration_required");
    expect(qr.qrGuidance.length).toBeGreaterThan(0);
  });

  it("reports configuration guidance for localhost without fabricating an HTTPS origin", () => {
    delete process.env.NEXT_PUBLIC_MOBILE_APP_URL;
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    const setup = getMobileQrSetup();
    expect(setup.ready).toBe(false);
    expect(setup.origin).toBeNull();
    expect(setup.source).toBe("NEXT_PUBLIC_APP_URL");
    expect(setup.error).toContain("https://");
    expect(setup.guidance.some((line) => line.includes("NEXT_PUBLIC_MOBILE_APP_URL"))).toBe(true);
    expect(setup.guidance.some((line) => line.includes("Supabase"))).toBe(true);
  });

  it("uses a valid public HTTPS mobile override before the base app URL", async () => {
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    process.env.NEXT_PUBLIC_MOBILE_APP_URL = "https://tunnel.deckledger.example/";
    const qr = await buildMobileScanQr({
      qr_token: "abc123",
      status: "active",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    expect(qr.qrStatus).toBe("ready");
    expect(qr.mobileUrl).toBe("https://tunnel.deckledger.example/scan/abc123");
    expect(qr.qrError).toBeNull();
  });

  it("rejects a plain HTTP mobile override instead of using it", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://scan.deckledger.example";
    process.env.NEXT_PUBLIC_MOBILE_APP_URL = "http://tunnel.deckledger.example";
    const setup = getMobileQrSetup();
    expect(setup.ready).toBe(false);
    expect(setup.source).toBe("NEXT_PUBLIC_MOBILE_APP_URL");
    expect(setup.error).toContain("NEXT_PUBLIC_MOBILE_APP_URL");
  });

  it("marks completed or expired sessions as unavailable instead of rendering a QR", async () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://scan.deckledger.example";
    const qr = await buildMobileScanQr({
      qr_token: "abc123",
      status: "completed",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    expect(qr.qrStatus).toBe("session_unavailable");
    expect(qr.qrDataUrl).toBeNull();
  });

  it("keeps only safe same-origin post-login redirect paths", () => {
    expect(getSafeNextPath("/scan/abc123")).toBe("/scan/abc123");
    expect(getSafeNextPath("//evil.example")).toBe("/dashboard");
    expect(getSafeNextPath("https://evil.example")).toBe("/dashboard");
    expect(getSafeNextPath("/\\evil.example")).toBe("/dashboard");
    expect(getSafeNextPath(null)).toBe("/dashboard");
  });

  it("builds a public scan URL and QR for an active session", async () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://scan.deckledger.example/";
    const qr = await buildMobileScanQr({
      qr_token: "abc123",
      status: "active",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    expect(qr.mobileUrl).toBe("https://scan.deckledger.example/scan/abc123");
    expect(qr.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(qr.qrError).toBeNull();
  });
});

describe("Phase 1: Session lifecycle and recovery helpers", () => {
  const now = Date.parse("2026-12-20T12:00:00.000Z");

  it("expires idle sessions", () => {
    const session = {
      status: "active",
      created_at: new Date(now - SCAN_SESSION_IDLE_TTL_MS - 1000).toISOString(),
      updated_at: new Date(now - SCAN_SESSION_IDLE_TTL_MS - 1000).toISOString(),
    };
    expect(getSessionReadBlock(session, now)?.status).toBe(410);
    expect(getSessionUploadBlock(session, now)?.status).toBe(410);
  });

  it("blocks paused, canceled, and completed sessions for uploads", () => {
    const base = {
      created_at: new Date(now).toISOString(),
      updated_at: new Date(now).toISOString(),
    };
    expect(getSessionUploadBlock({ ...base, status: "paused" }, now)?.status).toBe(409);
    expect(getSessionUploadBlock({ ...base, status: "canceled" }, now)?.status).toBe(410);
    expect(getSessionUploadBlock({ ...base, status: "completed" }, now)?.status).toBe(410);
    expect(getSessionUploadBlock({ ...base, status: "active" }, now)).toBeNull();
  });

  it("allows retry for failed or stale items but skips active and finished duplicates", () => {
    const old = new Date(now - 180_000).toISOString();
    const fresh = new Date(now - 10_000).toISOString();
    expect(shouldReprocessUpload({ status: "failed", created_at: fresh }, now)).toBe(true);
    expect(shouldReprocessUpload({ status: "processing", created_at: old }, now)).toBe(true);
    expect(shouldReprocessUpload({ status: "queued", created_at: old }, now)).toBe(true);
    expect(shouldReprocessUpload({ status: "processing", created_at: fresh }, now)).toBe(false);
    expect(shouldReprocessUpload({ status: "matched", created_at: old }, now)).toBe(false);
    expect(shouldReprocessUpload({ status: "needs_review", created_at: old }, now)).toBe(false);
    expect(shouldReprocessUpload(null, now)).toBe(false);
  });

  it("detects stale processing items for recovery", () => {
    expect(
      isStaleProcessing(
        { status: "processing", created_at: new Date(now - 180_000).toISOString() },
        now
      )
    ).toBe(true);
    expect(
      isStaleProcessing(
        { status: "processing", created_at: new Date(now - 10_000).toISOString() },
        now
      )
    ).toBe(false);
    expect(
      isStaleProcessing(
        { status: "matched", created_at: new Date(now - 180_000).toISOString() },
        now
      )
    ).toBe(false);
  });
});
