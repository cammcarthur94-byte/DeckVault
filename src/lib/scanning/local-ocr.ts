import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { createWorker } from "tesseract.js";

const require = createRequire(import.meta.url);

export interface LocalOcrResult {
  text: string;
  lines: string[];
  confidence: number;
  nameCandidate: string | null;
  durationMs: number;
}

type OcrWorker = Awaited<ReturnType<typeof createWorker>>;

let workerPromise: Promise<OcrWorker> | null = null;
let queue: Promise<unknown> = Promise.resolve();

function resolveLangPath(): string {
  const pkgPath = require.resolve("@tesseract.js-data/eng/package.json");
  return path.join(path.dirname(pkgPath), "4.0.0_best_int");
}

async function getWorker(): Promise<OcrWorker> {
  if (!workerPromise) {
    workerPromise = createWorker("eng", 1, {
      langPath: resolveLangPath(),
      cachePath: os.tmpdir(),
      logger: () => {},
    }).catch((err) => {
      workerPromise = null;
      throw err;
    });
  }
  return workerPromise;
}

function cleanOcrLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length >= 2)
    .slice(0, 40);
}

function pickNameCandidate(lines: string[]): string | null {
  for (const line of lines) {
    if (line.length < 3 || line.length > 48) continue;
    if (/^(?:basic|stage\s*\d|hp\s*\d+|\d+\s*\/\s*\d+)/i.test(line)) continue;
    if (/(?:©|copyright|illustrator|ill\.|weakness|resistance|retreat|attack|ability)/i.test(line)) {
      continue;
    }
    if (/\d{4}/.test(line)) continue;
    const letters = line.replace(/[^A-Za-z\u3040-\u30ff\u4e00-\u9fff]/g, "");
    if (letters.length >= 3) return line;
  }
  return null;
}

async function preprocessCardImage(image: Buffer): Promise<Buffer> {
  return sharp(image, { failOn: "none" })
    .rotate()
    .flatten({ background: "#ffffff" })
    .grayscale()
    .normalize()
    .resize({
      width: 1600,
      height: 2200,
      fit: "inside",
      withoutEnlargement: false,
    })
    .sharpen()
    .withMetadata({ density: 300 })
    .png()
    .toBuffer();
}

/**
 * Independent local OCR using Tesseract.js WASM and a bundled English language
 * model. It never calls Gemini or any external API, so its output can be used
 * as separate evidence alongside Vision extraction.
 */
export async function runLocalOcr(image: Buffer): Promise<LocalOcrResult> {
  const start = Date.now();
  const run = queue.then(async () => {
    const processed = await preprocessCardImage(image);
    const worker = await getWorker();
    const result = await worker.recognize(processed);
    const text = result.data.text ?? "";
    const lines = cleanOcrLines(text);
    return {
      text,
      lines,
      confidence: typeof result.data.confidence === "number" ? result.data.confidence : 0,
      nameCandidate: pickNameCandidate(lines),
      durationMs: Date.now() - start,
    } satisfies LocalOcrResult;
  });

  queue = run.catch(() => undefined);
  return run;
}

