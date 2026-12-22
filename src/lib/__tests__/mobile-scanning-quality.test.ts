import { createHash } from "node:crypto";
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

  it("keeps the full uncropped card in the Gemini recognition image while using a separate analysis crop", async () => {
    // High-resolution desk photo: card occupies the center, desk margins around it.
    const svg = `<svg width="2400" height="3200" xmlns="http://www.w3.org/2000/svg">
      <rect width="2400" height="3200" fill="#e5e7eb"/>
      <rect x="420" y="420" width="1560" height="2360" rx="40" fill="#f8fafc" stroke="#111827" stroke-width="16"/>
      <rect x="520" y="560" width="1360" height="700" fill="#2563eb"/>
      <text x="540" y="3000" font-size="96" fill="#111827">199/165 EN</text>
    </svg>`;
    const input = await sharp(Buffer.from(svg)).jpeg({ quality: 95 }).toBuffer();
    const processed = await preprocessCardImageForRecognition(input);

    // The exact image sent to Gemini keeps the full frame and card borders.
    const recognitionMeta = await sharp(processed.recognitionBuffer).metadata();
    expect(recognitionMeta.format).toBe("jpeg");
    expect(processed.diagnostics.processedWidth).toBe(1536);
    expect(processed.diagnostics.processedHeight).toBe(2048);
    expect(recognitionMeta.width).toBe(processed.diagnostics.processedWidth);
    expect(recognitionMeta.height).toBe(processed.diagnostics.processedHeight);

    // Local analysis copy is trimmed tighter for artwork/foil comparison only.
    expect(processed.diagnostics.wasTrimmedForAnalysis).toBe(true);
    const analysisMeta = await sharp(processed.normalizedBuffer).metadata();
    expect(analysisMeta.width).toBeLessThan(processed.diagnostics.processedWidth);
    expect(processed.recognitionBase64).not.toBe(processed.normalizedBase64);

    // Diagnostics hashes prove the stored upload matches the original bytes and
    // the Gemini input hash matches the recognition buffer.
    const inputHash = createHash("sha256").update(input).digest("hex");
    const recognitionHash = createHash("sha256")
      .update(processed.recognitionBuffer)
      .digest("hex");
    expect(processed.diagnostics.originalSha256).toBe(inputHash);
    expect(processed.diagnostics.processedSha256).toBe(recognitionHash);
    expect(processed.diagnostics.originalSha256).not.toBe(
      processed.diagnostics.processedSha256
    );
    expect(processed.diagnostics.jpegQuality).toBe(92);
  });

  it("never crops card edges from the recognition image when a white card sits on a white desk", async () => {
    const svg = `<svg width="1200" height="1600" xmlns="http://www.w3.org/2000/svg">
      <rect width="1200" height="1600" fill="#ffffff"/>
      <rect x="120" y="120" width="960" height="1360" fill="#f7f7f7" stroke="#ffffff" stroke-width="4"/>
      <rect x="170" y="170" width="860" height="620" fill="#334155"/>
      <text x="170" y="1420" font-size="48" fill="#111827">025/165 EN</text>
    </svg>`;
    const input = await sharp(Buffer.from(svg)).jpeg({ quality: 95 }).toBuffer();
    const processed = await preprocessCardImageForRecognition(input);

    const recognitionMeta = await sharp(processed.recognitionBuffer).metadata();
    expect(recognitionMeta.width).toBe(1200);
    expect(recognitionMeta.height).toBe(1600);
  });

  it("rejects a capture where the card is too small or mostly out of frame", () => {
    const buf = makeSolidRgba(160, 213, 130, 130, 130);
    // Small sharp checker card in the center (about 3% of the frame area).
    for (let y = 88; y < 124; y += 1) {
      for (let x = 66; x < 94; x += 1) {
        const dark = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0;
        const v = dark ? 30 : 230;
        const idx = (y * 160 + x) * 4;
        buf[idx] = v;
        buf[idx + 1] = v;
        buf[idx + 2] = v;
        buf[idx + 3] = 255;
      }
    }
    const tooFar = evaluateRgbaFrameQuality({
      rgba: buf,
      sampleWidth: 160,
      sampleHeight: 213,
      captureWidth: 1440,
      captureHeight: 1920,
    });
    expect(tooFar.ok).toBe(false);
    expect(tooFar.issue).toBe("too_far");
    expect(tooFar.cardCoverage).toBeLessThan(0.16);
    expect(tooFar.userMessage).toContain("Move closer to the card.");
  });

  it("uses the required actionable capture messages", () => {
    const sharpSample = makeSharpCheckerRgba(160, 213);
    const lowRes = evaluateRgbaFrameQuality({
      rgba: sharpSample,
      sampleWidth: 160,
      sampleHeight: 213,
      captureWidth: 480,
      captureHeight: 640,
    });
    expect(lowRes.userMessage).toContain("Move closer to the card.");
    expect(lowRes.userMessage).toContain("Keep the entire card visible");

    const blurry = evaluateRgbaFrameQuality({
      rgba: makeSolidRgba(160, 213, 128, 128, 128),
      sampleWidth: 160,
      sampleHeight: 213,
      captureWidth: 1440,
      captureHeight: 1920,
    });
    expect(blurry.userMessage).toContain("Hold your phone steady.");

    const dark = evaluateRgbaFrameQuality({
      rgba: makeSolidRgba(160, 213, 18, 18, 20),
      sampleWidth: 160,
      sampleHeight: 213,
      captureWidth: 1440,
      captureHeight: 1920,
    });
    expect(dark.userMessage).toContain("Improve lighting.");
  });
});
