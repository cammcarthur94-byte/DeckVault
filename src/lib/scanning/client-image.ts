/**
 * Client-side image quality validation, batch upload compression,
 * perceptual frame stability hashing, and duplicate detection for Desktop & Mobile scanning.
 *
 * Key invariants:
 * - Desktop batch uploads are downscaled to max 1024px on the longest side and
 *   encoded as JPEG at ~84% quality. Multi-step halving keeps the bottom-left /
 *   bottom-right set code and rarity ROI crops crisp and readable.
 * - Mobile capture passes preserveOriginalIfAlreadySized so the original camera
 *   image is preserved when it fits the 15 MB limit and its longest edge is at
 *   most 2560px; larger images are downscaled to 2560px. Never upscales.
 * - Never upscales low-resolution frames.
 * - Evaluates resolution, sharpness, glare, and exposure BEFORE upload.
 */

export interface OptimizedCardImage {
  file: File;
  fingerprint: string;
  originalBytes: number;
  optimizedBytes: number;
  originalWidth?: number;
  originalHeight?: number;
  outputWidth?: number;
  outputHeight?: number;
  wasCompressed: boolean;
}

export type CaptureQualityIssue =
  | "low_resolution"
  | "blurry"
  | "glare"
  | "too_dark"
  | "overexposed"
  | "too_far"
  | "card_cut_off"
  | "low_card_resolution";

export interface ClientImageQualityReport {
  ok: boolean;
  width: number;
  height: number;
  sharpness: number;
  glareRatio: number;
  meanBrightness: number;
  /** Estimated card bounding-box area as a fraction of the frame (0..1). */
  cardCoverage: number;
  /** Estimated short edge of the card itself in real capture pixels. */
  effectiveCardShortEdge: number;
  /** True when the detected card touches the frame edge and may be cut off. */
  cardCutOff: boolean;
  issue: CaptureQualityIssue | null;
  userMessage: string;
}

/** Minimum estimated card short edge for reliable collector-number OCR. */
export const MIN_EFFECTIVE_CARD_SHORT_EDGE = 320;

export const RECOGNITION_MAX_DIMENSION = 2048;
export const RECOGNITION_JPEG_QUALITY = 0.92;
/** Mobile upload cap: longest edge in pixels for preserved/resized photos. */
export const MOBILE_UPLOAD_MAX_DIMENSION = 2560;
/** Desktop batch upload target: max longest side in pixels. */
export const BATCH_UPLOAD_MAX_DIMENSION = 1024;
/** Desktop batch upload JPEG quality (within the required 80-85% range). */
export const BATCH_UPLOAD_JPEG_QUALITY = 0.84;
export const CAPTURE_JPEG_QUALITY = 0.95;
export const MIN_ACCEPTABLE_SHORT_EDGE = 540;
export const MIN_ACCEPTABLE_LONG_EDGE = 760;
/** Matches the server upload limit (MAX_SCAN_UPLOAD_BYTES = 15 MB). */
export const MAX_ORIGINAL_UPLOAD_BYTES = 15 * 1024 * 1024;
const ACCEPTED_UPLOAD_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

export async function computeBlobFingerprint(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const hashBuf = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  const view = new Uint8Array(buffer);
  let h = 2166136261;
  const step = Math.max(1, Math.floor(view.length / 2048));
  for (let i = 0; i < view.length; i += step) {
    h ^= view[i];
    h = Math.imul(h, 16777619);
  }
  return `${view.length}-${(h >>> 0).toString(16)}`;
}

/**
 * Pure deterministic frame quality evaluator operating on raw RGBA pixels
 * from a downsampled analysis buffer (e.g. 160x213) plus the true full capture dimensions.
 */
export function evaluateRgbaFrameQuality(input: {
  rgba: Uint8ClampedArray | Uint8Array;
  sampleWidth: number;
  sampleHeight: number;
  captureWidth: number;
  captureHeight: number;
}): ClientImageQualityReport {
  const { rgba, sampleWidth: w, sampleHeight: h, captureWidth, captureHeight } = input;
  const shortEdge = Math.min(captureWidth, captureHeight);
  const longEdge = Math.max(captureWidth, captureHeight);

  // Measure brightness & glare on the central card region (10% margin)
  const x0 = Math.floor(w * 0.1);
  const x1 = Math.max(x0 + 2, Math.floor(w * 0.9));
  const y0 = Math.floor(h * 0.1);
  const y1 = Math.max(y0 + 2, Math.floor(h * 0.9));

  const luma = new Float32Array(w * h);
  let sumBright = 0;
  let clippedBright = 0;
  let centerCount = 0;

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const yVal = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      luma[y * w + x] = yVal;
      if (x >= x0 && x < x1 && y >= y0 && y < y1) {
        sumBright += yVal;
        if (yVal >= 246) clippedBright += 1;
        centerCount += 1;
      }
    }
  }

  const meanBrightness = Number((sumBright / Math.max(1, centerCount)).toFixed(1));
  const glareRatio = Number((clippedBright / Math.max(1, centerCount)).toFixed(3));

  // Estimate card visibility from the outer background vs the foreground
  // bounding box. This catches captures where the card is too small or mostly out of frame.
  const borderW = Math.max(2, Math.floor(w * 0.05));
  let borderSum = 0;
  let borderCount = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const onBorder =
        x < borderW || x >= w - borderW || y < borderW || y >= h - borderW;
      if (!onBorder) continue;
      borderSum += luma[y * w + x];
      borderCount += 1;
    }
  }
  const backgroundLuma = borderSum / Math.max(1, borderCount);
  let fgCount = 0;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (Math.abs(luma[y * w + x] - backgroundLuma) <= 38) continue;
      fgCount += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const cardCoverage =
    fgCount === 0 || maxX < 0
      ? 0
      : Number((((maxX - minX + 1) * (maxY - minY + 1)) / (w * h)).toFixed(3));
  const boxW = fgCount === 0 || maxX < 0 ? 0 : maxX - minX + 1;
  const boxH = fgCount === 0 || maxX < 0 ? 0 : maxY - minY + 1;
  const touchesFrameEdge =
    fgCount > 0 &&
    (minX <= 1 || minY <= 1 || maxX >= w - 2 || maxY >= h - 2);
  // A card that fills almost the full frame has no visible border to compare,
  // so only flag cut-off when a background margin is detectable.
  const cardCutOff = touchesFrameEdge && cardCoverage > 0.05 && cardCoverage < 0.92;
  const effectiveCardShortEdge = Math.round(
    Math.min((boxW / w) * captureWidth, (boxH / h) * captureHeight)
  );

  // Laplacian variance on center card area (sharpness proxy)
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  for (let y = Math.max(1, y0); y < Math.min(h - 1, y1); y += 1) {
    for (let x = Math.max(1, x0); x < Math.min(w - 1, x1); x += 1) {
      const idx = y * w + x;
      const lap =
        4 * luma[idx] -
        luma[idx - 1] -
        luma[idx + 1] -
        luma[idx - w] -
        luma[idx + w];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount += 1;
    }
  }

  const meanLap = lapCount > 0 ? lapSum / lapCount : 0;
  const sharpness = Number(
    Math.max(0, lapCount > 0 ? lapSqSum / lapCount - meanLap * meanLap : 0).toFixed(1)
  );

  if (shortEdge < MIN_ACCEPTABLE_SHORT_EDGE || longEdge < MIN_ACCEPTABLE_LONG_EDGE) {
    return {
      ok: false,
      width: captureWidth,
      height: captureHeight,
      sharpness,
      glareRatio,
      meanBrightness,
      cardCoverage,
      effectiveCardShortEdge,
      cardCutOff,
      issue: "low_resolution",
      userMessage:
        "Move closer to the card. Keep the entire card visible inside the frame.",
    };
  }
  if (meanBrightness < 42) {
    return {
      ok: false,
      width: captureWidth,
      height: captureHeight,
      sharpness,
      glareRatio,
      meanBrightness,
      cardCoverage,
      effectiveCardShortEdge,
      cardCutOff,
      issue: "too_dark",
      userMessage: "Improve lighting. Move to a brighter spot.",
    };
  }
  if (meanBrightness > 235) {
    return {
      ok: false,
      width: captureWidth,
      height: captureHeight,
      sharpness,
      glareRatio,
      meanBrightness,
      cardCoverage,
      effectiveCardShortEdge,
      cardCutOff,
      issue: "overexposed",
      userMessage: "Reduce glare and direct light on the card.",
    };
  }
  if (glareRatio > 0.24) {
    return {
      ok: false,
      width: captureWidth,
      height: captureHeight,
      sharpness,
      glareRatio,
      meanBrightness,
      cardCoverage,
      effectiveCardShortEdge,
      cardCutOff,
      issue: "glare",
      userMessage: "Reduce glare by tilting the card slightly.",
    };
  }
  if (sharpness < 36) {
    return {
      ok: false,
      width: captureWidth,
      height: captureHeight,
      sharpness,
      glareRatio,
      meanBrightness,
      cardCoverage,
      effectiveCardShortEdge,
      cardCutOff,
      issue: "blurry",
      userMessage: "Hold your phone steady. Keep the card text in focus.",
    };
  }
  if (cardCoverage < 0.16) {
    return {
      ok: false,
      width: captureWidth,
      height: captureHeight,
      sharpness,
      glareRatio,
      meanBrightness,
      cardCoverage,
      effectiveCardShortEdge,
      cardCutOff,
      issue: "too_far",
      userMessage:
        "Move closer to the card. Keep the entire card visible inside the frame.",
    };
  }
  if (cardCutOff) {
    return {
      ok: false,
      width: captureWidth,
      height: captureHeight,
      sharpness,
      glareRatio,
      meanBrightness,
      cardCoverage,
      effectiveCardShortEdge,
      cardCutOff,
      issue: "card_cut_off",
      userMessage:
        "Keep the entire card inside the frame. Move back slightly so all four edges are visible.",
    };
  }
  if (effectiveCardShortEdge < MIN_EFFECTIVE_CARD_SHORT_EDGE) {
    return {
      ok: false,
      width: captureWidth,
      height: captureHeight,
      sharpness,
      glareRatio,
      meanBrightness,
      cardCoverage,
      effectiveCardShortEdge,
      cardCutOff,
      issue: "low_card_resolution",
      userMessage:
        "The card is too small in the photo. Move closer so the card fills most of the frame.",
    };
  }

  return {
    ok: true,
    width: captureWidth,
    height: captureHeight,
    sharpness,
    glareRatio,
    meanBrightness,
    cardCoverage,
    effectiveCardShortEdge,
    cardCutOff,
    issue: null,
    userMessage: "Ready to capture",
  };
}

/**
 * Evaluates quality of a live video element or full-resolution canvas using a fast
 * 160px sample canvas so it runs in <3ms without stalling the mobile camera preview.
 */
export function analyzeSourceImageQuality(
  source: HTMLVideoElement | HTMLCanvasElement | ImageBitmap,
  trueWidth: number,
  trueHeight: number
): { quality: ClientImageQualityReport; dhash: string } | null {
  if (typeof document === "undefined" || trueWidth <= 0 || trueHeight <= 0) {
    return null;
  }
  const sampleW = 160;
  const sampleH = Math.max(64, Math.round((trueHeight / trueWidth) * sampleW));
  // Reuse two tiny probe canvases instead of allocating new ones every frame.
  qualitySampleCanvas =
    qualitySampleCanvas ?? document.createElement("canvas");
  qualityHashCanvas = qualityHashCanvas ?? document.createElement("canvas");
  qualitySampleCanvas.width = sampleW;
  qualitySampleCanvas.height = sampleH;
  const sampleCanvas = qualitySampleCanvas;
  const ctx = sampleCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(source, 0, 0, sampleW, sampleH);
  const imgData = ctx.getImageData(0, 0, sampleW, sampleH);
  const quality = evaluateRgbaFrameQuality({
    rgba: imgData.data,
    sampleWidth: sampleW,
    sampleHeight: sampleH,
    captureWidth: trueWidth,
    captureHeight: trueHeight,
  });

  // Compute compact 64-bit dHash (9x8) for frame stability & stationary-card dedup
  const hashCanvas = qualityHashCanvas;
  hashCanvas.width = 9;
  hashCanvas.height = 8;
  const hctx = hashCanvas.getContext("2d", { willReadFrequently: true });
  let dhash = "";
  if (hctx) {
    hctx.drawImage(sampleCanvas, 0, 0, 9, 8);
    const hd = hctx.getImageData(0, 0, 9, 8).data;
    let bits = "";
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const iL = (y * 9 + x) * 4;
        const iR = (y * 9 + (x + 1)) * 4;
        const gL = 0.299 * hd[iL] + 0.587 * hd[iL + 1] + 0.114 * hd[iL + 2];
        const gR = 0.299 * hd[iR] + 0.587 * hd[iR + 1] + 0.114 * hd[iR + 2];
        bits += gL >= gR ? "1" : "0";
      }
    }
    for (let i = 0; i < 64; i += 4) {
      dhash += parseInt(bits.slice(i, i + 4), 2).toString(16);
    }
  }

  return { quality, dhash };
}

let qualitySampleCanvas: HTMLCanvasElement | null = null;
let qualityHashCanvas: HTMLCanvasElement | null = null;

export function hammingDistanceHex(a: string | null, b: string | null): number {
  if (!a || !b || a.length !== b.length) return 64;
  let dist = 0;
  for (let i = 0; i < a.length; i += 1) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x > 0) {
      dist += x & 1;
      x >>= 1;
    }
  }
  return dist;
}

export async function optimizeCardImageForUpload(
  file: File,
  options?: {
    preserveOriginalIfAlreadySized?: boolean;
    maxDimension?: number;
    quality?: number;
  }
): Promise<OptimizedCardImage> {
  const originalBytes = file.size;
  const fingerprint = await computeBlobFingerprint(file);
  const originalReturn: OptimizedCardImage = {
    file,
    fingerprint,
    originalBytes,
    optimizedBytes: originalBytes,
    wasCompressed: false,
  };

  if (
    typeof document === "undefined" ||
    typeof createImageBitmap === "undefined"
  ) {
    return originalReturn;
  }

  let bitmap: ImageBitmap | null = null;
  try {
    // Respect EXIF orientation on iOS/Android camera captures.
    bitmap = await createImageBitmap(file, {
      imageOrientation: "from-image",
    });
    const { width, height } = bitmap;
    const longest = Math.max(width, height);

    // Mobile capture: keep the original camera image whenever it fits the size
    // and resolution caps. Larger images fall through and are downscaled.
    if (
      options?.preserveOriginalIfAlreadySized === true &&
      ACCEPTED_UPLOAD_MIME.has(file.type) &&
      originalBytes <= MAX_ORIGINAL_UPLOAD_BYTES &&
      longest <= MOBILE_UPLOAD_MAX_DIMENSION
    ) {
      bitmap.close();
      bitmap = null;
      return {
        ...originalReturn,
        originalWidth: width,
        originalHeight: height,
        outputWidth: width,
        outputHeight: height,
      };
    }

    // Mobile captures that are over the upload size or 2560px cap are resized
    // to the mobile upload cap with a high recognition-grade quality. Desktop
    // batch uploads keep the smaller 1024px target. Never upscale.
    const mobileCapture = options?.preserveOriginalIfAlreadySized === true;
    const maxDimension =
      options?.maxDimension ??
      (mobileCapture
        ? MOBILE_UPLOAD_MAX_DIMENSION
        : BATCH_UPLOAD_MAX_DIMENSION);
    const quality =
      options?.quality ??
      (mobileCapture ? RECOGNITION_JPEG_QUALITY : BATCH_UPLOAD_JPEG_QUALITY);
    const scale = longest > maxDimension ? maxDimension / longest : 1;
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    // Multi-step halving before the final draw reduces aliasing so small set
    // codes, collector numbers, and rarity symbols in the bottom corners stay crisp.
    let source: CanvasImageSource = bitmap;
    let currentW = width;
    let currentH = height;
    while (currentW >= targetW * 2 && currentH >= targetH * 2) {
      const nextW = Math.max(targetW, Math.round(currentW / 2));
      const nextH = Math.max(targetH, Math.round(currentH / 2));
      const stepCanvas = document.createElement("canvas");
      stepCanvas.width = nextW;
      stepCanvas.height = nextH;
      const stepCtx = stepCanvas.getContext("2d");
      if (!stepCtx) break;
      stepCtx.imageSmoothingEnabled = true;
      stepCtx.imageSmoothingQuality = "high";
      stepCtx.drawImage(source, 0, 0, nextW, nextH);
      source = stepCanvas;
      currentW = nextW;
      currentH = nextH;
    }

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      bitmap = null;
      return {
        ...originalReturn,
        originalWidth: width,
        originalHeight: height,
        outputWidth: width,
        outputHeight: height,
      };
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, targetW, targetH);
    bitmap.close();
    bitmap = null;

    const compressedBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality)
    );
    if (!compressedBlob) return originalReturn;

    const baseName = file.name.replace(/\.[^.]+$/, "");
    const optimizedFile = new File([compressedBlob], `${baseName}.jpg`, {
      type: "image/jpeg",
    });


    return {
      file: optimizedFile,
      fingerprint,
      originalBytes,
      optimizedBytes: optimizedFile.size,
      originalWidth: width,
      originalHeight: height,
      outputWidth: targetW,
      outputHeight: targetH,
      wasCompressed: true,
    };
  } catch {
    bitmap?.close();
    return originalReturn;
  }
}
