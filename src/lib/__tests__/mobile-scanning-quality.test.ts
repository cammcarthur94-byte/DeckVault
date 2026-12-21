import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  evaluateRgbaFrameQuality,
  hammingDistanceHex,
  RECOGNITION_JPEG_QUALITY,
  RECOGNITION_MAX_DIMENSION,
} from "@/lib/scanning/client-image";
import { preprocessCardImageForRecognition } from "@/lib/scanning/image-preprocess";

function makeSolidRgba(w: number, h: number, r: number, g: number, b: number) {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    buf[i * 4] = r;
    buf[i * 4 + 1] = g;
    buf[i * 4 + 2] = b;
    buf[i * 4 + 3] = 255;
  }
  return buf;
}

function makeSharpCheckerRgba(w: number, h: number) {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dark = (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0;
      const v = dark ? 75 : 185;
      const idx = (y * w + x) * 4;
      buf[idx] = v;
      buf[idx + 1] = v;
      buf[idx + 2] = v;
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

describe("Critical Mobile Scanning Image Quality & Diagnostics", () => {
  it("enforces high-resolution recognition defaults (2048px, 0.92 JPEG)", () => {
    expect(RECOGNITION_MAX_DIMENSION).toBe(2048);
    expect(RECOGNITION_JPEG_QUALITY).toBeGreaterThanOrEqual(0.9);
  });

  it("rejects low-resolution, too-dark, glared, and blurry frames with clear user guidance", () => {
    const sharpSample = makeSharpCheckerRgba(160, 213);

    const lowRes = evaluateRgbaFrameQuality({
      rgba: sharpSample,
      sampleWidth: 160,
      sampleHeight: 213,
      captureWidth: 480,
      captureHeight: 640,
    });
    expect(lowRes.ok).toBe(false);
    expect(lowRes.issue).toBe("low_resolution");
    expect(lowRes.userMessage.toLowerCase()).toContain("closer");

    const dark = evaluateRgbaFrameQuality({
      rgba: makeSolidRgba(160, 213, 18, 18, 20),
      sampleWidth: 160,
      sampleHeight: 213,
      captureWidth: 1440,
      captureHeight: 1920,
    });
    expect(dark.ok).toBe(false);
    expect(dark.issue).toBe("too_dark");

    // Glared frame: moderate background with >25% blown-out white pixels in center
    const glareBuf = makeSharpCheckerRgba(160, 213);
    for (let y = 30; y < 140; y += 1) {
      for (let x = 25; x < 135; x += 1) {
        const idx = (y * 160 + x) * 4;
        glareBuf[idx] = 255;
        glareBuf[idx + 1] = 255;
        glareBuf[idx + 2] = 255;
      }
    }
    const glared = evaluateRgbaFrameQuality({
      rgba: glareBuf,
      sampleWidth: 160,
      sampleHeight: 213,
      captureWidth: 1440,
      captureHeight: 1920,
    });
    expect(glared.ok).toBe(false);
    expect(glared.issue).toBe("glare");
    expect(glared.userMessage.toLowerCase()).toContain("glare");

    const blurry = evaluateRgbaFrameQuality({
      rgba: makeSolidRgba(160, 213, 128, 128, 128),
      sampleWidth: 160,
      sampleHeight: 213,
      captureWidth: 1440,
      captureHeight: 1920,
    });
    expect(blurry.ok).toBe(false);
    expect(blurry.issue).toBe("blurry");
    expect(blurry.userMessage.toLowerCase()).toContain("steady");

    const good = evaluateRgbaFrameQuality({
      rgba: sharpSample,
      sampleWidth: 160,
      sampleHeight: 213,
      captureWidth: 1440,
      captureHeight: 1920,
    });
    expect(good.ok).toBe(true);
    expect(good.issue).toBeNull();
  });

  it("computes accurate perceptual dHash Hamming distance for steady vs changed cards", () => {
    expect(hammingDistanceHex("0f0f0f0f0f0f0f0f", "0f0f0f0f0f0f0f0f")).toBe(0);
    expect(hammingDistanceHex("0f0f0f0f0f0f0f0f", "0f0f0f0f0f0f0f0e")).toBe(1);
    expect(hammingDistanceHex("0000000000000000", "ffffffffffffffff")).toBe(64);
  });

  it("preserves high-resolution dimensions up to 2048px and records preprocessing diagnostics", async () => {
    // Generate a 1400x1960 portrait card image (higher than old 1400px cap)
    const rawBuf = await sharp({
      create: {
        width: 1400,
        height: 1960,
        channels: 3,
        background: { r: 90, g: 110, b: 140 },
      },
    })
      .jpeg({ quality: 92 })
      .toBuffer();

    const processed = await preprocessCardImageForRecognition(rawBuf);
    expect(processed.diagnostics.originalWidth).toBe(1400);
    expect(processed.diagnostics.originalHeight).toBe(1960);
    expect(processed.diagnostics.processedHeight).toBe(1960);
    expect(processed.diagnostics.jpegQuality).toBe(92);
    expect(processed.headerCropBase64).toBeTruthy();
    expect(processed.footerCropBase64).toBeTruthy();
    expect(processed.midRightSymbolCropBase64).toBeTruthy();
  });
});
