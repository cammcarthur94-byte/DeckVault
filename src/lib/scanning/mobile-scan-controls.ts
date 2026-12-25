/**
 * Pause/resume and end-session pause control helpers for the mobile scanner.
 *
 * The scanner keeps the paused flag in both React state (for UI) and a ref
 * (for async callbacks and camera guards). These helpers keep both in sync and
 * make the guards testable without a browser.
 */

export interface ScanPauseControl {
  scanPausedRef: { current: boolean };
  setScanPaused: (paused: boolean) => void;
}

export function canStartMobileCamera(input: {
  scanPaused: boolean;
  sessionEnded: boolean;
  endingSession: boolean;
  documentHidden: boolean;
}): boolean {
  return (
    !input.sessionEnded &&
    !input.scanPaused &&
    !input.endingSession &&
    !input.documentHidden
  );
}

/**
 * Returns true when an in-flight camera open should discard its stream.
 * Reads scanPausedRef.current so async camera callbacks never evaluate a
 * stale closed-over scanPaused value.
 */
export function isCameraStartStale(input: {
  requestId: number;
  currentRequestId: number;
  mounted: boolean;
  sessionEnded: boolean;
  endingSession: boolean;
  scanPausedRef: { current: boolean };
  documentHidden: boolean;
}): boolean {
  return (
    input.requestId !== input.currentRequestId ||
    !input.mounted ||
    input.sessionEnded ||
    input.scanPausedRef.current ||
    input.endingSession ||
    input.documentHidden
  );
}

export function pauseMobileScan(control: ScanPauseControl): void {
  control.scanPausedRef.current = true;
  control.setScanPaused(true);
}

export function resumeMobileScan(control: ScanPauseControl): void {
  control.scanPausedRef.current = false;
  control.setScanPaused(false);
}

/**
 * Ending a session sets the paused ref early so capture stops during the drain.
 * If the end request fails, release both the ref and the UI state so capture
 * and Resume work again without a page reload.
 */
export function releasePauseAfterEnd(
  control: ScanPauseControl,
  endSucceeded: boolean
): void {
  if (!endSucceeded) {
    control.scanPausedRef.current = false;
    control.setScanPaused(false);
  }
}
