import { createHash } from "crypto";
import sharp, { type OutputInfo } from "sharp";
import { cropPokemonRois, type PokemonRoiCrops } from "@/lib/scanning/pokemon-roi";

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
  /** Normalized upright card JPEG (trimmed copy used only for local analysis; max 2048px tall) */
  normalizedBuffer: Buffer;
  normalizedBase64: string;
  normalizedMimeType: "image/jpeg";
  /**
   * Full uncropped card frame normalized to max 2048px. This is the image sent
   * to Gemini and used for identifier crops, so card edges can never be cut off.
   */
  recognitionBuffer: Buffer;
  recognitionBase64: string;
  recognitionMimeType: "image/jpeg";
  /** Enlarged, contrast-enhanced bottom strip (collector #, set code, rarity symbol, copyright) */
  footerCropBase64: string | null;
  /** Enlarged, contrast-enhanced top strip (card name & header identifiers) */
  headerCropBase64: string | null;
  /** Enlarged right-mid strip (vintage Pokémon/MTG set symbol & Yu-Gi-Oh set code) */
  midRightSymbolCropBase64: string | null;
  /** Pokémon-specific ROI crops (header, bottom-left, bottom-right, footer copyright) */
  pokemonCrops: PokemonRoiCrops | null;
  /** Diagnostic dimensions, hashes, and byte metrics (PII-free) */
  diagnostics: {
    originalWidth: number;
    originalHeight: number;
    originalBytes: number;
    originalSha256: string;
    processedWidth: number;
    processedHeight: number;
    processedBytes: number;
    processedSha256: string;
    jpegQuality: number;
    wasTrimmedForAnalysis: boolean;
  };
  quality: ImageQualityMetrics;
}

const MAX_NORMALIZED_DIMENSION = 2048;
const NORMALIZED_JPEG_QUALITY = 92;
const MIN_IDENTIFIABLE_EDGE = 260;

interface RawImage {
  data: Buffer;
  width: number;
  height: number;
  channels: 3 | 4;
}

function rawOptions(raw: RawImage) {
  return {
    raw: { width: raw.width, height: raw.height, channels: raw.channels },
  };
}

function sha256Hex(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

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
 * Finds a plausible card bounding box for local analysis (artwork signature and
 * foil regions) only. The trimmed image is never sent to Gemini; Gemini receives
 * the full uncropped frame so collector numbers, set symbols, and rarity marks
 * can never be cut off.
 */
async function detectAnalysisTrimBox(
  raw: RawImage
): Promise<{ left: number; top: number; width: number; height: number } | null> {
  try {
    const trimmed = await sharp(raw.data, rawOptions(raw))
      .trim({ threshold: 22 })
      .raw()
      .toBuffer({ resolveWithObject: true });

    const info = trimmed.info as OutputInfo & {
      trimOffsetLeft?: number;
      trimOffsetTop?: number;
    };
    const tw = info.width;
    const th = info.height;
    const areaRatio = (tw * th) / Math.max(1, raw.width * raw.height);
    const aspect = th / Math.max(1, tw);

    // Standard TCG card aspect ratio is ~1.39 (63x88mm) to ~1.45 (59x86mm).
    // Accept trimmed bounds only if they look like a card and remove meaningful margin.
    const removedMeaningfulMargin = areaRatio < 0.94 && areaRatio >= 0.32;
    const plausibleCardAspect = aspect >= 1.15 && aspect <= 1.75;

    if (removedMeaningfulMargin && plausibleCardAspect && tw >= 220 && th >= 300) {
      const left = Math.max(0, -(info.trimOffsetLeft ?? 0));
      const top = Math.max(0, -(info.trimOffsetTop ?? 0));
      if (left + tw <= raw.width && top + th <= raw.height) {
        return { left, top, width: tw, height: th };
      }
    }
  } catch {
    // Trim failed (e.g. solid image or noisy background); fall back to full image.
  }
  return null;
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
 * Image Preprocessing Pipeline:
 * 1. Decode once: EXIF auto-orientation + alpha flatten + upright portrait normalization (lossless raw)
 * 2. Build the full uncropped recognition image (max 2048px, single JPEG encode at 92, 4:4:4)
 *    and the enlarged identifier crops from that uncropped image
 * 3. Build a separate trimmed copy for local artwork/foil analysis only (never sent to Gemini)
 * 4. Deterministic image quality validation (sharpness, glare, brightness, resolution)
 * 5. PII-free diagnostics with original/recognition SHA-256 hashes
 */
export async function preprocessCardImageForRecognition(
  inputBuffer: Buffer,
  options?: { skipGameRois?: boolean }
): Promise<PreprocessedCardImage> {
  const originalSha256 = sha256Hex(inputBuffer);
  const originalBytes = inputBuffer.length;

  // 1. Auto-orient via EXIF, flatten alpha, and decode to raw once so no lossy
  // JPEG generation happens between steps.
  const oriented = await sharp(inputBuffer, { failOn: "none" })
    .rotate()
    .flatten({ background: "#ffffff" })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const originalWidth = oriented.info.width;
  const originalHeight = oriented.info.height;
  let raw: RawImage = {
    data: oriented.data,
    width: oriented.info.width,
    height: oriented.info.height,
    channels: oriented.info.channels === 4 ? 4 : 3,
  };
  let wasRotatedUpright = false;

  // If image is clearly landscape (card photographed sideways), rotate 90° clockwise to upright portrait
  if (raw.width > raw.height * 1.18) {
    const rotated = await sharp(raw.data, rawOptions(raw))
      .rotate(90)
      .raw()
      .toBuffer({ resolveWithObject: true });
    raw = {
      data: rotated.data,
      width: rotated.info.width,
      height: rotated.info.height,
      channels: rotated.info.channels === 4 ? 4 : 3,
    };
    wasRotatedUpright = true;
  }

  // 2. Full uncropped recognition image. One lossy encode, high quality, 4:4:4
  // chroma so tiny colored rarity symbols and set marks survive.
  const recognition = await sharp(raw.data, rawOptions(raw))
    .resize({
      height: MAX_NORMALIZED_DIMENSION,
      width: MAX_NORMALIZED_DIMENSION,
      fit: "inside",
      withoutEnlargement: true,
    })
    .sharpen({ sigma: 0.7 })
    .jpeg({ quality: NORMALIZED_JPEG_QUALITY, chromaSubsampling: "4:4:4" })
    .toBuffer({ resolveWithObject: true });

  const normW = recognition.info.width;
  const normH = recognition.info.height;

  // 3. Conservative analysis copy. Trimming is used only for local visual
  // comparison, never for what Gemini sees.
  const trimBox = await detectAnalysisTrimBox(raw);
  let analysisBuffer: Buffer;
  let wasTrimmedForAnalysis = false;
  if (trimBox) {
    analysisBuffer = await sharp(raw.data, rawOptions(raw))
      .extract(trimBox)
      .resize({
        height: MAX_NORMALIZED_DIMENSION,
        width: MAX_NORMALIZED_DIMENSION,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: NORMALIZED_JPEG_QUALITY, chromaSubsampling: "4:4:4" })
      .toBuffer();
    wasTrimmedForAnalysis = true;
  } else {
    analysisBuffer = recognition.data;
  }

  // 4. Quality metrics on the exact image Gemini will receive
  const quality = await measureImageQuality(
    recognition.data,
    normW,
    normH,
    wasTrimmedForAnalysis,
    wasRotatedUpright
  );

  // 5. Targeted enlarged identifier crops from the full uncropped frame.
  // Wider strips keep identifiers visible even when the card has desk margins.
  const footerTop = Math.max(0, Math.floor(normH * 0.70));
  const footerHeight = Math.max(1, normH - footerTop);

  const headerHeight = Math.max(1, Math.floor(normH * 0.26));

  const midRightLeft = Math.max(0, Math.floor(normW * 0.48));
  const midRightTop = Math.max(0, Math.floor(normH * 0.38));
  const midRightWidth = Math.max(1, normW - midRightLeft);
  const midRightHeight = Math.max(1, Math.min(normH - midRightTop, Math.floor(normH * 0.42)));

  const [footerCropBase64, headerCropBase64, midRightSymbolCropBase64] =
    await Promise.all([
      extractEnhancedCrop(
        recognition.data,
        { left: 0, top: footerTop, width: normW, height: footerHeight },
        960
      ),
      extractEnhancedCrop(
        recognition.data,
        { left: 0, top: 0, width: normW, height: headerHeight },
        960
      ),
      extractEnhancedCrop(
        recognition.data,
        {
          left: midRightLeft,
          top: midRightTop,
          width: midRightWidth,
          height: midRightHeight,
        },
        720
      ),
    ]);

  // 6. Pokémon-specific ROI crops from the same dewarped, upright card frame.
  // The scan pipeline defers game-specific crops until after the Step 0 router.
  const pokemonCrops = options?.skipGameRois
    ? null
    : await cropPokemonRois(recognition.data);

  return {
    normalizedBuffer: analysisBuffer,
    normalizedBase64: analysisBuffer.toString("base64"),
    normalizedMimeType: "image/jpeg",
    recognitionBuffer: recognition.data,
    recognitionBase64: recognition.data.toString("base64"),
    recognitionMimeType: "image/jpeg",
    footerCropBase64,
    headerCropBase64,
    midRightSymbolCropBase64,
    pokemonCrops,
    diagnostics: {
      originalWidth,
      originalHeight,
      originalBytes,
      originalSha256,
      processedWidth: normW,
      processedHeight: normH,
      processedBytes: recognition.data.length,
      processedSha256: sha256Hex(recognition.data),
      jpegQuality: NORMALIZED_JPEG_QUALITY,
      wasTrimmedForAnalysis,
    },
    quality,
  };
}
