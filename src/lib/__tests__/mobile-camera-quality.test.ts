import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  evaluateRgbaFrameQuality,
  MIN_EFFECTIVE_CARD_SHORT_EDGE,
} from "@/lib/scanning/client-image";
import {
  applyOptimalCameraSettings,
  buildRearCameraConstraints,
  readCameraCapabilities,
  summarizeCameraCapabilities,
  upgradeLowResolutionTrack,
} from "@/lib/scanning/mobile-camera";
import { preprocessCardImageForRecognition } from "@/lib/scanning/image-preprocess";

function makeCardFrame(opts: {
  cardX: number;
  cardY: number;
  cardW: number;
  cardH: number;
  cutOff?: boolean;
}) {
  const w = 160;
  const h = 213;
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      buf[i] = 130;
      buf[i + 1] = 130;
      buf[i + 2] = 130;
      buf[i + 3] = 255;
    }
  }
  const x0 = opts.cutOff ? 0 : opts.cardX;
  const y0 = opts.cardY;
  const x1 = opts.cutOff ? opts.cardW : opts.cardX + opts.cardW;
  const y1 = opts.cardY + opts.cardH;
  for (let y = Math.max(0, y0); y < Math.min(h, y1); y += 1) {
    for (let x = Math.max(0, x0); x < Math.min(w, x1); x += 1) {
      const dark = (Math.floor(x / 3) + Math.floor(y / 3)) % 2 === 0;
      const v = dark ? 35 : 220;
      const idx = (y * w + x) * 4;
      buf[idx] = v;
      buf[idx + 1] = v;
      buf[idx + 2] = v;
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

describe("Mobile camera capability selection", () => {
  it("requests the rear camera at high resolution before lower fallbacks", () => {
    const tiers = buildRearCameraConstraints();
    expect(tiers.length).toBeGreaterThanOrEqual(4);
    const first = tiers[0].video as MediaTrackConstraints;
    expect(first.facingMode).toEqual({ exact: "environment" });
    expect((first.width as { ideal: number }).ideal).toBeGreaterThanOrEqual(3840);
    expect(tiers[tiers.length - 1].audio).toBe(false);
  });

  it("prefers 4:3 high-resolution stream tiers for the portrait card viewfinder", () => {
    const tiers = buildRearCameraConstraints();
    const first = tiers[0].video as MediaTrackConstraints;
    const firstWidth = (first.width as { ideal: number }).ideal;
    const firstHeight = (first.height as { ideal: number }).ideal;
    expect(firstWidth).toBeGreaterThanOrEqual(3840);
    expect(firstHeight).toBeGreaterThanOrEqual(2880);
    expect(firstWidth / firstHeight).toBeCloseTo(4 / 3, 2);
    expect((first.aspectRatio as { ideal: number }).ideal).toBeCloseTo(4 / 3, 2);

    const second = tiers[1].video as MediaTrackConstraints;
    expect((second.width as { ideal: number }).ideal).toBeGreaterThanOrEqual(2560);
    expect((second.height as { ideal: number }).ideal).toBeGreaterThanOrEqual(1920);
    expect(second.facingMode).toEqual({ exact: "environment" });
  });

  it("upgrades a low-resolution live stream up to the camera capability cap", async () => {
    const applied: MediaTrackConstraints[] = [];
    const track = {
      getSettings: () => ({ width: 1280, height: 720 }),
      getCapabilities: () => ({
        width: { max: 4032 },
        height: { max: 3024 },
      }),
      applyConstraints: async (c: MediaTrackConstraints) => {
        applied.push(c);
      },
    };
    await upgradeLowResolutionTrack(track, readCameraCapabilities(track));
    expect(applied.length).toBe(1);
    expect((applied[0].width as { ideal: number }).ideal).toBe(4032);
    expect((applied[0].height as { ideal: number }).ideal).toBe(3024);
  });

  it("upgrades a low-resolution stream even when the browser hides capability maximums", async () => {
    const applied: MediaTrackConstraints[] = [];
    const track = {
      getSettings: () => ({ width: 1280, height: 720 }),
      getCapabilities: () => ({}),
      applyConstraints: async (c: MediaTrackConstraints) => {
        applied.push(c);
      },
    };
    await upgradeLowResolutionTrack(track, readCameraCapabilities(track));
    expect(applied.length).toBe(1);
    expect((applied[0].width as { ideal: number }).ideal).toBeGreaterThanOrEqual(
      2560
    );
    expect((applied[0].height as { ideal: number }).ideal).toBeGreaterThanOrEqual(
      1920
    );
  });

  it("keeps an already high-resolution stream unchanged", async () => {
    const applied: MediaTrackConstraints[] = [];
    const track = {
      getSettings: () => ({ width: 2560, height: 1920 }),
      getCapabilities: () => ({
        width: { max: 4032 },
        height: { max: 3024 },
      }),
      applyConstraints: async (c: MediaTrackConstraints) => {
        applied.push(c);
      },
    };
    await upgradeLowResolutionTrack(track, readCameraCapabilities(track));
    expect(applied).toEqual([]);
  });

  it("enables only supported focus, exposure and white-balance controls", async () => {
    const applied: Array<Record<string, unknown>> = [];
    const track = {
      getCapabilities: () => ({
        focusMode: ["continuous", "single-shot"],
        exposureMode: ["continuous"],
        whiteBalanceMode: ["continuous"],
        torch: true,
        zoom: { min: 1, max: 4 },
      }),
      getSettings: () => ({ width: 3840, height: 2160, facingMode: "environment" }),
      applyConstraints: async (c: MediaTrackConstraints) => {
        applied.push({ advanced: c.advanced });
      },
    };
    const caps = readCameraCapabilities(track);
    const names = await applyOptimalCameraSettings(track, caps);
    expect(names).toContain("focusMode");
    expect(names).toContain("exposureMode");
    expect(names).toContain("whiteBalanceMode");
    expect(names).toContain("zoom");
    expect(applied.length).toBeGreaterThan(0);

    const summary = summarizeCameraCapabilities(track, caps, names, 4032, 3024);
    expect(summary.rearCamera).toBe(true);
    expect(summary.continuousFocus).toBe(true);
    expect(summary.exposureControl).toBe(true);
    expect(summary.whiteBalanceControl).toBe(true);
    expect(summary.torch).toBe(true);
    expect(summary.maxPhotoWidth).toBe(4032);
    expect(summary.maxPhotoHeight).toBe(3024);
  });

  it("ignores controls the browser does not report", async () => {
    const calls: unknown[] = [];
    const track = {
      getCapabilities: () => ({}),
      applyConstraints: async (c: MediaTrackConstraints) => {
        calls.push(c);
      },
    };
    const names = await applyOptimalCameraSettings(track, {});
    expect(names).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe("Client capture quality validation", () => {
  it("measures effective card resolution in capture pixels", () => {
    const frame = makeCardFrame({ cardX: 40, cardY: 40, cardW: 80, cardH: 120 });
    const report = evaluateRgbaFrameQuality({
      rgba: frame,
      sampleWidth: 160,
      sampleHeight: 213,
      captureWidth: 2880,
      captureHeight: 3840,
    });
    expect(report.ok).toBe(true);
    // 80/160 of 2880px = 1440px card width
    expect(report.effectiveCardShortEdge).toBeGreaterThanOrEqual(1200);
    expect(report.cardCutOff).toBe(false);
  });

  it("rejects a card that touches the frame edge when background is visible", () => {
    const frame = makeCardFrame({
      cardX: 0,
      cardY: 20,
      cardW: 100,
      cardH: 160,
      cutOff: true,
    });
    const report = evaluateRgbaFrameQuality({
      rgba: frame,
      sampleWidth: 160,
      sampleHeight: 213,
      captureWidth: 3840,
      captureHeight: 2160,
    });
    expect(report.cardCutOff).toBe(true);
    expect(report.ok).toBe(false);
    expect(report.issue).toBe("card_cut_off");
    expect(report.userMessage.toLowerCase()).toContain("entire card");
  });

  it("rejects a card with enough frame area but too few real card pixels", () => {
    const frame = makeCardFrame({ cardX: 50, cardY: 55, cardW: 58, cardH: 102 });
    const report = evaluateRgbaFrameQuality({
      rgba: frame,
      sampleWidth: 160,
      sampleHeight: 213,
      captureWidth: 840,
      captureHeight: 1120,
    });
    expect(report.cardCoverage).toBeGreaterThanOrEqual(0.16);
    expect(report.effectiveCardShortEdge).toBeLessThan(
      MIN_EFFECTIVE_CARD_SHORT_EDGE
    );
    expect(report.ok).toBe(false);
    expect(report.issue).toBe("low_card_resolution");
  });
});

describe("Server preprocessing orientation and perspective", () => {
  it("keeps an upright portrait card in a landscape phone frame unrotated", async () => {
    const svg = `<svg width="1600" height="1200" xmlns="http://www.w3.org/2000/svg">
      <rect width="1600" height="1200" fill="#d9dde3"/>
      <rect x="500" y="150" width="600" height="900" fill="#f8fafc" stroke="#111827" stroke-width="10"/>
      <rect x="560" y="220" width="480" height="420" fill="#2563eb"/>
      <text x="560" y="990" font-size="44" fill="#111827">025/165 EN</text>
    </svg>`;
    const input = await sharp(Buffer.from(svg)).jpeg({ quality: 95 }).toBuffer();
    const before = Date.now();
    const processed = await preprocessCardImageForRecognition(input);
    const elapsed = Date.now() - before;
    expect(processed.quality.wasRotatedUpright).toBe(false);
    expect(processed.diagnostics.originalWidth).toBe(1600);
    expect(processed.diagnostics.originalHeight).toBe(1200);
    expect(processed.diagnostics.processedWidth).toBe(1600);
    expect(processed.diagnostics.processedHeight).toBe(1200);
    expect(processed.diagnostics.boundaryDetected).toBe(true);
    expect(processed.diagnostics.perspectiveCorrected).toBe(false);
    expect(processed.diagnostics.effectiveCardShortEdge).toBeGreaterThan(300);
    expect(elapsed).toBeLessThan(5000);
  });

  it("does not auto-warp a skewed handheld card when the opt-in flag is unset", async () => {
    const previousFlag = process.env.ENABLE_AUTO_PERSPECTIVE_WARP;
    delete process.env.ENABLE_AUTO_PERSPECTIVE_WARP;
    try {
      const svg = `<svg width="1600" height="1200" xmlns="http://www.w3.org/2000/svg">
        <rect width="1600" height="1200" fill="#d9dde3"/>
        <polygon points="560,160 1040,160 1140,1040 460,1040" fill="#f8fafc" stroke="#111827" stroke-width="10"/>
        <rect x="590" y="240" width="420" height="380" fill="#2563eb"/>
        <text x="580" y="990" font-size="44" fill="#111827">025/165 EN</text>
      </svg>`;
      const input = await sharp(Buffer.from(svg)).jpeg({ quality: 95 }).toBuffer();
      const processed = await preprocessCardImageForRecognition(input);
      const originalHash = createHash("sha256").update(input).digest("hex");

      // Quad metrics stay available for diagnostics, but the full frame is sent.
      expect(processed.diagnostics.boundaryDetected).toBe(true);
      expect(processed.diagnostics.perspectiveSkew).toBeGreaterThanOrEqual(0.055);
      expect(processed.diagnostics.perspectiveCorrected).toBe(false);
      expect(processed.quality.wasRotatedUpright).toBe(false);
      expect(processed.diagnostics.processedWidth).toBe(1600);
      expect(processed.diagnostics.processedHeight).toBe(1200);
      expect(processed.diagnostics.originalSha256).toBe(originalHash);
      const meta = await sharp(processed.recognitionBuffer).metadata();
      expect(meta.width).toBe(1600);
      expect(meta.height).toBe(1200);
    } finally {
      if (previousFlag === undefined) {
        delete process.env.ENABLE_AUTO_PERSPECTIVE_WARP;
      } else {
        process.env.ENABLE_AUTO_PERSPECTIVE_WARP = previousFlag;
      }
    }
  });

  it("perspective-corrects a skewed card when ENABLE_AUTO_PERSPECTIVE_WARP=true", async () => {
    const previousFlag = process.env.ENABLE_AUTO_PERSPECTIVE_WARP;
    process.env.ENABLE_AUTO_PERSPECTIVE_WARP = "true";
    try {
      const svg = `<svg width="1600" height="1200" xmlns="http://www.w3.org/2000/svg">
        <rect width="1600" height="1200" fill="#d9dde3"/>
        <polygon points="560,160 1040,160 1140,1040 460,1040" fill="#f8fafc" stroke="#111827" stroke-width="10"/>
        <rect x="590" y="240" width="420" height="380" fill="#2563eb"/>
        <text x="580" y="990" font-size="44" fill="#111827">025/165 EN</text>
      </svg>`;
      const input = await sharp(Buffer.from(svg)).jpeg({ quality: 95 }).toBuffer();
      const processed = await preprocessCardImageForRecognition(input);
      const originalHash = createHash("sha256").update(input).digest("hex");
      expect(processed.diagnostics.perspectiveCorrected).toBe(true);
      expect(processed.diagnostics.perspectiveSkew).toBeGreaterThanOrEqual(0.055);
      expect(processed.diagnostics.boundaryDetected).toBe(true);
      expect(processed.quality.wasRotatedUpright).toBe(false);
      expect(processed.diagnostics.processedHeight).toBeGreaterThan(
        processed.diagnostics.processedWidth
      );
      expect(processed.diagnostics.originalSha256).toBe(originalHash);
      expect(processed.diagnostics.originalWidth).toBe(1600);
      expect(processed.diagnostics.originalHeight).toBe(1200);
      const meta = await sharp(processed.recognitionBuffer).metadata();
      expect(meta.format).toBe("jpeg");
      expect(meta.width).toBe(processed.diagnostics.processedWidth);
    } finally {
      if (previousFlag === undefined) {
        delete process.env.ENABLE_AUTO_PERSPECTIVE_WARP;
      } else {
        process.env.ENABLE_AUTO_PERSPECTIVE_WARP = previousFlag;
      }
    }
  });

  it("does not rotate a landscape photo when the card trim box is absent", async () => {
    const svg = `<svg width="1600" height="1200" xmlns="http://www.w3.org/2000/svg">
      <rect width="1600" height="1200" fill="#808080"/>
      <rect x="1540" y="0" width="60" height="60" fill="#334155"/>
      <rect x="0" y="1140" width="60" height="60" fill="#334155"/>
      <rect x="1540" y="1140" width="60" height="60" fill="#334155"/>
      <rect x="500" y="150" width="600" height="900" fill="#f8fafc" stroke="#111827" stroke-width="10"/>
      <rect x="560" y="220" width="480" height="420" fill="#2563eb"/>
    </svg>`;
    const input = await sharp(Buffer.from(svg)).jpeg({ quality: 95 }).toBuffer();
    const processed = await preprocessCardImageForRecognition(input);
    expect(processed.quality.wasRotatedUpright).toBe(false);
    expect(processed.diagnostics.processedWidth).toBe(1600);
    expect(processed.diagnostics.processedHeight).toBe(1200);
  });
});
