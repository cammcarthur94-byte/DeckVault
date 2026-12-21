/**
 * Client-side image quality validation, high-resolution preservation,
 * perceptual frame stability hashing, and duplicate detection for Desktop & Mobile scanning.
 *
 * Key invariants:
 * - Preserves up to 2048px longest edge at 0.92 JPEG quality so 6pt collector numbers,
 *   set codes, and rarity symbols stay razor-sharp for OCR & Gemini Vision.
 * - Never upscales low-resolution frames.
 * - Never double-compresses already-sized JPEG camera captures.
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
  | "too_far";

export interface ClientImageQualityReport {
  ok: boolean;
  width: number;
  height: number;
  sharpness: number;
  glareRatio: number;
  meanBrightness: number;
  issue: CaptureQualityIssue | null;
  userMessage: string;
}

export const RECOGNITION_MAX_DIMENSION = 2048;
export const RECOGNITION_JPEG_QUALITY = 0.92;
export const MIN_ACCEPTABLE_SHORT_EDGE = 540;
export const MIN_ACCEPTABLE_LONG_EDGE = 760;
const SKIP_RECOMPRESSION_MAX_BYTES = 1_400 * 1024; // Avoid double-compressing clean JPEGs <= 1.4 MB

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
      issue: "low_resolution",
      userMessage: "Move closer to the card or use Native Single Photo for higher resolution.",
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
      issue: "too_dark",
      userMessage: "Too dark. Move to brighter lighting.",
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
      issue: "overexposed",
      userMessage: "Image is overexposed. Reduce direct light.",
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
      issue: "blurry",
      userMessage: "Hold your phone steady so the card text is sharp.",
    };
  }

  return {
    ok: true,
    width: captureWidth,
    height: captureHeight,
    sharpness,
    glareRatio,
    meanBrightness,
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
  const sampleCanvas = document.createElement("canvas");
  sampleCanvas.width = sampleW;
  sampleCanvas.height = sampleH;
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
  const hashCanvas = document.createElement("canvas");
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
  options?: { preserveOriginalIfAlreadySized?: boolean }
): Promise<OptimizedCardImage> {
  const originalBytes = file.size;
  const fingerprint = await computeBlobFingerprint(file);

  if (
    typeof document === "undefined" ||
    typeof createImageBitmap === "undefined"
  ) {
    return {
      file,
      fingerprint,
      originalBytes,
      optimizedBytes: originalBytes,
      wasCompressed: false,
    };
  }

  try {
    // Respect EXIF orientation on iOS/Android camera captures
    const bitmap = await createImageBitmap(file, {
      imageOrientation: "from-image",
    });
    const { width, height } = bitmap;
    const longest = Math.max(width, height);

    // Avoid double-compressing clean JPEGs that are already within our recognition target
    const isJpeg = file.type === "image/jpeg" || /\.jpe?g$/i.test(file.name);
    if (
      (options?.preserveOriginalIfAlreadySized !== false) &&
      isJpeg &&
      longest <= RECOGNITION_MAX_DIMENSION &&
      originalBytes <= SKIP_RECOMPRESSION_MAX_BYTES
    ) {
      bitmap.close();
      return {
        file,
        fingerprint,
        originalBytes,
        optimizedBytes: originalBytes,
        originalWidth: width,
        originalHeight: height,
        outputWidth: width,
        outputHeight: height,
        wasCompressed: false,
      };
    }

    // Never upscale — only downscale oversized photos (> 2048px)
    const scale = longest > RECOGNITION_MAX_DIMENSION ? RECOGNITION_MAX_DIMENSION / longest : 1;
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return {
        file,
        fingerprint,
        originalBytes,
        optimizedBytes: originalBytes,
        originalWidth: width,
        originalHeight: height,
        outputWidth: width,
        outputHeight: height,
        wasCompressed: false,
      };
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    bitmap.close();

    const compressedBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", RECOGNITION_JPEG_QUALITY)
    );

    if (!compressedBlob || (compressedBlob.size >= originalBytes && scale === 1)) {
      return {
        file,
        fingerprint,
        originalBytes,
        optimizedBytes: originalBytes,
        originalWidth: width,
        originalHeight: height,
        outputWidth: width,
        outputHeight: height,
        wasCompressed: false,
      };
    }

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
    return {
      file,
      fingerprint,
      originalBytes,
      optimizedBytes: originalBytes,
      wasCompressed: false,
    };
  }
}
