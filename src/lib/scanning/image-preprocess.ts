import sharp from "sharp";

export interface ImageQualityMetrics {
  width: number;
  height: number;
  sharpnessScore: number; // Higher = sharper edges (Laplacian variance proxy)
  meanBrightness: number; // 0..255
  glareRatio: number; // 0..1 fraction of near-white clipped pixels
  wasTrimmed: boolean;
  wasRotatedUpright: boolean;
  isBlurry: boolean;
  isGlared: boolean;
  isTooDark: boolean;
  isLowResolution: boolean;
  isAdequateForIdentification: boolean;
  isAdequateForCondition: boolean;
  notes: string[];
}

export interface PreprocessedCardImage {
  /** Normalized upright full-card JPEG (conservatively trimmed + sharpened, max 2048px tall) */
  normalizedBuffer: Buffer;
  normalizedBase64: string;
  normalizedMimeType: "image/jpeg";
  /** Enlarged, contrast-enhanced bottom 24% strip (collector #, set code, rarity symbol, copyright) */
  footerCropBase64: string | null;
  /** Enlarged, contrast-enhanced top 20% strip (card name & header identifiers) */
  headerCropBase64: string | null;
  /** Enlarged right-mid strip (vintage Pokémon/MTG set symbol & Yu-Gi-Oh set code) */
  midRightSymbolCropBase64: string | null;
  /** Diagnostic dimensions & byte metrics (PII-free) */
  diagnostics: {
    originalWidth: number;
    originalHeight: number;
    originalBytes: number;
    processedWidth: number;
    processedHeight: number;
    processedBytes: number;
    jpegQuality: number;
  };
  quality: ImageQualityMetrics;
}

const MAX_NORMALIZED_HEIGHT = 2048;
const NORMALIZED_JPEG_QUALITY = 92;
const MIN_IDENTIFIABLE_EDGE = 260;

/**
 * Estimates image sharpness using a fast 3x3 Laplacian variance on a 256px grayscale proxy,
 * plus mean brightness and near-white highlight clipping (glare).
 */
async function measureImageQuality(
  imageBuffer: Buffer,
  width: number,
  height: number,
  wasTrimmed: boolean,
  wasRotatedUpright: boolean
): Promise<ImageQualityMetrics> {
  const { data, info } = await sharp(imageBuffer, { failOn: "none" })
    .grayscale()
    .resize(256, 256, { fit: "inside" })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  const totalPixels = Math.max(1, w * h);

  let sumBrightness = 0;
  let brightClipped = 0;
  for (let i = 0; i < data.length; i += 1) {
    const v = data[i];
    sumBrightness += v;
    if (v >= 248) brightClipped += 1;
  }

  // Laplacian variance on interior pixels
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const idx = y * w + x;
      const lap =
        4 * data[idx] -
        data[idx - 1] -
        data[idx + 1] -
        data[idx - w] -
        data[idx + w];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount += 1;
    }
  }

  const meanLap = lapCount > 0 ? lapSum / lapCount : 0;
  const variance =
    lapCount > 0 ? Math.max(0, lapSqSum / lapCount - meanLap * meanLap) : 0;

  const sharpnessScore = Number(variance.toFixed(1));
  const meanBrightness = Number((sumBrightness / totalPixels).toFixed(1));
  const glareRatio = Number((brightClipped / totalPixels).toFixed(3));

  const isLowResolution = Math.min(width, height) < MIN_IDENTIFIABLE_EDGE;
  const isBlurry = sharpnessScore < 45;
  const isGlared = glareRatio > 0.28;
  const isTooDark = meanBrightness < 38;

  const notes: string[] = [];
  if (isLowResolution) {
    notes.push(`Low resolution (${width}x${height}) — small text may be unreadable`);
  }
  if (isBlurry) {
    notes.push(`Soft focus / motion blur detected (sharpness ${sharpnessScore})`);
  }
  if (isGlared) {
    notes.push(`Heavy surface glare detected (${Math.round(glareRatio * 100)}% clipped highlights)`);
  }
  if (isTooDark) {
    notes.push("Underexposed / dark image");
  }

  const isAdequateForIdentification = !isLowResolution && sharpnessScore >= 20;
  const isAdequateForCondition =
    !isLowResolution && !isBlurry && !isGlared && !isTooDark;

  return {
    width,
    height,
    sharpnessScore,
    meanBrightness,
    glareRatio,
    wasTrimmed,
    wasRotatedUpright,
    isBlurry,
    isGlared,
    isTooDark,
    isLowResolution,
    isAdequateForIdentification,
    isAdequateForCondition,
    notes,
  };
}

/**
 * Attempts safe uniform-background trimming (e.g. desk/mat around a card)
 * without cropping into actual card artwork. Only accepts a trim when the
 * resulting bounding box stays within a realistic trading card aspect ratio
 * and retains at least 35% of the frame.
 */
async function detectAndTrimCardBoundary(
  uprightBuf: Buffer,
  origWidth: number,
  origHeight: number
): Promise<{ buffer: Buffer; width: number; height: number; wasTrimmed: boolean }> {
  try {
    const trimmed = await sharp(uprightBuf, { failOn: "none" })
      .trim({ threshold: 22 })
      .toBuffer({ resolveWithObject: true });

    const tw = trimmed.info.width;
    const th = trimmed.info.height;
    const areaRatio = (tw * th) / Math.max(1, origWidth * origHeight);
    const aspect = th / Math.max(1, tw);

    // Standard TCG card aspect ratio is ~1.39 (63x88mm) to ~1.45 (59x86mm).
    // Accept trimmed bounds only if they look like a card and remove meaningful margin.
    const removedMeaningfulMargin = areaRatio < 0.94 && areaRatio >= 0.32;
    const plausibleCardAspect = aspect >= 1.15 && aspect <= 1.75;

    if (removedMeaningfulMargin && plausibleCardAspect && tw >= 220 && th >= 300) {
      return {
        buffer: trimmed.data,
        width: tw,
        height: th,
        wasTrimmed: true,
      };
    }
  } catch {
    // Trim failed (e.g. solid image or noisy background); fall back to full image.
  }

  return {
    buffer: uprightBuf,
    width: origWidth,
    height: origHeight,
    wasTrimmed: false,
  };
}

async function extractEnhancedCrop(
  cardBuf: Buffer,
  region: { left: number; top: number; width: number; height: number },
  targetWidth: number
): Promise<string | null> {
  try {
    if (region.width < 24 || region.height < 24) return null;
    const out = await sharp(cardBuf, { failOn: "none" })
      .extract(region)
      .resize({ width: targetWidth, withoutEnlargement: false })
      .sharpen({ sigma: 1.1 })
      .jpeg({ quality: 90, chromaSubsampling: "4:4:4" })
      .toBuffer();
    return out.toString("base64");
  } catch {
    return null;
  }
}

/**
 * Phase 2 Image Preprocessing Pipeline:
 * 1. EXIF auto-orientation + upright portrait normalization
 * 2. Safe card boundary detection / background trimming
 * 3. Resolution preservation (up to 1400px tall) + mild unsharp mask
 * 4. Deterministic image quality validation (sharpness, glare, brightness, resolution)
 * 5. Targeted enlarged crops of the title band, bottom identifier strip, and mid-right set symbol
 */
export async function preprocessCardImageForRecognition(
  inputBuffer: Buffer
): Promise<PreprocessedCardImage> {
  // 1. Auto-orient via EXIF and flatten alpha
  const oriented = await sharp(inputBuffer, { failOn: "none" })
    .rotate()
    .flatten({ background: "#ffffff" })
    .toBuffer({ resolveWithObject: true });

  const originalWidth = oriented.info.width;
  const originalHeight = oriented.info.height;
  const originalBytes = inputBuffer.length;

  let workingBuf = oriented.data;
  let workingW = originalWidth;
  let workingH = originalHeight;
  let wasRotatedUpright = false;

  // If image is clearly landscape (card photographed sideways), rotate 90° clockwise to upright portrait
  if (workingW > workingH * 1.18) {
    const rotated = await sharp(workingBuf, { failOn: "none" })
      .rotate(90)
      .toBuffer({ resolveWithObject: true });
    workingBuf = rotated.data;
    workingW = rotated.info.width;
    workingH = rotated.info.height;
    wasRotatedUpright = true;
  }

  // 2. Safe card boundary detection & background trimming
  const trimmed = await detectAndTrimCardBoundary(workingBuf, workingW, workingH);

  // 3. Preserve high-resolution detail (up to 2048px, 4:4:4 chroma subsampling for tiny colored icons)
  const normalized = await sharp(trimmed.buffer, { failOn: "none" })
    .resize({
      height: MAX_NORMALIZED_HEIGHT,
      width: MAX_NORMALIZED_HEIGHT,
      fit: "inside",
      withoutEnlargement: true,
    })
    .sharpen({ sigma: 0.7 })
    .jpeg({ quality: NORMALIZED_JPEG_QUALITY, chromaSubsampling: "4:4:4" })
    .toBuffer({ resolveWithObject: true });

  const normW = normalized.info.width;
  const normH = normalized.info.height;

  // 4. Quality metrics on the normalized card image
  const quality = await measureImageQuality(
    normalized.data,
    normW,
    normH,
    trimmed.wasTrimmed,
    wasRotatedUpright
  );

  // 5. Targeted enlarged identifier crops (run in parallel)
  const footerTop = Math.max(0, Math.floor(normH * 0.76));
  const footerHeight = Math.max(1, normH - footerTop);

  const headerHeight = Math.max(1, Math.floor(normH * 0.2));

  const midRightLeft = Math.max(0, Math.floor(normW * 0.52));
  const midRightTop = Math.max(0, Math.floor(normH * 0.44));
  const midRightWidth = Math.max(1, normW - midRightLeft);
  const midRightHeight = Math.max(1, Math.min(normH - midRightTop, Math.floor(normH * 0.34)));

  const [footerCropBase64, headerCropBase64, midRightSymbolCropBase64] =
    await Promise.all([
      extractEnhancedCrop(
        normalized.data,
        { left: 0, top: footerTop, width: normW, height: footerHeight },
        960
      ),
      extractEnhancedCrop(
        normalized.data,
        { left: 0, top: 0, width: normW, height: headerHeight },
        960
      ),
      extractEnhancedCrop(
        normalized.data,
        {
          left: midRightLeft,
          top: midRightTop,
          width: midRightWidth,
          height: midRightHeight,
        },
        720
      ),
    ]);

  return {
    normalizedBuffer: normalized.data,
    normalizedBase64: normalized.data.toString("base64"),
    normalizedMimeType: "image/jpeg",
    footerCropBase64,
    headerCropBase64,
    midRightSymbolCropBase64,
    diagnostics: {
      originalWidth,
      originalHeight,
      originalBytes,
      processedWidth: normW,
      processedHeight: normH,
      processedBytes: normalized.data.length,
      jpegQuality: NORMALIZED_JPEG_QUALITY,
    },
    quality,
  };
}
