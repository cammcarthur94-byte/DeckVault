export const GEMINI_VISION_MAX_CONCURRENT = 3;
export const GEMINI_VISION_RETRY_DELAYS_MS = [1000, 2500] as const;

let activeGeminiRequests = 0;
const waitingGeminiRequests: Array<() => void> = [];

/** Caps in-flight Gemini HTTP requests across overlapping batch workers. */
export async function withGeminiConcurrency<T>(
  task: () => Promise<T>
): Promise<T> {
  if (activeGeminiRequests < GEMINI_VISION_MAX_CONCURRENT) {
    activeGeminiRequests += 1;
  } else {
    await new Promise<void>((resolve) => waitingGeminiRequests.push(resolve));
  }
  try {
    return await task();
  } finally {
    const next = waitingGeminiRequests.shift();
    if (next) {
      next();
    } else {
      activeGeminiRequests -= 1;
    }
  }
}
