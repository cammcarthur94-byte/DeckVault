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
  /** Estimated card short edge in recognition pixels, when a boundary was found. */
  effectiveCardShortEdge?: number;
  boundaryDetected?: boolean;
  perspectiveSkew?: number;
  perspectiveCorrected?: boolean;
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
    perspectiveCorrected: boolean;
    perspectiveSkew: number;
    boundaryDetected: boolean;
    effectiveCardShortEdge: number;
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
  wasRotatedUpright: boolean,
  extra?: {
    boundaryDetected?: boolean;
    perspectiveSkew?: number;
    perspectiveCorrected?: boolean;
    effectiveCardShortEdge?: number;
  }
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
  if (extra?.boundaryDetected === false) {
    notes.push("Card boundary not clearly detected — keep all four edges visible");
  }
  if (extra?.perspectiveCorrected) {
    notes.push("Perspective corrected using detected card edges");
  } else if ((extra?.perspectiveSkew ?? 0) >= 0.055) {
    notes.push("Strong perspective tilt detected — hold the phone more parallel to the card");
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
    effectiveCardShortEdge: extra?.effectiveCardShortEdge,
    boundaryDetected: extra?.boundaryDetected,
    perspectiveSkew: extra?.perspectiveSkew,
    perspectiveCorrected: extra?.perspectiveCorrected,
    notes,
  } as ImageQualityMetrics;
}

interface Point {
  x: number;
  y: number;
}

interface CardQuad {
  corners: [Point, Point, Point, Point]; // top-left, top-right, bottom-right, bottom-left
  coverage: number;
  skew: number;
  avgWidth: number;
  avgHeight: number;
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Finds the card's four corner points from a small colour-difference mask
 * against the border background. Returns null when the boundary is unclear.
 */
async function detectCardQuad(raw: RawImage): Promise<CardQuad | null> {
  try {
    const sampleW = 240;
    const sampleH = Math.max(80, Math.round((raw.height / Math.max(1, raw.width)) * sampleW));
    const { data, info } = await sharp(raw.data, rawOptions(raw))
      .resize(sampleW, sampleH, { fit: "fill" })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const w = info.width;
    const h = info.height;
    const bands = 4;
    let br = 0, bg = 0, bb = 0, bc = 0;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const onBorder =
          x < bands || x >= w - bands || y < bands || y >= h - bands;
        if (!onBorder) continue;
        const i = (y * w + x) * 3;
        br += data[i];
        bg += data[i + 1];
        bb += data[i + 2];
        bc += 1;
      }
    }
    if (bc === 0) return null;
    const bgR = br / bc;
    const bgG = bg / bc;
    const bgB = bb / bc;

    const mask = new Uint8Array(w * h);
    let fg = 0;
    const rowCounts = new Uint32Array(h);
    const colCounts = new Uint32Array(w);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 3;
        const diff =
          Math.abs(data[i] - bgR) +
          Math.abs(data[i + 1] - bgG) +
          Math.abs(data[i + 2] - bgB);
        if (diff <= 36) continue;
        mask[y * w + x] = 1;
        fg += 1;
        rowCounts[y] += 1;
        colCounts[x] += 1;
      }
    }
    const fgRatio = fg / Math.max(1, w * h);
    if (fgRatio < 0.08) return null;

    // Robust card bounds: ignore sparse text or specks outside the card by
    // requiring a meaningful foreground share on each selected row/column.
    const minRowShare = w * 0.25;
    const minColShare = h * 0.25;
    let top = -1, bottom = -1, left = -1, right = -1;
    for (let y = 0; y < h; y += 1) {
      if (rowCounts[y] >= minRowShare) {
        if (top < 0) top = y;
        bottom = y;
      }
    }
    for (let x = 0; x < w; x += 1) {
      if (colCounts[x] >= minColShare) {
        if (left < 0) left = x;
        right = x;
      }
    }
    if (top < 0 || left < 0 || bottom <= top || right <= left) return null;

    const minX = left;
    const maxX = right;
    const minY = top;
    const maxY = bottom;
    const coverage = ((maxX - minX + 1) * (maxY - minY + 1)) / Math.max(1, w * h);
    if (coverage < 0.2 || coverage > 0.94) return null;

    // Find the four extreme foreground corners within the robust card bounds.
    let tl: Point = { x: minX, y: minY };
    let tr: Point = { x: maxX, y: minY };
    let brp: Point = { x: maxX, y: maxY };
    let bl: Point = { x: minX, y: maxY };
    let minSum = Infinity, maxSum = -Infinity, minDiff = Infinity, maxDiff = -Infinity;
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        if (!mask[y * w + x]) continue;
        const sum = x + y;
        const df = x - y;
        if (sum < minSum) { minSum = sum; tl = { x, y }; }
        if (sum > maxSum) { maxSum = sum; brp = { x, y }; }
        if (df > maxDiff) { maxDiff = df; tr = { x, y }; }
        if (df < minDiff) { minDiff = df; bl = { x, y }; }
      }
    }

    const scaleX = raw.width / w;
    const scaleY = raw.height / h;
    const toRaw = (p: Point): Point => ({ x: p.x * scaleX, y: p.y * scaleY });
    const corners: [Point, Point, Point, Point] = [
      toRaw(tl),
      toRaw(tr),
      toRaw(brp),
      toRaw(bl),
    ];
    const [c0, c1, c2, c3] = corners;
    const topW = dist(c0, c1);
    const bottomW = dist(c3, c2);
    const leftH = dist(c0, c3);
    const rightH = dist(c1, c2);
    const avgWidth = (topW + bottomW) / 2;
    const avgHeight = (leftH + rightH) / 2;
    if (Math.min(topW, bottomW, leftH, rightH) < 80) return null;
    const aspect = avgHeight / Math.max(1, avgWidth);
    if (aspect < 1.05 || aspect > 2.0) return null;

    const skew = Math.max(
      Math.abs(topW - bottomW) / Math.max(1, Math.max(topW, bottomW)),
      Math.abs(leftH - rightH) / Math.max(1, Math.max(leftH, rightH)),
      Math.abs(c0.y - c1.y) / Math.max(1, avgHeight),
      Math.abs(c3.y - c2.y) / Math.max(1, avgHeight),
      Math.abs(c0.x - c3.x) / Math.max(1, avgWidth),
      Math.abs(c1.x - c2.x) / Math.max(1, avgWidth)
    );
    // Card must sit inside the frame with visible margin before we warp it.
    const marginX = raw.width * 0.008;
    const marginY = raw.height * 0.008;
    for (const c of corners) {
      if (
        c.x < marginX ||
        c.x > raw.width - marginX ||
        c.y < marginY ||
        c.y > raw.height - marginY
      ) {
        return null;
      }
    }
    return { corners, coverage, skew, avgWidth, avgHeight };
  } catch {
    return null;
  }
}

/** Solves an 8x8 linear system for the projective mapping dest -> source. */
function solveHomography(src: [Point, Point, Point, Point], dst: [Point, Point, Point, Point]): number[] | null {
  // We map destination rectangle coords (src) to card quad coords (dst).
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const n = 8;
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    }
    if (Math.abs(a[pivot][col]) < 1e-10) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];
    const div = a[col][col];
    for (let c = col; c < n; c += 1) a[col][c] /= div;
    b[col] /= div;
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = a[r][col];
      if (factor === 0) continue;
      for (let c = col; c < n; c += 1) a[r][c] -= factor * a[col][c];
      b[r] -= factor * b[col];
    }
  }
  return b;
}

/**
 * Perspective-corrects a skewed card quad into a flat portrait card image.
 * Output longest edge is capped at the recognition limit and never upscaled.
 */
async function warpQuadToCard(
  raw: RawImage,
  quad: CardQuad
): Promise<{ buffer: Buffer; width: number; height: number } | null> {
  try {
    const aspect = Math.max(1.25, Math.min(1.65, quad.avgHeight / Math.max(1, quad.avgWidth)));
    const scale = Math.min(1, MAX_NORMALIZED_DIMENSION / Math.max(quad.avgWidth, quad.avgHeight));
    const outH = Math.max(1, Math.round(quad.avgHeight * scale));
    const outW = Math.max(1, Math.round(outH / aspect));
    const rect: [Point, Point, Point, Point] = [
      { x: 0, y: 0 },
      { x: outW, y: 0 },
      { x: outW, y: outH },
      { x: 0, y: outH },
    ];
    const h = solveHomography(rect, quad.corners);
    if (!h) return null;
    const out = Buffer.alloc(outW * outH * 3);
    const ch = raw.channels;
    const maxX = raw.width - 1.001;
    const maxY = raw.height - 1.001;
    for (let y = 0; y < outH; y += 1) {
      for (let x = 0; x < outW; x += 1) {
        const denom = h[6] * x + h[7] * y + 1;
        const sx = Math.max(0, Math.min(maxX, (h[0] * x + h[1] * y + h[2]) / denom));
        const sy = Math.max(0, Math.min(maxY, (h[3] * x + h[4] * y + h[5]) / denom));
        const x0 = Math.floor(sx);
        const y0 = Math.floor(sy);
        const x1 = Math.min(raw.width - 1, x0 + 1);
        const y1 = Math.min(raw.height - 1, y0 + 1);
        const fx = sx - x0;
        const fy = sy - y0;
        const o = (y * outW + x) * 3;
        for (let c = 0; c < 3; c += 1) {
          const p00 = raw.data[(y0 * raw.width + x0) * ch + c];
          const p10 = raw.data[(y0 * raw.width + x1) * ch + c];
          const p01 = raw.data[(y1 * raw.width + x0) * ch + c];
          const p11 = raw.data[(y1 * raw.width + x1) * ch + c];
          const top = p00 + (p10 - p00) * fx;
          const bottom = p01 + (p11 - p01) * fx;
          out[o + c] = Math.max(0, Math.min(255, Math.round(top + (bottom - top) * fy)));
        }
      }
    }
    const buffer = await sharp(out, {
      raw: { width: outW, height: outH, channels: 3 },
    })
      .jpeg({ quality: NORMALIZED_JPEG_QUALITY, chromaSubsampling: "4:4:4" })
      .toBuffer();
    return { buffer, width: outW, height: outH };
  } catch {
    return null;
  }
}

/**
 * Finds a plausible card bounding box for local analysis (artwork signature and
 * foil regions) only. The trimmed image is never sent to Gemini; Gemini receives
 * the full uncropped frame so collector numbers, set symbols, and rarity marks
 * can never be cut off.
 */
async function detectAnalysisTrimBox(
  raw: RawImage,
  options?: { allowLandscape?: boolean }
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
    const removedMeaningfulMargin = areaRatio < 0.94 && areaRatio >= 0.2;
    const plausibleCardAspect = options?.allowLandscape
      ? (aspect >= 1.15 && aspect <= 1.75) ||
        (aspect >= 1 / 1.75 && aspect <= 1 / 1.15)
      : aspect >= 1.15 && aspect <= 1.75;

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
 * Perspective warp is opt-in because the colour-difference quad can include
 * hands, shadows, or glare and crop the card. Default: keep the full frame.
 */
function isAutoPerspectiveWarpEnabled(): boolean {
  return process.env.ENABLE_AUTO_PERSPECTIVE_WARP === "true";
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

  // Only rotate a landscape image when the trim box gives strong evidence the
  // card itself is sideways. When trimming fails, keep the frame unchanged.
  if (raw.width > raw.height * 1.18) {
    const preTrim = await detectAnalysisTrimBox(raw, { allowLandscape: true });
    const cardLooksSideways = Boolean(
      preTrim && preTrim.width > preTrim.height * 1.08
    );
    if (cardLooksSideways) {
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
  }

  // 2. Card boundary and perspective check. Quad metrics are always recorded
  // for diagnostics, but warping is opt-in. By default keep the full upright
  // frame so card edges are never cut off. The original upload stays stored.
  const quad = await detectCardQuad(raw);
  const perspectiveSkew = Number((quad?.skew ?? 0).toFixed(4));
  const boundaryDetected = Boolean(quad);
  let perspectiveCorrected = false;
  let recognition: { data: Buffer; info: { width: number; height: number } } | null = null;
  if (isAutoPerspectiveWarpEnabled() && quad && quad.skew >= 0.055) {
    const warped = await warpQuadToCard(raw, quad);
    if (warped) {
      recognition = {
        data: warped.buffer,
        info: { width: warped.width, height: warped.height },
      };
      perspectiveCorrected = true;
    }
  }
  if (!recognition) {
    // Full uncropped recognition image. One lossy encode, high quality, 4:4:4
    // chroma so tiny colored rarity symbols and set marks survive.
    recognition = await sharp(raw.data, rawOptions(raw))
      .resize({
        height: MAX_NORMALIZED_DIMENSION,
        width: MAX_NORMALIZED_DIMENSION,
        fit: "inside",
        withoutEnlargement: true,
      })
      .sharpen({ sigma: 0.7 })
      .jpeg({ quality: NORMALIZED_JPEG_QUALITY, chromaSubsampling: "4:4:4" })
      .toBuffer({ resolveWithObject: true });
  }

  const normW = recognition.info.width;
  const normH = recognition.info.height;

  // 3. Conservative analysis copy. Trimming is used only for local visual
  // comparison, never for what Gemini sees.
  const trimBox = perspectiveCorrected ? null : await detectAnalysisTrimBox(raw);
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

  const effectiveCardShortEdge = perspectiveCorrected
    ? Math.min(normW, normH)
    : quad
      ? Math.max(1, Math.round(quad.avgWidth * (normW / Math.max(1, raw.width))))
      : 0;

  // 4. Quality metrics on the exact image Gemini will receive
  const quality = await measureImageQuality(
    recognition.data,
    normW,
    normH,
    wasTrimmedForAnalysis,
    wasRotatedUpright,
    {
      boundaryDetected,
      perspectiveSkew,
      perspectiveCorrected,
      effectiveCardShortEdge: effectiveCardShortEdge || undefined,
    }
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
      perspectiveCorrected,
      perspectiveSkew,
      boundaryDetected,
      effectiveCardShortEdge,
    },
    quality,
  };
}
