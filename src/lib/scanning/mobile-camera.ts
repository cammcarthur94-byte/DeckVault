/**
 * Mobile camera selection and capability helpers.
 *
 * The live preview stream and the still photo path are separate:
 * - getUserMedia supplies the best rear-camera preview/fallback stream.
 * - ImageCapture.takePhoto (when supported) requests full still-photo resolution.
 * - Supported focus, exposure, white-balance and torch controls are enabled only
 *   after the browser reports them in track.getCapabilities().
 */

export interface CameraStreamOptions {
  /** Request a higher-resolution preview stream that is still usable on mobile. */
  preferHighResolution?: boolean;
}

export interface CameraCapabilitySummary {
  width: number;
  height: number;
  rearCamera: boolean;
  autofocus: boolean;
  continuousFocus: boolean;
  exposureControl: boolean;
  whiteBalanceControl: boolean;
  torch: boolean;
  zoom: boolean;
  maxPhotoWidth: number | null;
  maxPhotoHeight: number | null;
  appliedSettings: string[];
}

interface TrackLike {
  getCapabilities?: () => unknown;
  getSettings?: () => unknown;
  applyConstraints?: (constraints: MediaTrackConstraints) => Promise<void>;
}

/**
 * Resolution tiers, highest quality first. Each tier prefers the rear camera.
 * TCG cards are 4:3-ish, and the live viewfinder is a 3:4 portrait box, so 4:3
 * streams are requested before 16:9. A 16:9 stream letterboxes in the viewfinder
 * and usually caps at 1080p, which makes continuous scans much softer than
 * native single-photo capture.
 */
export function buildRearCameraConstraints(
  options: CameraStreamOptions = {}
): MediaStreamConstraints[] {
  const highRes = options.preferHighResolution !== false;
  const tiers: MediaStreamConstraints[] = [];

  if (highRes) {
    tiers.push(
      {
        video: {
          facingMode: { exact: "environment" },
          width: { ideal: 4032, min: 2560 },
          height: { ideal: 3024, min: 1920 },
          aspectRatio: { ideal: 4 / 3 },
        },
        audio: false,
      },
      {
        video: {
          facingMode: { exact: "environment" },
          width: { ideal: 2560, min: 1920 },
          height: { ideal: 1920, min: 1440 },
          aspectRatio: { ideal: 4 / 3 },
        },
        audio: false,
      }
    );
  }
  tiers.push(
    {
      video: {
        facingMode: { exact: "environment" },
        width: { ideal: 1920, min: 1280 },
        height: { ideal: 1440, min: 960 },
        aspectRatio: { ideal: 4 / 3 },
      },
      audio: false,
    },
    {
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 2560, min: 1280 },
        height: { ideal: 1920, min: 720 },
        aspectRatio: { ideal: 4 / 3 },
      },
      audio: false,
    },
    {
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1920 },
        height: { ideal: 1440 },
      },
      audio: false,
    },
    {
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    }
  );
  return tiers;
}

export function readCameraCapabilities(
  track: TrackLike | null | undefined
): Record<string, unknown> {
  if (!track || typeof track.getCapabilities !== "function") return {};
  try {
    return (track.getCapabilities() as Record<string, unknown>) ?? {};
  } catch {
    return {};
  }
}

function includesMode(value: unknown, mode: string): boolean {
  return (
    Array.isArray(value) &&
    (value as string[]).includes(mode)
  );
}

/**
 * Applies only the settings the browser reports as supported. Returns the names
 * of the settings that were applied so the UI can show supported controls.
 */
export async function applyOptimalCameraSettings(
  track: TrackLike | null | undefined,
  capsInput?: Record<string, unknown>
): Promise<string[]> {
  if (!track || typeof track.applyConstraints !== "function") return [];
  const caps = capsInput ?? readCameraCapabilities(track);
  const advanced: Record<string, unknown> = {};
  const applied: string[] = [];

  if (includesMode(caps.focusMode, "continuous")) {
    advanced.focusMode = "continuous";
  } else if (includesMode(caps.focusMode, "single-shot")) {
    advanced.focusMode = "single-shot";
  }
  if (includesMode(caps.exposureMode, "continuous")) {
    advanced.exposureMode = "continuous";
  }
  if (includesMode(caps.whiteBalanceMode, "continuous")) {
    advanced.whiteBalanceMode = "continuous";
  }
  if (caps.exposureCompensation && typeof caps.exposureCompensation === "object") {
    const ec = caps.exposureCompensation as { min?: number; max?: number };
    if (typeof ec.min === "number" && typeof ec.max === "number" && ec.max > ec.min) {
      // Slight positive compensation helps card art in bright rooms. Clamp to
      // the camera's supported range and keep it modest.
      advanced.exposureCompensation = Math.min(ec.max, Math.max(ec.min, 0.3));
    }
  }
  if (caps.zoom && typeof caps.zoom === "object") {
    const z = caps.zoom as { min?: number; max?: number };
    if (typeof z.min === "number" && typeof z.max === "number" && z.min <= 1 && z.max >= 1) {
      advanced.zoom = 1;
    }
  }

  if (Object.keys(advanced).length === 0) return applied;
  try {
    await track.applyConstraints({ advanced: [advanced as MediaTrackConstraintSet] });
    for (const key of Object.keys(advanced)) applied.push(key);
  } catch {
    // Some browsers reject combined advanced constraints. Try them one at a
    // time so one unsupported control does not disable the others.
    for (const [key, value] of Object.entries(advanced)) {
      try {
        await track.applyConstraints({
          advanced: [{ [key]: value } as unknown as MediaTrackConstraintSet],
        });
        applied.push(key);
      } catch {
        // Skip unsupported control.
      }
    }
  }
  return applied;
}

/**
 * If the granted preview stream is lower resolution than the camera reports it
 * can deliver, ask for a higher stream size up to the requested cap. The target
 * is 2560px by default so the live viewfinder and canvas fallback capture stay
 * close to the single-photo path.
 */
export async function upgradeLowResolutionTrack(
  track: TrackLike | null | undefined,
  capsInput?: Record<string, unknown>,
  minLongEdge = 2560,
  maxLongEdge = 4096
): Promise<void> {
  if (!track || typeof track.applyConstraints !== "function") return;
  const caps = capsInput ?? readCameraCapabilities(track);
  const settings = (track.getSettings?.() ?? {}) as Record<string, unknown>;
  const did = (value: unknown) => (typeof value === "number" ? value : 0);
  const actualLong = Math.max(did(settings.width), did(settings.height));
  if (actualLong === 0 || actualLong >= minLongEdge) return;
  const widthCaps = caps.width as { max?: number } | undefined;
  const heightCaps = caps.height as { max?: number } | undefined;
  const maxW =
    typeof widthCaps?.max === "number" && widthCaps.max > 0
      ? widthCaps.max
      : maxLongEdge;
  const maxH =
    typeof heightCaps?.max === "number" && heightCaps.max > 0
      ? heightCaps.max
      : Math.round(maxLongEdge * 0.75);
  try {
    await track.applyConstraints({
      width: { ideal: Math.min(maxW, maxLongEdge) },
      height: { ideal: Math.min(maxH, maxLongEdge) },
    });
  } catch {
    // Keep the stream that was already granted.
  }
}

export function summarizeCameraCapabilities(
  track: TrackLike | null | undefined,
  capsInput: Record<string, unknown> | undefined,
  appliedSettings: string[],
  maxPhotoWidth?: number | null,
  maxPhotoHeight?: number | null
): CameraCapabilitySummary {
  const caps = capsInput ?? readCameraCapabilities(track);
  const settings = (track?.getSettings?.() ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  const widthCaps = caps.width as { max?: number } | undefined;
  const heightCaps = caps.height as { max?: number } | undefined;
  return {
    width: num(settings.width),
    height: num(settings.height),
    rearCamera: settings.facingMode === "environment",
    autofocus:
      includesMode(caps.focusMode, "continuous") ||
      includesMode(caps.focusMode, "single-shot"),
    continuousFocus: includesMode(caps.focusMode, "continuous"),
    exposureControl: includesMode(caps.exposureMode, "continuous"),
    whiteBalanceControl: includesMode(caps.whiteBalanceMode, "continuous"),
    torch: Boolean(caps.torch),
    zoom: Boolean(caps.zoom && typeof caps.zoom === "object"),
    maxPhotoWidth: maxPhotoWidth ?? (typeof widthCaps?.max === "number" ? widthCaps.max : null),
    maxPhotoHeight: maxPhotoHeight ?? (typeof heightCaps?.max === "number" ? heightCaps.max : null),
    appliedSettings,
  };
}

/**
 * Opens the best rear-facing camera stream using the resolution tiers.
 */
export async function openBestRearCameraStream(
  options: CameraStreamOptions = {}
): Promise<MediaStream> {
  let lastErr: unknown = null;
  for (const constraints of buildRearCameraConstraints(options)) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const track = stream.getVideoTracks()[0];
      if (track) {
        const caps = readCameraCapabilities(track);
        await applyOptimalCameraSettings(track, caps);
        await upgradeLowResolutionTrack(track, caps);
      }
      return stream;
    } catch (err) {
      lastErr = err;
      const name = err instanceof Error ? err.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") {
        throw err;
      }
    }
  }
  throw lastErr ?? new Error("Unable to start camera");
}
