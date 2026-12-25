import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MOBILE_UPLOAD_MAX_DIMENSION,
  optimizeCardImageForUpload,
} from "@/lib/scanning/client-image";

interface FakeCanvas {
  width: number;
  height: number;
  getContext: (type: string) => Record<string, unknown> | null;
  toBlob: (
    callback: (blob: Blob | null) => void,
    type?: string,
    quality?: number
  ) => void;
}

let createdCanvases: FakeCanvas[] = [];

function installFakeDom(width: number, height: number) {
  createdCanvases = [];
  const documentStub = {
    createElement: (tag: string) => {
      if (tag !== "canvas") throw new Error(`Unexpected tag ${tag}`);
      const canvas: FakeCanvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          imageSmoothingEnabled: false,
          imageSmoothingQuality: "low",
          drawImage: vi.fn(),
        }),
        toBlob: (callback) => {
          callback(new Blob(["jpeg-bytes"], { type: "image/jpeg" }));
        },
      };
      createdCanvases.push(canvas);
      return canvas;
    },
  };
  vi.stubGlobal("document", documentStub);
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({
      width,
      height,
      close: vi.fn(),
    }))
  );
}

beforeEach(() => {
  createdCanvases = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("mobile upload resolution cap", () => {
  it("downscales images larger than 2560px on the longest edge and keeps aspect ratio", async () => {
    expect(MOBILE_UPLOAD_MAX_DIMENSION).toBe(2560);
    installFakeDom(4000, 3000);
    const file = new File([new Uint8Array(1024)], "photo.jpg", {
      type: "image/jpeg",
    });

    const result = await optimizeCardImageForUpload(file, {
      preserveOriginalIfAlreadySized: true,
    });

    expect(result.wasCompressed).toBe(true);
    expect(result.originalWidth).toBe(4000);
    expect(result.originalHeight).toBe(3000);
    expect(result.outputWidth).toBe(2560);
    expect(result.outputHeight).toBe(1920);
  });

  it("downscales portrait images using the longest edge", async () => {
    installFakeDom(3000, 4000);
    const file = new File([new Uint8Array(1024)], "portrait.jpg", {
      type: "image/jpeg",
    });

    const result = await optimizeCardImageForUpload(file, {
      preserveOriginalIfAlreadySized: true,
    });

    expect(result.wasCompressed).toBe(true);
    expect(result.outputWidth).toBe(1920);
    expect(result.outputHeight).toBe(2560);
  });

  it("does not upscale smaller images and preserves the original", async () => {
    installFakeDom(1440, 1080);
    const file = new File([new Uint8Array(1024)], "small.jpg", {
      type: "image/jpeg",
    });

    const result = await optimizeCardImageForUpload(file, {
      preserveOriginalIfAlreadySized: true,
    });

    expect(result.wasCompressed).toBe(false);
    expect(result.outputWidth).toBe(1440);
    expect(result.outputHeight).toBe(1080);
    expect(result.file).toBe(file);
  });
});
