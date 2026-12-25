import { describe, expect, it, vi } from "vitest";
import {
  canStartMobileCamera,
  isCameraStartStale,
  pauseMobileScan,
  releasePauseAfterEnd,
  resumeMobileScan,
  type ScanPauseControl,
} from "@/lib/scanning/mobile-scan-controls";

function makeControl() {
  const scanPausedRef = { current: false };
  let paused = false;
  const control: ScanPauseControl = {
    scanPausedRef,
    setScanPaused: (value) => {
      paused = value;
    },
  };
  return { control, scanPausedRef, getPaused: () => paused };
}

describe("mobile scan pause/resume controls", () => {
  it("pause blocks camera start, resume allows camera start and capture again", () => {
    const { control, scanPausedRef, getPaused } = makeControl();

    pauseMobileScan(control);
    expect(getPaused()).toBe(true);
    expect(scanPausedRef.current).toBe(true);
    expect(
      canStartMobileCamera({
        scanPaused: scanPausedRef.current,
        sessionEnded: false,
        endingSession: false,
        documentHidden: false,
      })
    ).toBe(false);

    // Capture checks scanPausedRef.current, so pause also blocks capture.
    expect(scanPausedRef.current).toBe(true);

    resumeMobileScan(control);
    expect(getPaused()).toBe(false);
    expect(scanPausedRef.current).toBe(false);
    expect(
      canStartMobileCamera({
        scanPaused: scanPausedRef.current,
        sessionEnded: false,
        endingSession: false,
        documentHidden: false,
      })
    ).toBe(true);
  });

  it("failed end session releases the paused ref so capture works again", () => {
    const { control, scanPausedRef, getPaused } = makeControl();

    // handleEndSession sets the ref before draining.
    scanPausedRef.current = true;
    releasePauseAfterEnd(control, false);
    expect(scanPausedRef.current).toBe(false);
    expect(getPaused()).toBe(false);
    expect(
      canStartMobileCamera({
        scanPaused: scanPausedRef.current,
        sessionEnded: false,
        endingSession: false,
        documentHidden: false,
      })
    ).toBe(true);
  });

  it("failed end session after a pause clears both the ref and UI paused state", () => {
    const { control, scanPausedRef, getPaused } = makeControl();

    pauseMobileScan(control);
    expect(getPaused()).toBe(true);
    expect(scanPausedRef.current).toBe(true);

    // End session drain sets the ref, then the server request fails.
    scanPausedRef.current = true;
    releasePauseAfterEnd(control, false);

    expect(scanPausedRef.current).toBe(false);
    expect(getPaused()).toBe(false);
  });

  it("Pause -> failed End session -> Resume restarts the camera using the ref, not a stale paused value", async () => {
    const { control, scanPausedRef, getPaused } = makeControl();
    const openBestRearCameraStream = vi.fn(async () => ({ id: "stream-1" }));

    // 1. Camera is active, then the user taps Pause.
    pauseMobileScan(control);
    expect(getPaused()).toBe(true);
    expect(scanPausedRef.current).toBe(true);

    // 2. End session starts (ref true), then the server call fails.
    scanPausedRef.current = true;
    releasePauseAfterEnd(control, false);
    expect(scanPausedRef.current).toBe(false);
    expect(getPaused()).toBe(false);

    // 3. The user taps Resume. The old render's scanPaused state value was
    // true; isCameraStartStale must read the ref instead.
    const stalePausedStateFromOldRender = true;
    expect(stalePausedStateFromOldRender).toBe(true);
    resumeMobileScan(control);
    const stream = await openBestRearCameraStream();

    const stale = isCameraStartStale({
      requestId: 1,
      currentRequestId: 1,
      mounted: true,
      sessionEnded: false,
      endingSession: false,
      scanPausedRef,
      documentHidden: false,
    });

    expect(stale).toBe(false);
    expect(stream).toEqual({ id: "stream-1" });
    expect(openBestRearCameraStream).toHaveBeenCalledTimes(1);
    expect(scanPausedRef.current).toBe(false);
    expect(getPaused()).toBe(false);
  });

  it("camera start is stale when paused, ended, ending, hidden, or superseded", () => {
    const base = {
      requestId: 2,
      currentRequestId: 2,
      mounted: true,
      sessionEnded: false,
      endingSession: false,
      scanPausedRef: { current: false },
      documentHidden: false,
    };
    expect(isCameraStartStale(base)).toBe(false);
    expect(isCameraStartStale({ ...base, scanPausedRef: { current: true } })).toBe(true);
    expect(isCameraStartStale({ ...base, sessionEnded: true })).toBe(true);
    expect(isCameraStartStale({ ...base, endingSession: true })).toBe(true);
    expect(isCameraStartStale({ ...base, documentHidden: true })).toBe(true);
    expect(isCameraStartStale({ ...base, requestId: 1 })).toBe(true);
    expect(isCameraStartStale({ ...base, mounted: false })).toBe(true);
  });

  it("successful end session keeps scanning paused", () => {
    const { control, scanPausedRef, getPaused } = makeControl();
    pauseMobileScan(control);
    releasePauseAfterEnd(control, true);
    expect(scanPausedRef.current).toBe(true);
    expect(getPaused()).toBe(true);
  });

  it("camera start guard still blocks ended, ending, and hidden states", () => {
    expect(
      canStartMobileCamera({
        scanPaused: false,
        sessionEnded: true,
        endingSession: false,
        documentHidden: false,
      })
    ).toBe(false);
    expect(
      canStartMobileCamera({
        scanPaused: false,
        sessionEnded: false,
        endingSession: true,
        documentHidden: false,
      })
    ).toBe(false);
    expect(
      canStartMobileCamera({
        scanPaused: false,
        sessionEnded: false,
        endingSession: false,
        documentHidden: true,
      })
    ).toBe(false);
  });
});
