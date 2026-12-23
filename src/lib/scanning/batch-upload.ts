/**
 * Controlled desktop batch-upload helpers: per-card timeout and exponential
 * backoff for rate limits (HTTP 429) and server errors (HTTP 5xx).
 */
export const PER_CARD_UPLOAD_TIMEOUT_MS = 20_000;
export const MAX_UPLOAD_RETRIES = 2;
export const UPLOAD_RETRY_BASE_DELAY_MS = 800;

export class UploadTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Timed out after ${Math.round(timeoutMs / 1000)}s`);
    this.name = "UploadTimeoutError";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface FetchWithRetryOptions {
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

/**
 * Fetches one card upload with a hard per-card timeout. Retries up to
 * `maxRetries` times with exponential backoff on HTTP 429/5xx or transient
 * network failures. A timeout fails immediately so one stuck card cannot stall
 * the rest of the batch.
 */
export async function fetchWithRetry(
  input: RequestInfo | URL,
  init: RequestInit = {},
  options: FetchWithRetryOptions = {}
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? PER_CARD_UPLOAD_TIMEOUT_MS;
  const maxRetries = options.maxRetries ?? MAX_UPLOAD_RETRIES;
  const baseDelayMs = options.baseDelayMs ?? UPLOAD_RETRY_BASE_DELAY_MS;
  const doFetch = options.fetchImpl ?? fetch;
  const wait = options.sleepImpl ?? sleep;

  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await doFetch(input, { ...init, signal: controller.signal });
      clearTimeout(timer);

      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        const retryAfter = res.headers?.get?.("retry-after");
        const retryAfterMs = retryAfter ? Number(retryAfter) * 1000 : NaN;
        const backoff = Number.isFinite(retryAfterMs)
          ? Math.min(10_000, Math.max(0, retryAfterMs))
          : baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 200);
        await wait(backoff);
        continue;
      }

      return res;
    } catch (err) {
      clearTimeout(timer);
      lastError = err;

      const isAbort =
        controller.signal.aborted ||
        (err instanceof Error &&
          (err.name === "AbortError" || err.name === "TimeoutError"));
      if (isAbort) {
        throw new UploadTimeoutError(timeoutMs);
      }

      if (attempt < maxRetries) {
        await wait(baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 200));
        continue;
      }
      throw err instanceof Error ? err : new Error("Upload failed");
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Upload failed");
}
