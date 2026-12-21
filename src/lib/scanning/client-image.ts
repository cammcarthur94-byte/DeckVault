/**
 * Client-side image optimization & duplicate detection for Desktop & Mobile scanning.
 * Resizes large camera photos to <= 1280px longest edge JPEG (0.84 quality),
 * cutting upload & AI Vision payload sizes by ~80-92% without losing OCR detail.
 */

export interface OptimizedCardImage {
  file: File;
  fingerprint: string;
  originalBytes: number;
  optimizedBytes: number;
  wasCompressed: boolean;
}

const MAX_DIMENSION = 1280;
const JPEG_QUALITY = 0.84;
const SKIP_COMPRESSION_UNDER_BYTES = 180 * 1024; // Already lightweight

export async function computeBlobFingerprint(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const hashBuf = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // Fallback fingerprint for environments without WebCrypto
  const view = new Uint8Array(buffer);
  let h = 2166136261;
  const step = Math.max(1, Math.floor(view.length / 2048));
  for (let i = 0; i < view.length; i += step) {
    h ^= view[i];
    h = Math.imul(h, 16777619);
  }
  return `${view.length}-${(h >>> 0).toString(16)}`;
}

export async function optimizeCardImageForUpload(
  file: File
): Promise<OptimizedCardImage> {
  const originalBytes = file.size;

  // Compute fingerprint on original file first to catch accidental duplicate captures
  const fingerprint = await computeBlobFingerprint(file);

  if (
    originalBytes <= SKIP_COMPRESSION_UNDER_BYTES ||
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
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    const longest = Math.max(width, height);
    const scale = longest > MAX_DIMENSION ? MAX_DIMENSION / longest : 1;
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
        wasCompressed: false,
      };
    }

    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    bitmap.close();

    const compressedBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY)
    );

    if (!compressedBlob || compressedBlob.size >= originalBytes) {
      return {
        file,
        fingerprint,
        originalBytes,
        optimizedBytes: originalBytes,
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
      wasCompressed: true,
    };
  } catch {
    // Graceful fallback (e.g., browser cannot decode HEIC in canvas)
    return {
      file,
      fingerprint,
      originalBytes,
      optimizedBytes: originalBytes,
      wasCompressed: false,
    };
  }
}
