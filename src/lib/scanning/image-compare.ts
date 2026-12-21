import sharp from "sharp";
import type { VisualComparisonBreakdown } from "@/lib/scanning/types";

/**
 * Pixel-based perceptual card signature.
 *
 * The image is normalized (auto-rotated, flattened, resized) and reduced to:
 * - a 16x16 contrast-normalized luma grid for artwork, frame, set-symbol, and
 *   collector-number area comparison;
 * - a 4x4 RGB color grid for major color characteristics.
 *
 * Catalog cards are compared against the full scan using region weights.
 * Signatures are prefixed with "p2:" so legacy 32-char signatures still work.
 */

const SIG_PREFIX = "p2:";

export async function computePerceptualSignature(
  bytes: Uint8Array
): Promise<string> {
  const { data } = await sharp(Buffer.from(bytes), { failOn: "none" })
    .rotate()
    .flatten({ background: "#ffffff" })
    .resize(16, 16, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const luma = new Array<number>(256);
  let min = 255;
  let max = 0;
  for (let i = 0; i < 256; i += 1) {
    const r = data[i * 3];
    const g = data[i * 3 + 1];
    const b = data[i * 3 + 2];
    const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    luma[i] = y;
    if (y < min) min = y;
    if (y > max) max = y;
  }

  const range = Math.max(1, max - min);
  let lumaHex = "";
  for (let i = 0; i < 256; i += 1) {
    const normalized = Math.max(
      0,
      Math.min(15, Math.round(((luma[i] - min) / range) * 15))
    );
    lumaHex += normalized.toString(16);
  }

  // 4x4 average RGB blocks, each channel quantized to 0-15.
  let colorHex = "";
  for (let by = 0; by < 4; by += 1) {
    for (let bx = 0; bx < 4; bx += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let y = 0; y < 4; y += 1) {
        for (let x = 0; x < 4; x += 1) {
          const idx = ((by * 4 + y) * 16 + (bx * 4 + x)) * 3;
          r += data[idx];
          g += data[idx + 1];
          b += data[idx + 2];
        }
      }
      const cells = 16;
      colorHex += Math.round(r / cells / 17).toString(16);
      colorHex += Math.round(g / cells / 17).toString(16);
      colorHex += Math.round(b / cells / 17).toString(16);
    }
  }

  return `${SIG_PREFIX}${lumaHex}:${colorHex}`;
}

function regionSimilarity(
  a: string,
  b: string,
  predicate: (x: number, y: number) => boolean
): { similarity: number; count: number } {
  let diff = 0;
  let count = 0;
  for (let y = 0; y < 16; y += 1) {
    for (let x = 0; x < 16; x += 1) {
      if (!predicate(x, y)) continue;
      const i = y * 16 + x;
      const av = parseInt(a[i], 16);
      const bv = parseInt(b[i], 16);
      if (Number.isNaN(av) || Number.isNaN(bv)) continue;
      diff += Math.abs(av - bv);
      count += 1;
    }
  }
  return { similarity: count > 0 ? 1 - diff / (count * 15) : 0, count };
}

function colorSimilarity(a: string, b: string): number {
  if (a.length !== 48 || b.length !== 48) return 0;
  let diff = 0;
  for (let i = 0; i < 48; i += 1) {
    const av = parseInt(a[i], 16);
    const bv = parseInt(b[i], 16);
    if (Number.isNaN(av) || Number.isNaN(bv)) return 0;
    diff += Math.abs(av - bv);
  }
  return 1 - diff / (48 * 15);
}

export function compareImageSignaturesDetailed(
  sigA: string | null | undefined,
  sigB: string | null | undefined
): VisualComparisonBreakdown | null {
  if (!sigA || !sigB) return null;
  if (!sigA.startsWith(SIG_PREFIX) || !sigB.startsWith(SIG_PREFIX)) return null;
  const [lumaA, colorA] = sigA.slice(SIG_PREFIX.length).split(":");
  const [lumaB, colorB] = sigB.slice(SIG_PREFIX.length).split(":");
  if (!lumaA || !lumaB || lumaA.length !== 256 || lumaB.length !== 256) {
    return null;
  }

  const artwork = regionSimilarity(
    lumaA,
    lumaB,
    (x, y) => x >= 3 && x <= 12 && y >= 2 && y <= 9
  );
  const layout = regionSimilarity(
    lumaA,
    lumaB,
    (x, y) => x < 2 || x >= 14 || y < 2 || y >= 14
  );
  const setSymbol = regionSimilarity(
    lumaA,
    lumaB,
    (x, y) =>
      y >= 12 &&
      y <= 14 &&
      ((x >= 1 && x <= 4) || (x >= 11 && x <= 14))
  );
  const collectorNumber = regionSimilarity(
    lumaA,
    lumaB,
    (x, y) => y >= 14 && x >= 4 && x <= 11
  );
  const color = colorA && colorB ? colorSimilarity(colorA, colorB) : 0.5;

  const weighted =
    0.55 * artwork.similarity +
    0.15 * layout.similarity +
    0.1 * setSymbol.similarity +
    0.1 * collectorNumber.similarity +
    0.1 * color;

  const round4 = (v: number) => Number(Math.max(0, Math.min(1, v)).toFixed(4));
  return {
    overall: round4(weighted),
    artwork: round4(artwork.similarity),
    frame: round4(layout.similarity),
    setSymbol: round4(setSymbol.similarity),
    collectorFooter: round4(collectorNumber.similarity),
    color: round4(color),
  };
}

function comparePerceptualSignatures(sigA: string, sigB: string): number | null {
  const detailed = compareImageSignaturesDetailed(sigA, sigB);
  return detailed ? detailed.overall : null;
}

export function computeByteSignature(bytes: Uint8Array): string {
  // Legacy 16-bucket byte histogram + structural signature, retained for
  // compatibility with existing stored signatures and tests.
  const len = bytes.length;
  if (len === 0) return "0".repeat(32);

  const buckets = new Uint32Array(16);
  const step = Math.max(1, Math.floor(len / 4096));
  let sampled = 0;

  for (let i = 0; i < len; i += step) {
    buckets[bytes[i] >> 4] += 1;
    sampled += 1;
  }

  const parts: string[] = [];
  for (let i = 0; i < 16; i += 1) {
    const norm = Math.min(
      255,
      Math.round((buckets[i] / Math.max(1, sampled)) * 512)
    );
    parts.push(norm.toString(16).padStart(2, "0"));
  }
  return parts.join("");
}

function compareLegacySignatures(sigA: string, sigB: string): number | null {
  if (sigA.length !== sigB.length || sigA.length < 16) return null;

  const count = Math.floor(sigA.length / 2);
  let totalDiff = 0;

  for (let i = 0; i < count; i += 1) {
    const a = parseInt(sigA.slice(i * 2, i * 2 + 2), 16);
    const b = parseInt(sigB.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(a) || Number.isNaN(b)) return null;
    totalDiff += Math.abs(a - b);
  }

  const maxDiff = count * 255;
  return Number(Math.max(0, 1 - totalDiff / maxDiff).toFixed(4));
}

export function compareImageSignatures(
  sigA: string | null | undefined,
  sigB: string | null | undefined
): number | null {
  if (!sigA || !sigB) return null;
  if (sigA.startsWith(SIG_PREFIX) || sigB.startsWith(SIG_PREFIX)) {
    return comparePerceptualSignatures(sigA, sigB);
  }
  return compareLegacySignatures(sigA, sigB);
}

// Small bounded TTL cache for catalog artwork signatures
const signatureCache = new Map<string, { sig: string; expiresAt: number }>();
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 250;

export async function fetchRemoteImageSignature(
  imageUrl: string | null | undefined,
  timeoutMs = 2500
): Promise<string | null> {
  if (!imageUrl || !imageUrl.startsWith("http")) return null;

  const now = Date.now();
  const cached = signatureCache.get(imageUrl);
  if (cached && cached.expiresAt > now) {
    return cached.sig;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(imageUrl, {
      signal: controller.signal,
      cache: "force-cache",
    });
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    const sig = await computePerceptualSignature(buf);

    if (signatureCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = signatureCache.keys().next().value;
      if (oldestKey) signatureCache.delete(oldestKey);
    }
    signatureCache.set(imageUrl, {
      sig,
      expiresAt: now + CACHE_TTL_MS,
    });
    return sig;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
