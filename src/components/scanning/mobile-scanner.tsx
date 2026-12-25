"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  History,
  ImagePlus,
  Layers,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Square,
  Upload,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
  Zap,
} from "lucide-react";
import {
  DEFAULT_USER_PREFERENCES,
  getDefaultGamePreference,
  orderGamesByPreference,
  type UserPreferences,
} from "@/lib/settings/preferences";
import {
  analyzeSourceImageQuality,
  CAPTURE_JPEG_QUALITY,
  hammingDistanceHex,
  optimizeCardImageForUpload,
  type ClientImageQualityReport,
} from "@/lib/scanning/client-image";
import {
  applyOptimalCameraSettings,
  openBestRearCameraStream,
  readCameraCapabilities,
  summarizeCameraCapabilities,
  type CameraCapabilitySummary,
} from "@/lib/scanning/mobile-camera";
import { runCursorSync } from "@/lib/scanning/mobile-cursor";
import { endMobileSessionWithDrain } from "@/lib/scanning/mobile-end-session";
import {
  canStartMobileCamera,
  isCameraStartStale,
  pauseMobileScan,
  releasePauseAfterEnd,
  resumeMobileScan,
} from "@/lib/scanning/mobile-scan-controls";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface MobileSessionInfo {
  id: string;
  name: string;
  status: string;
  total_items: number;
  processed_items?: number;
  needs_review_items?: number;
  can_upload?: boolean;
}

interface ServerRecentItem {
  id: string;
  status: string;
  cardName: string | null;
  setName: string | null;
  cardNumber: string | null;
  rarity: string | null;
  finish: string | null;
  confidenceScore: number | null;
  verificationTier: string | null;
  reviewReason: string | null;
  createdAt: string;
  updatedAt?: string;
  frontImageUrl?: string | null;
  inventoryItemId?: string | null;
  variantKey?: string | null;
}

interface ScanNotification {
  id: string;
  tone: "success" | "warning" | "error" | "info";
  title: string;
  message?: string;
  cardName?: string | null;
  setName?: string | null;
  cardNumber?: string | null;
  rarity?: string | null;
  finish?: string | null;
  imageUrl?: string | null;
  actionLabel?: string;
  onAction?: () => void;
}

interface SessionSummaryData {
  totalScans: number;
  saved: number;
  needsReview: number;
  failed: number;
}

type MobileLoadState =
  | "loading"
  | "auth_required"
  | "session_expired"
  | "configuration_required"
  | "connection_failed"
  | "ready";

interface PendingFinishPrompt {
  id: string;
  cardName: string;
  availableFinishes: string[];
}

interface DuplicatePrompt {
  scanItemId: string;
  cardName: string | null;
  existingScanItemId: string | null;
  variantKey: string | null;
}

type SaveOutcome =
  | "added"
  | "already_added"
  | "needs_review"
  | "duplicate_prompt"
  | "failed"
  | "skipped";

const DUPLICATE_CONFIRM_WINDOW_MS = 60_000;

function hasLiveVideoTrack(stream: MediaStream | null): boolean {
  if (!stream) return false;
  return stream.getVideoTracks().some((track) => track.readyState === "live");
}

interface RecentUpload {
  id: string;
  scanItemId?: string;
  fileName: string;
  captureMethod?: string;
  captureDimensions?: string;
  status:
    | "queued"
    | "uploading"
    | "processing"
    | "matched"
    | "saved"
    | "save_failed"
    | "needs_review"
    | "duplicate_pending"
    | "duplicate"
    | "error";
  detail?: string;
  cardName?: string | null;
  setName?: string | null;
  cardNumber?: string | null;
  rarity?: string | null;
  finish?: string | null;
  confidenceScore?: number | null;
  frontImageUrl?: string | null;
  inventoryItemId?: string | null;
}

interface QueuedUploadTask {
  entryId: string;
  file: File;
  backFile: File | null;
  gameHint: string;
  captureMethod: string;
  captureDimensions?: string;
  skipClientRecompression?: boolean;
}

interface RejectedCapture {
  file: File;
  message: string;
  captureMethod: string;
  captureDimensions?: string;
}

interface PhotoCapabilitiesLike {
  imageWidth?: { max?: number };
  imageHeight?: { max?: number };
}

interface BrowserImageCapture {
  takePhoto?: (photoSettings?: Record<string, unknown>) => Promise<Blob>;
  getPhotoCapabilities?: () => Promise<PhotoCapabilitiesLike>;
}

type MobileScanMode = "quality" | "continuous";

const MAX_BOUNDED_QUEUE_SIZE = 25;

let uploadEntryCounter = 0;
function createUploadEntryId(): string {
  uploadEntryCounter += 1;
  return `mscan-${Date.now()}-${uploadEntryCounter}-${Math.random().toString(36).slice(2, 6)}`;
}

export function MobileScanner({
  token,
  initialIsAndroid = false,
}: {
  token: string;
  initialIsAndroid?: boolean;
}) {
  const isAndroid = initialIsAndroid;
  const [session, setSession] = useState<MobileSessionInfo | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadState, setLoadState] = useState<MobileLoadState>("loading");
  const [reloadKey, setReloadKey] = useState(0);
  const [online, setOnline] = useState(true);
  const [secureContext, setSecureContext] = useState(true);

  const [gameHint, setGameHint] = useState("auto");
  // Quality Scan is the safe default on Android. Other devices keep the
  // existing Continuous Scan mode selected by default.
  const [scanMode, setScanMode] = useState<MobileScanMode>(
    initialIsAndroid ? "quality" : "continuous"
  );
  const [preferences, setPreferences] = useState<UserPreferences>(
    DEFAULT_USER_PREFERENCES
  );
  const autoStartedRef = useRef(false);
  const orderedGames = orderGamesByPreference(preferences.preferredGames);
  const [backFile, setBackFile] = useState<File | null>(null);
  const [recent, setRecent] = useState<RecentUpload[]>([]);
  const [latestRecognized, setLatestRecognized] = useState<ServerRecentItem | null>(
    null
  );
  const [inFlightCount, setInFlightCount] = useState(0);
  const [notifications, setNotifications] = useState<ScanNotification[]>([]);
  const [feedbackEnabled, setFeedbackEnabled] = useState(true);
  const [scanPaused, setScanPaused] = useState(false);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [endingSession, setEndingSession] = useState(false);
  const [endingStatus, setEndingStatus] = useState<string | null>(null);
  const [endSessionFailed, setEndSessionFailed] = useState(false);
  const [endSessionError, setEndSessionError] = useState<string | null>(null);
  const [duplicatePrompt, setDuplicatePrompt] = useState<DuplicatePrompt | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [serverSummary, setServerSummary] = useState<SessionSummaryData | null>(
    null
  );
  const [pendingFinish, setPendingFinish] = useState<PendingFinishPrompt | null>(null);
  const [verifyingFinish, setVerifyingFinish] = useState(false);
  const [showManualFinishPicker, setShowManualFinishPicker] = useState(false);
  const [finishVerifyMsg, setFinishVerifyMsg] = useState<string | null>(null);

  // Continuous live camera viewfinder state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [streamResolution, setStreamResolution] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [autoCaptureEnabled, setAutoCaptureEnabled] = useState(false);
  const [liveQuality, setLiveQuality] = useState<ClientImageQualityReport | null>(null);
  const [rejectedCapture, setRejectedCapture] = useState<RejectedCapture | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [autofocusSupported, setAutofocusSupported] = useState(false);
  const [cameraSummary, setCameraSummary] = useState<CameraCapabilitySummary | null>(
    null
  );
  const [lastCapture, setLastCapture] = useState<{
    url: string;
    width: number;
    height: number;
    method: string;
    name: string;
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastCaptureUrlRef = useRef<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraRequestIdRef = useRef(0);
  const isMountedRef = useRef(true);
  const shouldResumeCameraRef = useRef(false);
  const capturingRef = useRef(false);
  const prevProbeHashRef = useRef<string | null>(null);
  const stableGoodFramesRef = useRef(0);
  const lastAutoCapturedHashRef = useRef<string | null>(null);
  const lastAutoCaptureAtRef = useRef(0);

  // Bounded non-blocking background upload queue (concurrency = 2) + dedup set
  const queueRef = useRef<QueuedUploadTask[]>([]);
  const activeWorkersRef = useRef(0);
  const seenFingerprintsRef = useRef<Set<string>>(new Set());
  const queuedEntryIdsRef = useRef<Set<string>>(new Set());
  const retryTasksRef = useRef<Map<string, QueuedUploadTask>>(new Map());

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const backInputRef = useRef<HTMLInputElement | null>(null);

  // Continuous-scan reliability refs: unique scan IDs, idempotent saves, and
  // notification de-duplication so rapid scans never double-save or double-alert.
  const scanPausedRef = useRef(false);
  const autoSaveAttemptedRef = useRef<Set<string>>(new Set());
  const saveInFlightRef = useRef<Set<string>>(new Set());
  const savedNotifiedRef = useRef<Set<string>>(new Set());
  const reviewNotifiedRef = useRef<Set<string>>(new Set());
  const failedNotifiedRef = useRef<Set<string>>(new Set());
  const pendingSaveMetaRef = useRef<Map<string, ServerRecentItem>>(new Map());
  const failedSaveIdsRef = useRef<Set<string>>(new Set());
  const notificationTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  );
  const initialSyncDoneRef = useRef(false);
  const endingSessionRef = useRef(false);
  const cursorRef = useRef<string | null>(null);
  const cursorInitializedRef = useRef(false);
  const syncInFlightRef = useRef<Promise<{
    cursor: string | null;
    processed: number;
    stopped: boolean;
  }> | null>(null);
  const savedVariantsRef = useRef<
    Map<string, { timestamp: number; scanItemId: string; title: string | null }>
  >(new Map());
  const allowDuplicateScanIdsRef = useRef<Set<string>>(new Set());
  const duplicatePendingIdsRef = useRef<Set<string>>(new Set());
  const undoneScanIdsRef = useRef<Set<string>>(new Set());
  const audioContextRef = useRef<AudioContext | null>(null);
  const feedbackEnabledRef = useRef(true);

  const stopCamera = useCallback(
    (options?: { preserveResumeIntent?: boolean }) => {
      // Invalidate any in-flight openBestRearCameraStream() call.
      cameraRequestIdRef.current += 1;

      if (!options?.preserveResumeIntent) {
        shouldResumeCameraRef.current = false;
      }

      const stream = streamRef.current;
      if (stream) {
        for (const track of stream.getTracks()) {
          track.onended = null;
          try {
            track.stop();
          } catch {
            // Track may already be ended by the browser.
          }
        }
        streamRef.current = null;
      }

      const video = videoRef.current;
      if (video) {
        try {
          video.pause();
        } catch {
          // The video element may already be detached.
        }
        video.srcObject = null;
      }

      if (isMountedRef.current) {
        setCameraActive(false);
        setVideoReady(false);
        setStreamResolution(null);
        setLiveQuality(null);
        setTorchSupported(false);
        setTorchOn(false);
        setAutofocusSupported(false);
        setCameraStarting(false);
      }
    },
    []
  );

  const handleCameraError = useCallback((err: unknown) => {
    const name = err instanceof Error ? err.name : "";
    if (name === "NotAllowedError" || name === "SecurityError") {
      setCameraError(
        "Camera permission was denied. Allow camera access in the browser settings, then try again."
      );
    } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      setCameraError(
        "No camera was found on this device. Use Batch Gallery instead."
      );
    } else if (name === "NotReadableError" || name === "TrackStartError") {
      setCameraError(
        "The camera is busy or unavailable. Close other camera apps and try again."
      );
    } else {
      setCameraError(
        "Camera could not start. Check permissions and HTTPS, then try again."
      );
    }
  }, []);

  const startCamera = useCallback(async () => {
    // Do not start when the session is inactive or the document is hidden.
    if (
      !canStartMobileCamera({
        scanPaused: scanPausedRef.current,
        sessionEnded,
        endingSession,
        documentHidden: document.visibilityState === "hidden",
      })
    ) {
      return;
    }

    if (typeof window === "undefined" || !window.isSecureContext) {
      setCameraError(
        "Camera access requires HTTPS. Open this page from an https:// link, then try again."
      );
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        "Live camera is not supported in this browser. Use Native Single Photo or Batch Gallery."
      );
      return;
    }

    // Already have a live stream attached.
    if (hasLiveVideoTrack(streamRef.current)) {
      const liveStream = streamRef.current;
      shouldResumeCameraRef.current = true;
      if (videoRef.current && videoRef.current.srcObject !== liveStream) {
        videoRef.current.srcObject = liveStream;
        await videoRef.current.play().catch(() => {
          // Autoplay may wait for a user gesture.
        });
      }
      setCameraActive(true);
      return;
    }

    setCameraError(null);
    setRejectedCapture(null);

    // Clean up any stale or ended stream before opening a new one.
    stopCamera({ preserveResumeIntent: true });
    const requestId = cameraRequestIdRef.current;
    shouldResumeCameraRef.current = true;
    setCameraStarting(true);

    let acquiredStream: MediaStream | null = null;
    try {
      const stream = await openBestRearCameraStream({
        preferHighResolution: true,
      });
      acquiredStream = stream;

      const isStale = () =>
        isCameraStartStale({
          requestId,
          currentRequestId: cameraRequestIdRef.current,
          mounted: isMountedRef.current,
          sessionEnded,
          endingSession,
          scanPausedRef,
          documentHidden: document.visibilityState === "hidden",
        });

      if (isStale()) {
        for (const track of stream.getTracks()) {
          try {
            track.stop();
          } catch {
            // Track may already be ended.
          }
        }
        return;
      }

      // Handle iOS/Android revoking the camera track unexpectedly.
      for (const track of stream.getVideoTracks()) {
        track.onended = () => {
          if (streamRef.current === stream) {
            stopCamera({ preserveResumeIntent: true });
          }
        };
      }

      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      const caps = readCameraCapabilities(track);
      const applied = await applyOptimalCameraSettings(track, caps);

      let maxPhotoWidth: number | null = null;
      let maxPhotoHeight: number | null = null;
      try {
        const ImageCaptureCtor = (
          window as unknown as {
            ImageCapture?: new (t: MediaStreamTrack) => BrowserImageCapture;
          }
        ).ImageCapture;
        if (track && ImageCaptureCtor) {
          const ic = new ImageCaptureCtor(track);
          const photoCaps = await ic.getPhotoCapabilities?.();
          maxPhotoWidth = photoCaps?.imageWidth?.max ?? null;
          maxPhotoHeight = photoCaps?.imageHeight?.max ?? null;
        }
      } catch {
        // Photo capability lookup is optional.
      }

      if (isStale()) {
        for (const liveTrack of stream.getTracks()) {
          liveTrack.onended = null;
          try {
            liveTrack.stop();
          } catch {
            // Track may already be ended.
          }
        }
        if (streamRef.current === stream) {
          streamRef.current = null;
        }
        if (videoRef.current?.srcObject === stream) {
          videoRef.current.srcObject = null;
        }
        return;
      }

      setCameraSummary(
        summarizeCameraCapabilities(
          track,
          caps,
          applied,
          maxPhotoWidth,
          maxPhotoHeight
        )
      );
      setTorchSupported(Boolean(caps.torch));
      setTorchOn(false);
      setAutofocusSupported(
        Array.isArray(caps.focusMode) && caps.focusMode.includes("continuous")
      );
      setVideoReady(false);
      setStreamResolution(null);
      setCameraActive(true);
    } catch (err) {
      if (requestId === cameraRequestIdRef.current && isMountedRef.current) {
        if (acquiredStream) {
          stopCamera();
        } else {
          setCameraActive(false);
        }
        handleCameraError(err);
      }
    } finally {
      if (isMountedRef.current) {
        setCameraStarting(false);
      }
    }
  }, [
    endingSession,
    handleCameraError,
    sessionEnded,
    stopCamera,
  ]);

  function playScanFeedback(tone: ScanNotification["tone"]) {
    if (!feedbackEnabledRef.current) return;
    try {
      if (typeof navigator !== "undefined" && "vibrate" in navigator) {
        navigator.vibrate(tone === "success" ? 35 : tone === "info" ? 15 : [25, 40, 25]);
      }
    } catch {
      // Vibration is optional.
    }
    try {
      const AudioCtor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtor) return;
      if (!audioContextRef.current) audioContextRef.current = new AudioCtor();
      const ctx = audioContextRef.current;
      if (ctx.state === "suspended") void ctx.resume();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = tone === "success" ? 880 : tone === "warning" ? 560 : tone === "error" ? 240 : 660;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.06, ctx.currentTime + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.18);
    } catch {
      // Sound feedback is optional.
    }
  }

  function pushNotification(
    input: Omit<ScanNotification, "id">,
    durationMs = 3000
  ) {
    const id = `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setNotifications((prev) => [...prev.slice(-1), { ...input, id }]);
    playScanFeedback(input.tone);
    const timer = setTimeout(() => {
      setNotifications((prev) => prev.filter((n) => n.id !== id));
      notificationTimersRef.current.delete(id);
    }, durationMs);
    notificationTimersRef.current.set(id, timer);
  }

  function dismissNotification(id: string) {
    const timer = notificationTimersRef.current.get(id);
    if (timer) clearTimeout(timer);
    notificationTimersRef.current.delete(id);
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }

  function rememberSavedVariant(
    variantKey: string | null | undefined,
    scanItemId: string,
    title: string | null
  ) {
    if (!variantKey) return;
    savedVariantsRef.current.set(variantKey, {
      timestamp: Date.now(),
      scanItemId,
      title,
    });
    if (savedVariantsRef.current.size > 100) {
      const oldest = savedVariantsRef.current.keys().next().value;
      if (oldest) savedVariantsRef.current.delete(oldest);
    }
  }

  async function undoDuplicateAdd(
    scanItemId: string,
    variantKey: string | null
  ) {
    try {
      const res = await fetch(`/api/scanning/mobile/${token}/save`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ undoScanItemId: scanItemId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        pushNotification({
          tone: "error",
          title: "Undo failed",
          message:
            json.error || "Remove the extra copy from inventory on desktop.",
        });
        return;
      }
      undoneScanIdsRef.current.add(scanItemId);
      allowDuplicateScanIdsRef.current.delete(scanItemId);
      failedSaveIdsRef.current.delete(scanItemId);
      autoSaveAttemptedRef.current.add(scanItemId);
      if (variantKey) {
        const entry = savedVariantsRef.current.get(variantKey);
        if (entry?.scanItemId === scanItemId) {
          savedVariantsRef.current.delete(variantKey);
        }
      }
      setRecent((prev) =>
        prev.map((r) =>
          r.scanItemId === scanItemId
            ? { ...r, status: "duplicate", detail: "Duplicate copy undone" }
            : r
        )
      );
      setServerSummary((prev) =>
        prev ? { ...prev, saved: Math.max(0, prev.saved - 1) } : prev
      );
      pushNotification({
        tone: "info",
        title: "Duplicate copy removed",
        message: "Inventory quantity was restored.",
      });
    } catch {
      pushNotification({
        tone: "error",
        title: "Undo failed",
        message: "Connection lost. Remove the extra copy from inventory on desktop.",
      });
    }
  }

  async function saveMatchedItem(
    scanItemId: string,
    options?: { allowDuplicateInSession?: boolean; meta?: ServerRecentItem }
  ): Promise<SaveOutcome> {
    if (saveInFlightRef.current.has(scanItemId)) return "skipped";
    const meta =
      options?.meta ?? pendingSaveMetaRef.current.get(scanItemId) ?? null;
    const allowDuplicate =
      options?.allowDuplicateInSession === true ||
      allowDuplicateScanIdsRef.current.has(scanItemId);
    const variantKey = meta?.variantKey ?? null;

    if (!allowDuplicate && duplicatePendingIdsRef.current.has(scanItemId)) {
      return "duplicate_prompt";
    }

    if (!allowDuplicate && variantKey) {
      const prior = savedVariantsRef.current.get(variantKey);
      if (
        prior &&
        prior.scanItemId !== scanItemId &&
        Date.now() - prior.timestamp < DUPLICATE_CONFIRM_WINDOW_MS
      ) {
        autoSaveAttemptedRef.current.add(scanItemId);
        duplicatePendingIdsRef.current.add(scanItemId);
        setDuplicatePrompt({
          scanItemId,
          cardName: meta?.cardName ?? null,
          existingScanItemId: prior.scanItemId,
          variantKey,
        });
        setRecent((prev) =>
          prev.map((r) =>
            r.scanItemId === scanItemId
              ? {
                  ...r,
                  status: "duplicate_pending",
                  detail: "Already scanned — add another copy?",
                }
              : r
          )
        );
        return "duplicate_prompt";
      }
    }

    if (options?.allowDuplicateInSession) {
      allowDuplicateScanIdsRef.current.add(scanItemId);
      duplicatePendingIdsRef.current.delete(scanItemId);
    }
    saveInFlightRef.current.add(scanItemId);
    setRecent((prev) =>
      prev.map((r) =>
        r.scanItemId === scanItemId
          ? { ...r, status: "matched", detail: "Saving to inventory…" }
          : r
      )
    );
    try {
      const res = await fetch(`/api/scanning/mobile/${token}/save`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scanItemIds: [scanItemId],
          ...(allowDuplicate ? { allowDuplicateInSession: true } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      const result = Array.isArray(json.results)
        ? (json.results[0] as
            | {
                scanItemId: string;
                status: string;
                inventoryItemId?: string | null;
                error?: string;
                variantKey?: string | null;
              }
            | undefined)
        : undefined;

      if (res.status === 409 && json.code === "DUPLICATE_IN_SESSION") {
        saveInFlightRef.current.delete(scanItemId);
        autoSaveAttemptedRef.current.add(scanItemId);
        duplicatePendingIdsRef.current.add(scanItemId);
        setDuplicatePrompt({
          scanItemId,
          cardName: meta?.cardName ?? null,
          existingScanItemId:
            typeof json.existingScanItemId === "string"
              ? json.existingScanItemId
              : null,
          variantKey:
            typeof json.variantKey === "string" ? json.variantKey : variantKey,
        });
        setRecent((prev) =>
          prev.map((r) =>
            r.scanItemId === scanItemId
              ? {
                  ...r,
                  status: "duplicate_pending",
                  detail: "Already scanned — add another copy?",
                }
              : r
          )
        );
        return "duplicate_prompt";
      }

      if (
        res.ok &&
        result &&
        (result.status === "added" || result.status === "already_added")
      ) {
        saveInFlightRef.current.delete(scanItemId);
        failedSaveIdsRef.current.delete(scanItemId);
        const savedVariantKey =
          (typeof result.variantKey === "string" ? result.variantKey : null) ??
          variantKey;
        if (result.status === "added") {
          rememberSavedVariant(savedVariantKey, scanItemId, meta?.cardName ?? null);
        }
        setRecent((prev) =>
          prev.map((r) =>
            r.scanItemId === scanItemId
              ? {
                  ...r,
                  status: "saved",
                  detail: "Added to inventory",
                  inventoryItemId: result.inventoryItemId ?? r.inventoryItemId,
                }
              : r
          )
        );
        setServerSummary((prev) =>
          prev
            ? {
                ...prev,
                saved:
                  result.status === "added" ? prev.saved + 1 : prev.saved,
              }
            : prev
        );
        const duplicateConfirmed =
          allowDuplicate && result.status === "added";
        if (!savedNotifiedRef.current.has(scanItemId)) {
          savedNotifiedRef.current.add(scanItemId);
          const metaForNote = pendingSaveMetaRef.current.get(scanItemId) ?? meta;
          pushNotification(
            {
              tone: "success",
              title: duplicateConfirmed
                ? "Extra copy added"
                : "Added to Inventory",
              message:
                result.status === "already_added"
                  ? "Inventory already had this card. No duplicate was created."
                  : duplicateConfirmed
                    ? "Added another copy. Use Undo if this was a mistake."
                    : "Inventory was updated successfully.",
              cardName: metaForNote?.cardName,
              setName: metaForNote?.setName,
              cardNumber: metaForNote?.cardNumber,
              rarity: metaForNote?.rarity,
              finish: metaForNote?.finish,
              imageUrl: metaForNote?.frontImageUrl,
              ...(duplicateConfirmed
                ? {
                    actionLabel: "Undo",
                    onAction: () => {
                      void undoDuplicateAdd(scanItemId, savedVariantKey);
                    },
                  }
                : {}),
            },
            duplicateConfirmed ? 6000 : 3000
          );
        }
        return result.status === "added" ? "added" : "already_added";
      }

      const reason =
        result?.status === "needs_review"
          ? result.error || "This card needs review before it can be saved."
          : result?.error || json.error || "Inventory save failed. No changes were made.";
      saveInFlightRef.current.delete(scanItemId);
      if (result?.status === "needs_review") {
        // Review items are terminal on mobile. Do not queue them for retry.
        failedSaveIdsRef.current.delete(scanItemId);
        setRecent((prev) =>
          prev.map((r) =>
            r.scanItemId === scanItemId
              ? { ...r, status: "needs_review", detail: reason }
              : r
          )
        );
        if (!reviewNotifiedRef.current.has(scanItemId)) {
          reviewNotifiedRef.current.add(scanItemId);
          const metaForNote = pendingSaveMetaRef.current.get(scanItemId) ?? meta;
          pushNotification({
            tone: "warning",
            title: "Needs Review",
            message: reason,
            cardName: metaForNote?.cardName,
            setName: metaForNote?.setName,
            cardNumber: metaForNote?.cardNumber,
            rarity: metaForNote?.rarity,
            finish: metaForNote?.finish,
            imageUrl: metaForNote?.frontImageUrl,
          });
        }
        return "needs_review";
      } else {
        autoSaveAttemptedRef.current.delete(scanItemId);
        failedSaveIdsRef.current.add(scanItemId);
        setRecent((prev) =>
          prev.map((r) =>
            r.scanItemId === scanItemId
              ? { ...r, status: "save_failed", detail: reason }
              : r
          )
        );
        const metaForNote = pendingSaveMetaRef.current.get(scanItemId) ?? meta;
        pushNotification({
          tone: "error",
          title: "Saved to inventory failed",
          message: `${reason} Tap Retry in the scan list.`,
          cardName: metaForNote?.cardName,
          setName: metaForNote?.setName,
          cardNumber: metaForNote?.cardNumber,
          imageUrl: metaForNote?.frontImageUrl,
        });
        return "failed";
      }
    } catch {
      saveInFlightRef.current.delete(scanItemId);
      autoSaveAttemptedRef.current.delete(scanItemId);
      failedSaveIdsRef.current.add(scanItemId);
      setRecent((prev) =>
        prev.map((r) =>
          r.scanItemId === scanItemId
            ? {
                ...r,
                status: "save_failed",
                detail: "Connection lost. Save is pending and will retry.",
              }
            : r
        )
      );
      const metaForNote = pendingSaveMetaRef.current.get(scanItemId) ?? meta;
      pushNotification({
        tone: "error",
        title: "Inventory save pending",
        message: "Connection was interrupted. The card will retry automatically.",
        cardName: metaForNote?.cardName,
        setName: metaForNote?.setName,
        cardNumber: metaForNote?.cardNumber,
        imageUrl: metaForNote?.frontImageUrl,
      });
      return "failed";
    }
  }

  function retryFailedSaves() {
    for (const id of Array.from(failedSaveIdsRef.current)) {
      if (!autoSaveAttemptedRef.current.has(id)) {
        autoSaveAttemptedRef.current.add(id);
        void saveMatchedItem(id);
      }
    }
  }

  function retryPendingUploads() {
    for (const [entryId] of Array.from(retryTasksRef.current)) {
      if (!queuedEntryIdsRef.current.has(entryId)) {
        retryUpload(entryId);
      }
    }
  }

  function readSyncCursor(): string | null {
    if (!cursorInitializedRef.current) {
      cursorInitializedRef.current = true;
      try {
        cursorRef.current = window.sessionStorage.getItem(
          `deckledger-mobile-sync-cursor:${token}`
        );
      } catch {
        cursorRef.current = null;
      }
    }
    return cursorRef.current;
  }

  function writeSyncCursor(cursor: string | null) {
    cursorRef.current = cursor;
    try {
      const key = `deckledger-mobile-sync-cursor:${token}`;
      if (cursor) window.sessionStorage.setItem(key, cursor);
      else window.sessionStorage.removeItem(key);
    } catch {
      // Session storage can be unavailable in private browsing modes.
    }
  }

  function syncPendingMatches(): Promise<{
    cursor: string | null;
    processed: number;
    stopped: boolean;
  }> {
    if (syncInFlightRef.current) return syncInFlightRef.current;
    const promise = (async () => {
      try {
        const result = await runCursorSync({
          token,
          cursor: readSyncCursor(),
          processItem: async (item) => {
            pendingSaveMetaRef.current.set(item.id, item);
            const outcome = await saveMatchedItem(item.id, { meta: item });
            if (
              outcome === "duplicate_prompt" ||
              outcome === "failed" ||
              outcome === "skipped"
            ) {
              return "stop";
            }
            return "done";
          },
        });
        writeSyncCursor(result.cursor);
        return result;
      } catch {
        setOnline(false);
        return { cursor: readSyncCursor(), processed: 0, stopped: true };
      }
    })();
    syncInFlightRef.current = promise;
    void promise.finally(() => {
      if (syncInFlightRef.current === promise) syncInFlightRef.current = null;
    });
    return promise;
  }

  function waitForCondition(
    predicate: () => boolean,
    timeoutMs = 20000,
    intervalMs = 150
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const startedAt = Date.now();
      const tick = () => {
        if (predicate()) {
          resolve(true);
          return;
        }
        if (Date.now() - startedAt >= timeoutMs) {
          resolve(false);
          return;
        }
        window.setTimeout(tick, intervalMs);
      };
      tick();
    });
  }

  async function drainUploadsForEnd(): Promise<boolean> {
    if (online) retryPendingUploads();
    let idle = await waitForCondition(
      () => queueRef.current.length === 0 && activeWorkersRef.current === 0
    );
    if (!idle) return false;
    if (retryTasksRef.current.size > 0 && online) {
      retryPendingUploads();
      idle = await waitForCondition(
        () => queueRef.current.length === 0 && activeWorkersRef.current === 0
      );
    }
    return idle && retryTasksRef.current.size === 0;
  }

  async function flushMatchesForEnd(): Promise<{
    stopped: boolean;
    reason?: "duplicate" | "failed" | "network";
  }> {
    if (syncInFlightRef.current) {
      await syncInFlightRef.current;
    }
    const result = await syncPendingMatches();
    if (!result.stopped) return { stopped: false };
    if (failedSaveIdsRef.current.size > 0) {
      return { stopped: true, reason: "failed" };
    }
    if (!online) return { stopped: true, reason: "network" };
    return { stopped: true, reason: "duplicate" };
  }

  async function drainSavesForEnd(): Promise<boolean> {
    if (failedSaveIdsRef.current.size > 0 && online) {
      for (const id of Array.from(failedSaveIdsRef.current)) {
        autoSaveAttemptedRef.current.delete(id);
      }
      retryFailedSaves();
    }
    let idle = await waitForCondition(
      () => saveInFlightRef.current.size === 0
    );
    if (!idle) return false;
    if (failedSaveIdsRef.current.size > 0 && online) {
      for (const id of Array.from(failedSaveIdsRef.current)) {
        autoSaveAttemptedRef.current.delete(id);
      }
      retryFailedSaves();
      idle = await waitForCondition(
        () => saveInFlightRef.current.size === 0
      );
    }
    return idle && saveInFlightRef.current.size === 0 && failedSaveIdsRef.current.size === 0;
  }

  function syncServerRecentItems(serverItems: ServerRecentItem[] | undefined) {
    if (!Array.isArray(serverItems) || serverItems.length === 0) return;
    const isFirstSync = !initialSyncDoneRef.current;

    const latestCompleted = serverItems.find(
      (item) =>
        item.status === "matched" ||
        item.status === "added_to_inventory" ||
        item.status === "needs_review"
    );
    if (latestCompleted) {
      setLatestRecognized(latestCompleted);
    }

    const mapStatus = (srv: ServerRecentItem): {
      status: RecentUpload["status"];
      detail: string;
    } => {
      if (srv.status === "added_to_inventory") {
        return { status: "saved", detail: "Added to inventory" };
      }
      if (srv.status === "matched") {
        return {
          status: "matched",
          detail:
            [srv.cardName, srv.setName, srv.cardNumber ? `#${srv.cardNumber}` : null]
              .filter(Boolean)
              .join(" · ") || "Identified · Saving to inventory…",
        };
      }
      if (srv.status === "needs_review") {
        return {
          status: "needs_review",
          detail: srv.cardName
            ? `Needs review: ${srv.cardName}`
            : srv.reviewReason || "Needs review on desktop",
        };
      }
      if (srv.status === "failed") {
        return { status: "error", detail: srv.reviewReason || "Recognition failed" };
      }
      if (srv.status === "queued") {
        return { status: "queued", detail: "Queued — waiting to process" };
      }
      return { status: "processing", detail: "Identifying card…" };
    };

    for (const srv of serverItems) {
      if (undoneScanIdsRef.current.has(srv.id)) continue;
      if (srv.status === "matched") {
        // Auto-save work comes from the cursor sync endpoint. The recent list
        // only provides display metadata and notifications.
        pendingSaveMetaRef.current.set(srv.id, srv);
      } else if (srv.status === "needs_review") {
        pendingSaveMetaRef.current.set(srv.id, srv);
        if (!isFirstSync && !reviewNotifiedRef.current.has(srv.id)) {
          reviewNotifiedRef.current.add(srv.id);
          pushNotification({
            tone: "warning",
            title: "Needs Review",
            message:
              srv.reviewReason ||
              "Confidence is low. Confirm this card on desktop before saving.",
            cardName: srv.cardName,
            setName: srv.setName,
            cardNumber: srv.cardNumber,
            rarity: srv.rarity,
            finish: srv.finish,
            imageUrl: srv.frontImageUrl,
          });
        }
      } else if (srv.status === "failed") {
        if (!isFirstSync && !failedNotifiedRef.current.has(srv.id)) {
          failedNotifiedRef.current.add(srv.id);
          pushNotification({
            tone: "error",
            title: "Scan failed",
            message: srv.reviewReason || "Recognition failed. Try the card again.",
            cardName: srv.cardName,
            imageUrl: srv.frontImageUrl,
          });
        }
      } else if (srv.status === "added_to_inventory") {
        savedNotifiedRef.current.add(srv.id);
        autoSaveAttemptedRef.current.add(srv.id);
      }
    }

    const byId = new Map(serverItems.map((item) => [item.id, item]));
    setRecent((prev) => {
      const mapped = prev.map((entry) => {
        if (!entry.scanItemId) return entry;
        const srv = byId.get(entry.scanItemId);
        if (!srv) return entry;
        if (undoneScanIdsRef.current.has(srv.id)) return entry;
        // Never downgrade a locally confirmed saved item on a stale response.
        if (entry.status === "saved" && srv.status !== "added_to_inventory") {
          return entry;
        }
        const mappedStatus = mapStatus(srv);
        return {
          ...entry,
          status: mappedStatus.status,
          detail: mappedStatus.detail,
          cardName: srv.cardName,
          setName: srv.setName,
          cardNumber: srv.cardNumber,
          rarity: srv.rarity,
          finish: srv.finish,
          confidenceScore: srv.confidenceScore,
          frontImageUrl: srv.frontImageUrl,
          inventoryItemId: srv.inventoryItemId,
        };
      });
      const existingScanIds = new Set(
        mapped.map((e) => e.scanItemId).filter(Boolean)
      );
      const additions: RecentUpload[] = serverItems
        .filter(
          (srv) =>
            !existingScanIds.has(srv.id) &&
            !undoneScanIdsRef.current.has(srv.id)
        )
        .map((srv) => {
          const mappedStatus = mapStatus(srv);
          return {
            id: `srv-${srv.id}`,
            scanItemId: srv.id,
            fileName: srv.cardName || "Scanned card",
            status: mappedStatus.status,
            detail: mappedStatus.detail,
            cardName: srv.cardName,
            setName: srv.setName,
            cardNumber: srv.cardNumber,
            rarity: srv.rarity,
            finish: srv.finish,
            confidenceScore: srv.confidenceScore,
            frontImageUrl: srv.frontImageUrl,
            inventoryItemId: srv.inventoryItemId,
          };
        });
      return [...additions, ...mapped].slice(0, 40);
    });
    initialSyncDoneRef.current = true;
  }

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setLoadError(null);
      setAuthRequired(false);
      try {
        const res = await fetch(`/api/scanning/mobile/${token}`);
        if (res.status === 401) {
          if (active) {
            setAuthRequired(true);
            setLoadState("auth_required");
          }
          return;
        }
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (active) {
            setLoadError(json.error || "Session unavailable.");
            setLoadState(
              res.status === 410 || res.status === 404
                ? "session_expired"
                : res.status >= 500
                  ? "configuration_required"
                  : "connection_failed"
            );
          }
          return;
        }
        if (active) {
          setSession(json.session);
          if (json.pendingFinishItem) {
            setPendingFinish(json.pendingFinishItem);
          }
          syncServerRecentItems(json.recentItems);
          if (json.summary) setServerSummary(json.summary);
          setLoadState("ready");
          void syncPendingMatches();
        }
      } catch {
        if (active) {
          setLoadError("Could not connect to scanning session.");
          setLoadState("connection_failed");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [token, reloadKey]);

  useEffect(() => {
    let active = true;
    fetch("/api/settings/preferences")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!active || !json?.preferences) return;
        setPreferences(json.preferences);
        const defaultGame = getDefaultGamePreference(json.preferences);
        if (defaultGame !== "auto") {
          setGameHint((current) => (current === "auto" ? defaultGame : current));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => {
      setOnline(navigator.onLine);
      setSecureContext(window.isSecureContext);
    }, 0);
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.clearTimeout(initial);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  // Single lifecycle path for pagehide, tab backgrounding, bfcache restore,
  // and unmount. Every path goes through stopCamera().
  useEffect(() => {
    isMountedRef.current = true;

    const handlePageHide = () => {
      const wasActive =
        hasLiveVideoTrack(streamRef.current) || shouldResumeCameraRef.current;
      stopCamera({ preserveResumeIntent: wasActive });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        const wasActive =
          hasLiveVideoTrack(streamRef.current) || shouldResumeCameraRef.current;
        stopCamera({ preserveResumeIntent: wasActive });
        return;
      }

      if (
        document.visibilityState === "visible" &&
        shouldResumeCameraRef.current &&
        !sessionEnded &&
        !scanPaused &&
        !endingSession &&
        !hasLiveVideoTrack(streamRef.current)
      ) {
        void startCamera();
      }
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (
        event.persisted &&
        shouldResumeCameraRef.current &&
        !sessionEnded &&
        !scanPaused &&
        !endingSession &&
        !hasLiveVideoTrack(streamRef.current)
      ) {
        void startCamera();
      }
    };

    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("pageshow", handlePageShow);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      isMountedRef.current = false;
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("pageshow", handlePageShow);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      stopCamera();
    };
  }, [endingSession, scanPaused, sessionEnded, startCamera, stopCamera]);

  const hasProcessingItems = recent.some(
    (r) =>
      r.status === "processing" ||
      r.status === "queued" ||
      r.status === "uploading" ||
      r.status === "matched" ||
      r.status === "duplicate_pending" ||
      r.status === "save_failed"
  );

  // Poll faster (2s) while cards are being identified or saved.
  useEffect(() => {
    const sessionId = session?.id;
    if (!sessionId || loadState !== "ready" || sessionEnded) return;
    let cancelled = false;
    const pollMs = hasProcessingItems || inFlightCount > 0 ? 2000 : 10000;
    const timer = setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch(`/api/scanning/mobile/${token}`);
        if (cancelled) return;
        if (res.status === 401) {
          setAuthRequired(true);
          setLoadState("auth_required");
          return;
        }
        const json = await res.json().catch(() => ({}));
        if (res.status === 410 || res.status === 404) {
          setSession(null);
          setLoadError(json.error || "This scanning session has ended.");
          setLoadState("session_expired");
          return;
        }
        if (res.ok && json.session) {
          setSession(json.session);
          if (json.pendingFinishItem) {
            setPendingFinish((curr) => curr ?? json.pendingFinishItem);
          }
          syncServerRecentItems(json.recentItems);
          if (json.summary) setServerSummary(json.summary);
          setOnline(true);
          void syncPendingMatches();
        }
      } catch {
        if (!cancelled) setOnline(false);
      }
    }, pollMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [token, session?.id, loadState, hasProcessingItems, inFlightCount, sessionEnded]);

  // Attach the stream only after React has rendered the video element.
  useEffect(() => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!cameraActive || !video || !stream) return;

    video.srcObject = stream;
    const markReady = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setVideoReady(true);
        setStreamResolution(`${video.videoWidth}×${video.videoHeight}`);
      }
    };
    video.addEventListener("loadedmetadata", markReady);
    if (video.readyState >= 1) markReady();
    video.play().catch(() => {
      setCameraError(
        "Camera preview could not start. Tap Open Continuous Camera again."
      );
    });

    return () => {
      video.removeEventListener("loadedmetadata", markReady);
    };
  }, [cameraActive]);

  // Live lightweight frame quality probe + optional steady auto-capture
  useEffect(() => {
    if (!cameraActive || !videoReady || session?.can_upload === false) {
      return;
    }
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const video = videoRef.current;
      if (!video || video.videoWidth === 0 || capturingRef.current) return;
      const probe = analyzeSourceImageQuality(
        video,
        video.videoWidth,
        video.videoHeight
      );
      if (!probe) return;
      setLiveQuality(probe.quality);

      if (!autoCaptureEnabled || scanPausedRef.current || sessionEnded) {
        stableGoodFramesRef.current = 0;
        prevProbeHashRef.current = probe.dhash;
        return;
      }

      const movedDist = hammingDistanceHex(prevProbeHashRef.current, probe.dhash);
      prevProbeHashRef.current = probe.dhash;

      if (probe.quality.ok && movedDist <= 6) {
        stableGoodFramesRef.current += 1;
      } else {
        stableGoodFramesRef.current = 0;
      }

      const now = Date.now();
      const sameAsLastCaptured =
        lastAutoCapturedHashRef.current &&
        hammingDistanceHex(lastAutoCapturedHashRef.current, probe.dhash) <= 10;

      if (
        stableGoodFramesRef.current >= 2 &&
        !sameAsLastCaptured &&
        now - lastAutoCaptureAtRef.current >= 2200 &&
        queueRef.current.length < MAX_BOUNDED_QUEUE_SIZE
      ) {
        stableGoodFramesRef.current = 0;
        lastAutoCapturedHashRef.current = probe.dhash;
        lastAutoCaptureAtRef.current = now;
        void captureLiveFrame({ fromAutoCapture: true });
      }
    }, 450);

    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraActive, videoReady, autoCaptureEnabled, session?.can_upload, sessionEnded]);

  function drainQueue() {
    const MAX_WORKERS = 2;
    while (activeWorkersRef.current < MAX_WORKERS && queueRef.current.length > 0) {
      const task = queueRef.current.shift();
      if (!task) break;

      activeWorkersRef.current += 1;
      setInFlightCount(activeWorkersRef.current + queueRef.current.length);

      (async () => {
        setRecent((prev) =>
          prev.map((r) =>
            r.id === task.entryId ? { ...r, status: "uploading", detail: "Uploading..." } : r
          )
        );
        let fingerprint: string | null = null;
        try {
          const optimized = await optimizeCardImageForUpload(task.file, {
            preserveOriginalIfAlreadySized: true,
          });
          fingerprint = optimized.fingerprint;

          if (seenFingerprintsRef.current.has(optimized.fingerprint)) {
            retryTasksRef.current.delete(task.entryId);
            setRecent((prev) =>
              prev.map((r) =>
                r.id === task.entryId
                  ? {
                      ...r,
                      status: "duplicate",
                      detail: "Duplicate capture skipped",
                    }
                  : r
              )
            );
            return;
          }
          seenFingerprintsRef.current.add(optimized.fingerprint);
          if (seenFingerprintsRef.current.size > 250) {
            const oldest = seenFingerprintsRef.current.values().next().value;
            if (oldest) seenFingerprintsRef.current.delete(oldest);
          }
          retryTasksRef.current.set(task.entryId, task);

          const fd = new FormData();
          fd.append("front", optimized.file);
          fd.append("clientScanId", task.entryId);
          fd.append("captureMethod", task.captureMethod);
          const dims =
            task.captureDimensions ||
            (optimized.outputWidth && optimized.outputHeight
              ? `${optimized.outputWidth}x${optimized.outputHeight}`
              : undefined);
          if (dims) fd.append("captureDimensions", dims);
          if (task.backFile) {
            const optBack = await optimizeCardImageForUpload(task.backFile, {
              preserveOriginalIfAlreadySized: true,
            });
            fd.append("back", optBack.file);
          }
          if (task.gameHint !== "auto") fd.append("gameHint", task.gameHint);

          const res = await fetch(`/api/scanning/mobile/${token}`, {
            method: "POST",
            body: fd,
          });
          const json = await res.json().catch(() => ({}));

          if (!res.ok) {
            seenFingerprintsRef.current.delete(optimized.fingerprint);
            setRecent((prev) =>
              prev.map((r) =>
                r.id === task.entryId
                  ? { ...r, status: "error", detail: json.error || "Upload failed" }
                  : r
              )
            );
          } else if (json.duplicate) {
            retryTasksRef.current.delete(task.entryId);
            setRecent((prev) =>
              prev.map((r) =>
                r.id === task.entryId
                  ? {
                      ...r,
                      scanItemId: json.scanItemId,
                      status: "duplicate",
                      detail: json.message || "Duplicate skipped",
                    }
                  : r
              )
            );
          } else {
            retryTasksRef.current.delete(task.entryId);
            setRecent((prev) =>
              prev.map((r) =>
                r.id === task.entryId
                  ? {
                      ...r,
                      scanItemId: json.scanItemId,
                      status: "processing",
                      detail: "Uploaded · Identifying card...",
                    }
                  : r
              )
            );
            setSession((prev) =>
              prev ? { ...prev, total_items: prev.total_items + 1 } : prev
            );
          }
        } catch {
          if (fingerprint) seenFingerprintsRef.current.delete(fingerprint);
          setRecent((prev) =>
            prev.map((r) =>
              r.id === task.entryId
                ? {
                    ...r,
                    status: "error",
                    detail: "Connection lost. Pending — retry automatically.",
                  }
                : r
            )
          );
        } finally {
          queuedEntryIdsRef.current.delete(task.entryId);
          activeWorkersRef.current -= 1;
          setInFlightCount(activeWorkersRef.current + queueRef.current.length);
          drainQueue();
        }
      })();
    }
  }

  function enqueueFiles(
    files: File[],
    meta?: { captureMethod?: string; captureDimensions?: string }
  ) {
    if (session?.can_upload === false) return;
    const imageFiles = files.filter((f) => f.type.startsWith("image/"));
    if (imageFiles.length === 0) return;

    const availableSlots = Math.max(
      0,
      MAX_BOUNDED_QUEUE_SIZE - queueRef.current.length
    );
    if (availableSlots === 0) {
      setCameraError(
        "Upload queue is full (25 cards). Wait a few seconds for pending uploads to finish."
      );
      return;
    }

    const accepted = imageFiles.slice(0, availableSlots);
    const currentBack = accepted.length === 1 ? backFile : null;
    if (currentBack) setBackFile(null);

    const method = meta?.captureMethod ?? "gallery_upload";

    for (const file of accepted) {
      const entryId = createUploadEntryId();
      queuedEntryIdsRef.current.add(entryId);
      setRecent((prev) => [
        {
          id: entryId,
          fileName: file.name,
          captureMethod: method,
          captureDimensions: meta?.captureDimensions,
          status: "queued",
          detail: "Queued for upload",
        },
        ...prev,
      ]);
      queueRef.current.push({
        entryId,
        file,
        backFile: currentBack,
        gameHint,
        captureMethod: method,
        captureDimensions: meta?.captureDimensions,
      });
    }
    setInFlightCount(activeWorkersRef.current + queueRef.current.length);
    drainQueue();
  }

  function retryUpload(entryId: string) {
    const task = retryTasksRef.current.get(entryId);
    if (!task || queuedEntryIdsRef.current.has(entryId)) return;
    queuedEntryIdsRef.current.add(entryId);
    setRecent((prev) =>
      prev.map((r) =>
        r.id === entryId ? { ...r, status: "queued", detail: "Retrying..." } : r
      )
    );
    queueRef.current.push(task);
    setInFlightCount(activeWorkersRef.current + queueRef.current.length);
    drainQueue();
  }

  async function runMultiAngleFinishVerification() {
    if (!pendingFinish || !videoRef.current || !videoReady || verifyingFinish) return;
    setVerifyingFinish(true);
    setFinishVerifyMsg("Gently tilt the card...");
    try {
      const video = videoRef.current;
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 960 / Math.max(1, video.videoWidth));
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");

      const blobs: Blob[] = [];
      for (let i = 0; i < 4; i += 1) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", 0.9)
        );
        if (blob) blobs.push(blob);
        if (i < 3) await new Promise((r) => setTimeout(r, 300));
      }

      const fd = new FormData();
      fd.append("qrToken", token);
      blobs.forEach((b, idx) => fd.append("frames", b, `tilt-${idx}.jpg`));

      const res = await fetch(
        `/api/scanning/items/${pendingFinish.id}/verify-finish`,
        { method: "POST", body: fd }
      );
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.verified && json.finish) {
        setFinishVerifyMsg(`Verified finish: ${json.finish}`);
        setPendingFinish(null);
      } else {
        setFinishVerifyMsg("Still uncertain — select the finish manually below.");
        setShowManualFinishPicker(true);
      }
    } catch {
      setFinishVerifyMsg("Could not capture tilt frames — select manually.");
      setShowManualFinishPicker(true);
    } finally {
      setVerifyingFinish(false);
    }
  }

  async function selectManualFinishOnMobile(finishValue: string) {
    if (!pendingFinish) return;
    setVerifyingFinish(true);
    try {
      const fd = new FormData();
      fd.append("qrToken", token);
      fd.append("manualFinish", finishValue);
      const res = await fetch(
        `/api/scanning/items/${pendingFinish.id}/verify-finish`,
        { method: "POST", body: fd }
      );
      if (res.ok) {
        setFinishVerifyMsg(`Confirmed finish: ${finishValue}`);
        setPendingFinish(null);
        setShowManualFinishPicker(false);
      }
    } finally {
      setVerifyingFinish(false);
    }
  }

  useEffect(() => {
    return () => {
      if (lastCaptureUrlRef.current) {
        URL.revokeObjectURL(lastCaptureUrlRef.current);
        lastCaptureUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const stored = window.localStorage.getItem("deckledger-mobile-feedback");
        if (stored === "off") setFeedbackEnabled(false);
      } catch {
        // Ignore unavailable storage.
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    scanPausedRef.current = scanPaused;
  }, [scanPaused]);

  useEffect(() => {
    feedbackEnabledRef.current = feedbackEnabled;
  }, [feedbackEnabled]);

  // Recover pending uploads and inventory saves when the connection returns.
  useEffect(() => {
    if (!online || !session || sessionEnded) return;
    const timer = window.setTimeout(() => {
      retryPendingUploads();
      retryFailedSaves();
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online, session?.id, sessionEnded]);

  useEffect(() => {
    return () => {
      for (const timer of notificationTimersRef.current.values()) {
        clearTimeout(timer);
      }
      notificationTimersRef.current.clear();
      try {
        void audioContextRef.current?.close();
      } catch {
        // Ignore audio cleanup errors.
      }
    };
  }, []);

  function toggleFeedback() {
    setFeedbackEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(
          "deckledger-mobile-feedback",
          next ? "on" : "off"
        );
      } catch {
        // Ignore unavailable storage.
      }
      return next;
    });
  }

  function toggleScanPause() {
    if (endingSession || sessionEnded) return;
    stableGoodFramesRef.current = 0;
    if (scanPaused || scanPausedRef.current) {
      resumeMobileScan({ scanPausedRef, setScanPaused });
      void startCamera();
      return;
    }
    pauseMobileScan({ scanPausedRef, setScanPaused });
    stopCamera();
  }

  function openContinuousCamera() {
    if (scanPaused || scanPausedRef.current) {
      resumeMobileScan({ scanPausedRef, setScanPaused });
    }
    void startCamera();
  }

  function confirmDuplicateCopy() {
    const prompt = duplicatePrompt;
    if (!prompt) return;
    setDuplicatePrompt(null);
    void saveMatchedItem(prompt.scanItemId, {
      allowDuplicateInSession: true,
    }).then(() => {
      void syncPendingMatches();
    });
  }

  async function discardDuplicateCopy() {
    const prompt = duplicatePrompt;
    if (!prompt) return;
    setDuplicatePrompt(null);
    duplicatePendingIdsRef.current.delete(prompt.scanItemId);
    try {
      const res = await fetch(`/api/scanning/mobile/${token}/save`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ discardScanItemIds: [prompt.scanItemId] }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCameraError(json.error || "Could not discard the duplicate scan.");
        return;
      }
      autoSaveAttemptedRef.current.add(prompt.scanItemId);
      failedSaveIdsRef.current.delete(prompt.scanItemId);
      reviewNotifiedRef.current.add(prompt.scanItemId);
      setRecent((prev) =>
        prev.map((r) =>
          r.scanItemId === prompt.scanItemId
            ? { ...r, status: "duplicate", detail: "Duplicate discarded" }
            : r
        )
      );
      pushNotification({
        tone: "info",
        title: "Duplicate discarded",
        message: "The card was not added again.",
        cardName: prompt.cardName,
      });
      void syncPendingMatches();
    } catch {
      setCameraError(
        "Connection lost. Could not discard the duplicate scan. Try again."
      );
    }
  }

  async function handleEndSession() {
    if (endingSession) return;
    setEndingSession(true);
    setEndSessionFailed(false);
    setEndSessionError(null);
    setCameraError(null);
    setEndingStatus("Finishing remaining scans...");
    endingSessionRef.current = true;
    scanPausedRef.current = true;
    stableGoodFramesRef.current = 0;
    stopCamera();
    try {
      const result = await endMobileSessionWithDrain({
        token,
        drainUploads: drainUploadsForEnd,
        flushMatches: flushMatchesForEnd,
        waitForSaves: drainSavesForEnd,
        onProgress: (message) => setEndingStatus(message),
      });
      if (!result.ok) {
        releasePauseAfterEnd({ scanPausedRef, setScanPaused }, false);
        setEndSessionError(result.error);
        pushNotification({
          tone: "error",
          title: "Could not end session",
          message: result.error,
        });
        setEndSessionFailed(true);
        return;
      }
      pauseMobileScan({ scanPausedRef, setScanPaused });
      setSessionEnded(true);
      setSummaryOpen(true);
      if (result.summary) setServerSummary(result.summary);
      setSession((prev) =>
        prev
          ? {
              ...prev,
              status: "completed",
              can_upload: false,
              total_items: result.summary?.totalScans ?? prev.total_items,
              needs_review_items:
                result.summary?.needsReview ?? prev.needs_review_items,
            }
          : prev
      );
    } catch {
      releasePauseAfterEnd({ scanPausedRef, setScanPaused }, false);
      const message =
        "Connection lost. Could not end the session. Check your connection, then tap Retry end session.";
      setEndSessionError(message);
      pushNotification({
        tone: "error",
        title: "Could not end session",
        message,
      });
      setEndSessionFailed(true);
    } finally {
      endingSessionRef.current = false;
      setEndingSession(false);
      setEndingStatus(null);
    }
  }

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track?.applyConstraints || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
      setTorchOn(false);
    }
  }

  function recordLastCapture(
    file: File,
    width: number,
    height: number,
    method: string
  ) {
    if (lastCaptureUrlRef.current) {
      URL.revokeObjectURL(lastCaptureUrlRef.current);
    }
    const url = URL.createObjectURL(file);
    lastCaptureUrlRef.current = url;
    setLastCapture({ url, width, height, method, name: file.name });
  }

  async function handlePickedFiles(fileList: FileList | null, method: string) {
    if (!fileList?.length || session?.can_upload === false) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) return;

    const accepted: File[] = [];
    let firstBad: RejectedCapture | null = null;
    let firstAccepted: { file: File; width: number; height: number } | null = null;

    for (const file of files) {
      let dims: string | undefined;
      let width = 0;
      let height = 0;
      let badReport: ClientImageQualityReport | null = null;
      if (typeof createImageBitmap !== "undefined") {
        try {
          const bitmap = await createImageBitmap(file, {
            imageOrientation: "from-image",
          });
          width = bitmap.width;
          height = bitmap.height;
          dims = `${width}x${height}`;
          const probe = analyzeSourceImageQuality(bitmap, width, height);
          bitmap.close();
          if (probe && !probe.quality.ok) badReport = probe.quality;
        } catch {
          // Format cannot be probed here; let the server validate it.
        }
      }
      if (badReport) {
        if (!firstBad) {
          firstBad = {
            file,
            message: badReport.userMessage,
            captureMethod: method,
            captureDimensions: dims,
          };
        }
        continue;
      }
      if (!firstAccepted) firstAccepted = { file, width, height };
      accepted.push(file);
    }

    if (firstBad) setRejectedCapture(firstBad);
    if (firstAccepted) {
      recordLastCapture(
        firstAccepted.file,
        firstAccepted.width,
        firstAccepted.height,
        method
      );
    }
    if (accepted.length > 0) {
      enqueueFiles(accepted, { captureMethod: method });
    }
  }

  function selectScanMode(mode: MobileScanMode) {
    if (mode === scanMode) return;
    setScanMode(mode);
    resumeMobileScan({ scanPausedRef, setScanPaused });
    if (mode === "quality") {
      setAutoCaptureEnabled(false);
      stopCamera();
      return;
    }
    void startCamera();
  }

  useEffect(() => {
    if (
      autoStartedRef.current ||
      scanMode !== "continuous" ||
      !preferences.continuousMobileScanning ||
      loadState !== "ready" ||
      !session ||
      session.can_upload === false ||
      cameraActive ||
      cameraStarting
    ) {
      return;
    }
    autoStartedRef.current = true;
    startCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    scanMode,
    preferences.continuousMobileScanning,
    loadState,
    session?.id,
    session?.can_upload,
  ]);

  async function captureLiveFrame(options?: { fromAutoCapture?: boolean }) {
    const video = videoRef.current;
    if (
      scanPausedRef.current ||
      endingSessionRef.current ||
      sessionEnded ||
      !videoReady ||
      capturingRef.current ||
      session?.can_upload === false ||
      !video ||
      video.videoWidth === 0
    ) {
      return;
    }

    capturingRef.current = true;
    setCapturing(true);
    setRejectedCapture(null);

    try {
      const uniqueName = `card-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.jpg`;
      let capturedBlob: Blob | null = null;
      let captureMethod = "video_full_res";
      let captureW = video.videoWidth;
      let captureH = video.videoHeight;

      // 1. Prefer genuine full-resolution still capture (ImageCapture.takePhoto),
      // asking the browser for the largest photo size the camera reports.
      const track = streamRef.current?.getVideoTracks()[0];
      const ImageCaptureCtor = (
        window as unknown as {
          ImageCapture?: new (t: MediaStreamTrack) => BrowserImageCapture;
        }
      ).ImageCapture;

      if (track && ImageCaptureCtor) {
        try {
          const ic = new ImageCaptureCtor(track);
          if (typeof ic.takePhoto === "function") {
            let photoBlob: Blob | null = null;
            let photoSettings: Record<string, unknown> | undefined;
            try {
              const photoCaps = await ic.getPhotoCapabilities?.();
              const wMax = photoCaps?.imageWidth?.max;
              const hMax = photoCaps?.imageHeight?.max;
              if (
                typeof wMax === "number" &&
                typeof hMax === "number" &&
                wMax > 0 &&
                hMax > 0
              ) {
                photoSettings = { imageWidth: wMax, imageHeight: hMax };
              }
            } catch {
              photoSettings = undefined;
            }
            try {
              photoBlob = photoSettings
                ? await ic.takePhoto(photoSettings)
                : await ic.takePhoto();
            } catch (settingsErr) {
              if (photoSettings) {
                photoBlob = await ic.takePhoto();
              } else {
                throw settingsErr;
              }
            }
            if (photoBlob && photoBlob.size > 0) {
              capturedBlob = photoBlob;
              captureMethod = "image_capture_still";
              if (typeof createImageBitmap !== "undefined") {
                try {
                  const bm = await createImageBitmap(photoBlob, {
                    imageOrientation: "from-image",
                  });
                  captureW = bm.width;
                  captureH = bm.height;
                  const probe = analyzeSourceImageQuality(bm, captureW, captureH);
                  bm.close();
                  if (probe && !probe.quality.ok) {
                    const file = new File([photoBlob], uniqueName, {
                      type: photoBlob.type || "image/jpeg",
                    });
                    if (!options?.fromAutoCapture) {
                      recordLastCapture(file, captureW, captureH, captureMethod);
                      setRejectedCapture({
                        file,
                        message: probe.quality.userMessage,
                        captureMethod,
                        captureDimensions: `${captureW}x${captureH}`,
                      });
                    }
                    return;
                  }
                } catch {
                  // Continue with full-res photo blob
                }
              }
            }
          }
        } catch {
          // Fall back cleanly to full-resolution video frame capture
        }
      }

      // 2. Fallback: capture the complete native video frame at its real
      // resolution with no downscaling. The preview shows this same full frame.
      if (!capturedBlob) {
        const probe = analyzeSourceImageQuality(
          video,
          video.videoWidth,
          video.videoHeight
        );
        captureW = video.videoWidth;
        captureH = video.videoHeight;

        const canvas = document.createElement("canvas");
        canvas.width = captureW;
        canvas.height = captureH;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(video, 0, 0, captureW, captureH);

        capturedBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", CAPTURE_JPEG_QUALITY)
        );
        if (!capturedBlob) return;

        if (probe && !probe.quality.ok) {
          const file = new File([capturedBlob], uniqueName, {
            type: "image/jpeg",
          });
          if (!options?.fromAutoCapture) {
            recordLastCapture(file, captureW, captureH, captureMethod);
            setRejectedCapture({
              file,
              message: probe.quality.userMessage,
              captureMethod,
              captureDimensions: `${captureW}x${captureH}`,
            });
          }
          return;
        }
      }

      const file = new File([capturedBlob], uniqueName, {
        type: capturedBlob.type || "image/jpeg",
      });
      recordLastCapture(file, captureW, captureH, captureMethod);
      // A manual capture counts as the latest capture for duplicate protection.
      lastAutoCapturedHashRef.current =
        prevProbeHashRef.current ?? lastAutoCapturedHashRef.current;
      lastAutoCaptureAtRef.current = Date.now();
      stableGoodFramesRef.current = 0;
      enqueueFiles([file], {
        captureMethod,
        captureDimensions: `${captureW}x${captureH}`,
      });
    } finally {
      capturingRef.current = false;
      setCapturing(false);
    }
  }

  const uploadsDisabled =
    session?.can_upload === false || sessionEnded || endingSession;

  const connectionChip = (() => {
    if (!online) {
      return {
        label: session ? "Reconnecting" : "Connection lost",
        tone: "bg-amber-500/12 text-amber-700 border-amber-500/30 dark:text-amber-300",
        icon: <WifiOff className="h-3 w-3" />,
      };
    }
    if (loadState === "ready" && session && !sessionEnded) {
      return {
        label: "Connected",
        tone: "bg-emerald-500/10 text-emerald-700 border-emerald-500/25 dark:text-emerald-300",
        icon: <Wifi className="h-3 w-3" />,
      };
    }
    if (sessionEnded) {
      return {
        label: "Ended",
        tone: "bg-muted text-muted-foreground border-border",
        icon: <Square className="h-3 w-3" />,
      };
    }
    if (loadState === "loading") {
      return {
        label: "Connecting",
        tone: "bg-primary/10 text-primary border-primary/25",
        icon: <Loader2 className="h-3 w-3 animate-spin" />,
      };
    }
    if (loadState === "session_expired") {
      return {
        label: "Expired",
        tone: "bg-muted text-muted-foreground border-border",
        icon: <AlertTriangle className="h-3 w-3" />,
      };
    }
    return {
      label:
        loadState === "auth_required"
          ? "Sign in required"
          : loadState === "configuration_required"
            ? "Setup needed"
            : "Connection lost",
      tone: "bg-destructive/10 text-destructive border-destructive/25",
      icon:
        loadState === "auth_required" ? (
          <ShieldAlert className="h-3 w-3" />
        ) : (
          <WifiOff className="h-3 w-3" />
        ),
    };
  })();

  const savedCount =
    serverSummary?.saved ??
    recent.filter((r) => r.status === "saved").length;
  const pendingCount = recent.filter((r) =>
    [
      "queued",
      "uploading",
      "processing",
      "matched",
      "duplicate_pending",
      "save_failed",
    ].includes(r.status)
  ).length;
  const reviewCount =
    session?.needs_review_items ??
    recent.filter((r) => r.status === "needs_review").length;
  const failedCount =
    serverSummary?.failed ??
    recent.filter((r) => r.status === "error").length;
  const remainingPending = recent.filter((r) =>
    [
      "queued",
      "uploading",
      "processing",
      "matched",
      "duplicate_pending",
      "save_failed",
    ].includes(r.status)
  ).length;

  const latestActive = recent.find((r) => r.status !== "duplicate") ?? recent[0];

  const liveStatus: {
    label: string;
    tone: string;
    icon: React.ReactNode;
  } = (() => {
    if (sessionEnded) {
      return {
        label: "Session ended",
        tone: "bg-muted text-muted-foreground border-border",
        icon: <Square className="h-3.5 w-3.5" />,
      };
    }
    if (!online) {
      return {
        label: "Connection lost",
        tone: "bg-amber-500/12 text-amber-700 border-amber-500/30 dark:text-amber-300",
        icon: <WifiOff className="h-3.5 w-3.5" />,
      };
    }
    if (scanPaused) {
      return {
        label: "Paused",
        tone: "bg-amber-500/12 text-amber-700 border-amber-500/30 dark:text-amber-300",
        icon: <Pause className="h-3.5 w-3.5" />,
      };
    }
    if (capturing) {
      return {
        label: "Capturing",
        tone: "bg-sky-500/10 text-sky-700 border-sky-500/25 dark:text-sky-300",
        icon: <Camera className="h-3.5 w-3.5" />,
      };
    }
    if (
      inFlightCount > 0 ||
      recent.some((r) =>
        ["queued", "uploading", "processing"].includes(r.status)
      )
    ) {
      return {
        label: "Processing",
        tone: "bg-sky-500/10 text-sky-700 border-sky-500/25 dark:text-sky-300",
        icon: <Loader2 className="h-3.5 w-3.5 animate-spin" />,
      };
    }
    if (recent.some((r) => r.status === "duplicate_pending")) {
      return {
        label: "Confirm duplicate",
        tone: "bg-amber-500/12 text-amber-700 border-amber-500/30 dark:text-amber-300",
        icon: <AlertTriangle className="h-3.5 w-3.5" />,
      };
    }
    if (recent.some((r) => r.status === "matched")) {
      return {
        label: "Successfully identified",
        tone: "bg-sky-500/10 text-sky-700 border-sky-500/25 dark:text-sky-300",
        icon: <Sparkles className="h-3.5 w-3.5" />,
      };
    }
    if (latestActive?.status === "saved") {
      return {
        label: "Inventory saved",
        tone: "bg-emerald-500/10 text-emerald-700 border-emerald-500/25 dark:text-emerald-300",
        icon: <CheckCircle2 className="h-3.5 w-3.5" />,
      };
    }
    if (latestActive?.status === "needs_review") {
      return {
        label: "Needs review",
        tone: "bg-amber-500/12 text-amber-700 border-amber-500/30 dark:text-amber-300",
        icon: <AlertTriangle className="h-3.5 w-3.5" />,
      };
    }
    if (
      latestActive?.status === "error" ||
      latestActive?.status === "save_failed"
    ) {
      return {
        label: latestActive.status === "save_failed" ? "Save pending" : "Failed",
        tone: "bg-destructive/10 text-destructive border-destructive/25",
        icon: <AlertTriangle className="h-3.5 w-3.5" />,
      };
    }
    return {
      label: "Ready for next card",
      tone: "bg-emerald-500/10 text-emerald-700 border-emerald-500/25 dark:text-emerald-300",
      icon: <CheckCircle2 className="h-3.5 w-3.5" />,
    };
  })();

  const statusLabel = (status: RecentUpload["status"]): string => {
    switch (status) {
      case "queued":
        return "Queued";
      case "uploading":
        return "Uploading";
      case "processing":
        return "Processing";
      case "matched":
        return "Identified · saving";
      case "saved":
        return "Added to inventory";
      case "save_failed":
        return "Save failed";
      case "needs_review":
        return "Needs review";
      case "duplicate_pending":
        return "Confirm duplicate";
      case "duplicate":
        return "Duplicate skipped";
      default:
        return "Failed";
    }
  };

  const retryEntry = (entry: RecentUpload) => {
    if (entry.scanItemId) {
      autoSaveAttemptedRef.current.add(entry.scanItemId);
      void saveMatchedItem(entry.scanItemId);
    } else {
      retryUpload(entry.id);
    }
  };

  const renderRecentRow = (item: RecentUpload, compact = false) => (
    <div
      key={item.id}
      className={`flex items-center gap-3 rounded-xl border border-border/60 bg-background/70 transition-colors duration-150 hover:bg-muted/40 ${
        compact ? "p-2" : "p-2.5"
      }`}
    >
      <div className="relative h-14 w-10 shrink-0 overflow-hidden rounded-md bg-muted">
        {item.frontImageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.frontImageUrl}
            alt={item.cardName || "Scanned card"}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-muted-foreground">
            <Camera className="h-4 w-4" />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="break-words text-xs font-semibold leading-snug">
          {item.cardName || item.fileName}
        </p>
        <p className="mt-0.5 break-words text-[11px] leading-snug text-muted-foreground">
          {[item.setName, item.cardNumber ? `#${item.cardNumber}` : null]
            .filter(Boolean)
            .join(" · ") ||
            item.detail ||
            statusLabel(item.status)}
        </p>
        <p
          className={`mt-0.5 inline-flex items-center gap-1 text-[10px] font-medium ${
            item.status === "saved"
              ? "text-emerald-700 dark:text-emerald-400"
              : item.status === "needs_review"
                ? "text-amber-700 dark:text-amber-300"
                : item.status === "error" || item.status === "save_failed"
                  ? "text-destructive"
                  : "text-muted-foreground"
          }`}
        >
          {item.status === "saved" && <CheckCircle2 className="h-3 w-3" />}
          {item.status === "needs_review" && (
            <AlertTriangle className="h-3 w-3" />
          )}
          {item.status === "error" || item.status === "save_failed" ? (
            <AlertTriangle className="h-3 w-3" />
          ) : null}
          {statusLabel(item.status)}
        </p>
      </div>
      {item.status === "saved" ? (
        <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
      ) : item.status === "needs_review" || item.status === "duplicate_pending" ? (
        <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
      ) : item.status === "error" || item.status === "save_failed" ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-11 shrink-0 px-2.5 text-xs"
          onClick={() => retryEntry(item)}
        >
          <RefreshCw className="mr-1 h-3.5 w-3.5" />
          Retry
        </Button>
      ) : item.status === "duplicate" ? (
        <AlertTriangle className="h-5 w-5 shrink-0 text-muted-foreground" />
      ) : (
        <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" />
      )}
    </div>
  );

  return (
    <div className="min-h-dvh bg-muted/30 text-foreground">
      {/* Mobile-first sticky header with safe-area padding */}
      <header className="sticky top-0 z-30 border-b border-border/60 bg-background/90 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur supports-[backdrop-filter]:bg-background/75">
        <div className="mx-auto flex max-w-md items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
              <Layers className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold leading-tight">
                DeckLedger Scan
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                {session ? session.name : "Mobile scanner"}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium ${connectionChip.tone}`}
              title={connectionChip.label}
            >
              {connectionChip.icon}
              <span className="max-w-[86px] truncate">{connectionChip.label}</span>
            </span>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-11 w-11 rounded-xl"
              onClick={toggleFeedback}
              aria-label={
                feedbackEnabled
                  ? "Turn off scan sound and vibration"
                  : "Turn on scan sound and vibration"
              }
              title={
                feedbackEnabled
                  ? "Sound and vibration: on"
                  : "Sound and vibration: off"
              }
            >
              {feedbackEnabled ? (
                <Volume2 className="h-4 w-4" />
              ) : (
                <VolumeX className="h-4 w-4" />
              )}
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-md space-y-3 px-4 py-3 pb-[calc(env(safe-area-inset-bottom)+7.5rem)]">
        {!secureContext && (
          <Alert className="rounded-xl">
            <ShieldAlert className="h-4 w-4" />
            <AlertTitle className="text-xs">HTTPS required for camera</AlertTitle>
            <AlertDescription className="text-[11px]">
              Open the scanner from the HTTPS link in the desktop QR code.
            </AlertDescription>
          </Alert>
        )}

        {!online && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-200">
            <span className="flex items-center gap-2">
              <WifiOff className="h-4 w-4 shrink-0" />
              Connection lost. Pending scans are kept and will retry.
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-11 shrink-0 text-xs"
              onClick={() => {
                setReloadKey((v) => v + 1);
              }}
            >
              Reconnect
            </Button>
          </div>
        )}

        {endingSession && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2.5 text-xs font-medium text-primary"
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            <span className="break-words">
              {endingStatus || "Finishing remaining scans..."}
            </span>
          </div>
        )}

        {loading && (
          <Card className="rounded-2xl">
            <CardContent className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Connecting to desktop session…
            </CardContent>
          </Card>
        )}

        {authRequired && (
          <Card className="rounded-2xl">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldAlert className="h-4 w-4 text-primary" /> Sign in required
              </CardTitle>
              <CardDescription className="text-xs">
                Sign in with your business account on this phone to upload scans
                into this session. You will return here after sign-in.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button
                className="h-12 w-full text-sm"
                nativeButton={false}
                render={
                  <Link
                    href={`/login?next=${encodeURIComponent(`/scan/${token}`)}`}
                  />
                }
              >
                Sign in to continue
              </Button>
            </CardContent>
          </Card>
        )}

        {loadError && loadState !== "auth_required" && (
          <Card className="rounded-2xl border-destructive/25">
            <CardContent className="space-y-3 p-4 pt-4">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-semibold">
                    {loadState === "session_expired"
                      ? "Session expired"
                      : loadState === "configuration_required"
                        ? "Configuration required"
                        : "Connection failed"}
                  </p>
                  <p className="break-words text-xs text-muted-foreground">
                    {loadError}
                  </p>
                  {loadState === "session_expired" && (
                    <p className="text-[11px] text-muted-foreground">
                      Scan a new QR code from the desktop scanning screen to
                      reconnect.
                    </p>
                  )}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                className="h-11 w-full text-sm"
                onClick={() => setReloadKey((v) => v + 1)}
              >
                <RefreshCw className="mr-1.5 h-4 w-4" />
                Try again
              </Button>
            </CardContent>
          </Card>
        )}

        {session && !loading && !authRequired && (
          <>
            {/* Session + live status card */}
            <Card className="rounded-2xl">
              <CardContent className="space-y-3 p-4 pt-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-semibold leading-snug">
                      {session.name}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Live sync with desktop
                    </p>
                  </div>
                  <Badge
                    variant="outline"
                    className="shrink-0 capitalize text-[11px]"
                  >
                    {session.status}
                  </Badge>
                </div>

                <div
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium ${liveStatus.tone}`}
                  role="status"
                  aria-live="polite"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {liveStatus.icon}
                    <span className="break-words">{liveStatus.label}</span>
                  </span>
                  {inFlightCount > 0 && (
                    <span className="shrink-0 tabular-nums">
                      {inFlightCount} in queue
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl bg-emerald-500/10 px-3 py-2">
                    <p className="text-[10px] font-medium uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                      Saved
                    </p>
                    <p className="mt-0.5 text-xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                      {savedCount}
                    </p>
                  </div>
                  <div className="rounded-xl bg-muted/60 px-3 py-2">
                    <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                      Scanned
                    </p>
                    <p className="mt-0.5 text-xl font-semibold tabular-nums">
                      {session.total_items}
                    </p>
                  </div>
                  <div className="rounded-xl bg-amber-500/10 px-3 py-2">
                    <p className="text-[10px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-400">
                      Review
                    </p>
                    <p className="mt-0.5 text-xl font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                      {reviewCount}
                    </p>
                  </div>
                </div>

                {!endingSession && uploadsDisabled && (
                  <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
                    <p className="font-semibold">
                      Session is {sessionEnded ? "ended" : session.status}
                    </p>
                    <p className="mt-0.5 text-[11px]">
                      Create or resume a session on desktop to upload more cards.
                    </p>
                  </div>
                )}

                {endSessionError && (
                  <p
                    role="alert"
                    className="break-words rounded-xl border border-destructive/25 bg-destructive/5 px-3 py-2.5 text-xs text-destructive"
                  >
                    {endSessionError}
                  </p>
                )}

                {!sessionEnded && session.status !== "completed" && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 w-full rounded-xl text-xs text-destructive"
                    disabled={endingSession}
                    onClick={() => void handleEndSession()}
                  >
                    {endingSession ? (
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    ) : (
                      <Square className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    {endingSession
                      ? "Finishing…"
                      : endSessionFailed
                        ? "Retry end session"
                        : "End session"}
                  </Button>
                )}
              </CardContent>
            </Card>

            {/* Mode selector */}
            <div
              className="grid grid-cols-2 gap-1 rounded-2xl bg-muted p-1"
              role="group"
              aria-label="Scan mode"
            >
              <button
                type="button"
                aria-pressed={scanMode === "quality"}
                onClick={() => selectScanMode("quality")}
                disabled={sessionEnded}
                className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-all duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50 ${
                  scanMode === "quality"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Camera className="h-4 w-4" />
                Single Scan
              </button>
              <button
                type="button"
                aria-pressed={scanMode === "continuous"}
                onClick={() => selectScanMode("continuous")}
                disabled={sessionEnded}
                className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-all duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50 ${
                  scanMode === "continuous"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Video className="h-4 w-4" />
                Continuous Scan
              </button>
            </div>

            {pendingFinish && (
              <div className="space-y-2 rounded-2xl border border-amber-400/50 bg-amber-500/10 p-3">
                <div>
                  <p className="text-xs font-semibold">Finish needs confirmation</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    <span className="font-medium text-foreground">
                      {pendingFinish.cardName}
                    </span>{" "}
                    may be {pendingFinish.availableFinishes.join(" or ")}. Tilt
                    your phone slightly to capture the foil pattern.
                  </p>
                </div>
                {finishVerifyMsg && (
                  <p className="text-[11px] font-medium text-amber-800 dark:text-amber-200">
                    {finishVerifyMsg}
                  </p>
                )}
                {!showManualFinishPicker ? (
                  <div className="flex gap-2">
                    {cameraActive && videoReady && (
                      <Button
                        type="button"
                        size="sm"
                        className="h-11 flex-1 text-xs"
                        disabled={verifyingFinish}
                        onClick={runMultiAngleFinishVerification}
                      >
                        {verifyingFinish && (
                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        )}
                        {verifyingFinish ? "Tilting…" : "Verify finish"}
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-11 flex-1 text-xs"
                      disabled={verifyingFinish}
                      onClick={() => setShowManualFinishPicker(true)}
                    >
                      Select manually
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {pendingFinish.availableFinishes.map((fin) => (
                      <Button
                        key={fin}
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="h-11 text-[11px]"
                        disabled={verifyingFinish}
                        onClick={() => selectManualFinishOnMobile(fin)}
                      >
                        {fin}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {!pendingFinish && finishVerifyMsg && (
              <p className="rounded-xl bg-emerald-500/10 px-3 py-2 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                {finishVerifyMsg}
              </p>
            )}

            {duplicatePrompt && (
              <div className="space-y-2 rounded-2xl border border-amber-400/50 bg-amber-500/10 p-3">
                <div>
                  <p className="text-xs font-semibold">
                    Already scanned this card — add another copy?
                  </p>
                  <p className="mt-0.5 break-words text-[11px] text-muted-foreground">
                    {duplicatePrompt.cardName || "This card"} already matched a
                    saved card in this session.
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    className="h-11 flex-1 text-xs"
                    onClick={confirmDuplicateCopy}
                  >
                    Add +1 copy
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-11 flex-1 text-xs"
                    onClick={() => void discardDuplicateCopy()}
                  >
                    Discard
                  </Button>
                </div>
              </div>
            )}

            {/* Primary scanning area */}
            {scanMode === "quality" ? (
              <Card className="rounded-2xl">
                <CardContent className="space-y-3 p-4 pt-4">
                  <div className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-border bg-muted/30 px-4 py-8 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                      <Camera className="h-6 w-6" />
                    </div>
                    <p className="mt-3 text-sm font-semibold">Single card photo</p>
                    <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                      Opens your phone camera for one full-resolution photo. Best
                      for small collector numbers and rare cards.
                    </p>
                    {isAndroid && (
                      <Badge variant="secondary" className="mt-2 text-[10px]">
                        Recommended on Android
                      </Badge>
                    )}
                  </div>
                  <Button
                    type="button"
                    size="lg"
                    className="h-14 w-full rounded-xl text-sm"
                    disabled={uploadsDisabled}
                    onClick={() => cameraInputRef.current?.click()}
                  >
                    <Camera className="mr-2 h-5 w-5" />
                    Take photo
                  </Button>
                </CardContent>
              </Card>
            ) : cameraActive ? (
              <Card className="overflow-hidden rounded-2xl">
                <CardContent className="space-y-3 p-3 pt-3">
                  <div className="relative aspect-[3/4] max-h-[52dvh] w-full overflow-hidden rounded-xl bg-black">
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      onLoadedMetadata={() => {
                        const v = videoRef.current;
                        if (v && v.videoWidth > 0) {
                          setVideoReady(true);
                          setStreamResolution(`${v.videoWidth}×${v.videoHeight}`);
                        }
                      }}
                      className="h-full w-full object-contain"
                    />
                    {/* Card alignment frame */}
                    <div
                      className={`pointer-events-none absolute inset-5 rounded-xl border-2 transition-colors duration-200 ${
                        liveQuality?.ok
                          ? "border-emerald-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.22)]"
                          : "border-white/75 shadow-[0_0_0_9999px_rgba(0,0,0,0.28)]"
                      }`}
                    />
                    {videoReady && (
                      <div className="pointer-events-none absolute inset-x-2 top-2 flex items-center justify-between gap-2">
                        <span
                          className={`rounded-full px-2.5 py-1 text-[10px] font-medium backdrop-blur-sm ${
                            liveQuality?.ok
                              ? "bg-emerald-500/90 text-white"
                              : "bg-black/70 text-amber-300"
                          }`}
                        >
                          {liveQuality
                            ? liveQuality.ok
                              ? `Ready for next card · card ≈ ${liveQuality.effectiveCardShortEdge}px`
                              : liveQuality.userMessage
                            : "Align full card inside frame"}
                        </span>
                        {streamResolution && (
                          <span className="rounded-full bg-black/65 px-2 py-1 font-mono text-[10px] text-white/85">
                            {streamResolution}
                          </span>
                        )}
                      </div>
                    )}
                    {videoReady && !scanPaused && (
                      <div className="pointer-events-none absolute inset-x-2 bottom-2 rounded-lg bg-black/45 px-2 py-1 text-center text-[10px] font-medium text-white/90 backdrop-blur-sm">
                        {autofocusSupported ? "Autofocus on · " : ""}
                        Keep collector # and set symbol visible
                      </div>
                    )}
                    {!videoReady && (
                      <div className="absolute inset-0 flex items-center justify-center bg-black/70 text-xs text-white">
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Starting high-res camera…
                      </div>
                    )}
                    {scanPaused && videoReady && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/55 px-4 text-center text-white">
                        <Pause className="h-8 w-8" />
                        <p className="text-sm font-semibold">Scanning paused</p>
                        <p className="text-[11px] text-white/80">
                          Tap Resume to keep scanning.
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <Button
                      type="button"
                      size="lg"
                      className="col-span-2 h-14 rounded-xl text-sm"
                      disabled={
                        !videoReady || capturing || uploadsDisabled || scanPaused
                      }
                      onClick={() => void captureLiveFrame()}
                    >
                      {capturing ? (
                        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                      ) : (
                        <Camera className="mr-2 h-5 w-5" />
                      )}
                      {capturing ? "Capturing…" : "Capture card"}
                    </Button>
                    <Button
                      type="button"
                      size="lg"
                      variant={scanPaused ? "default" : "outline"}
                      className="h-14 rounded-xl px-2"
                      disabled={uploadsDisabled}
                      onClick={toggleScanPause}
                      aria-label={scanPaused ? "Resume scanning" : "Pause scanning"}
                    >
                      {scanPaused ? (
                        <Play className="h-5 w-5" />
                      ) : (
                        <Pause className="h-5 w-5" />
                      )}
                    </Button>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-background px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-xs font-medium">
                        <Sparkles className="h-3.5 w-3.5 text-primary" />
                        Auto-capture when steady
                      </p>
                      <p className="mt-0.5 text-[10px] text-muted-foreground">
                        Captures automatically when the card is sharp and still.
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant={autoCaptureEnabled ? "default" : "outline"}
                      className="h-11 min-w-14 rounded-xl text-xs"
                      disabled={uploadsDisabled || scanPaused}
                      onClick={() => setAutoCaptureEnabled((v) => !v)}
                    >
                      {autoCaptureEnabled ? "ON" : "OFF"}
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {torchSupported && (
                      <Button
                        type="button"
                        size="sm"
                        variant={torchOn ? "default" : "outline"}
                        className="h-11 rounded-xl text-xs"
                        onClick={() => void toggleTorch()}
                      >
                        <Zap className="mr-1.5 h-3.5 w-3.5" />
                        {torchOn ? "Torch on" : "Torch"}
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-11 rounded-xl text-xs"
                      onClick={() => stopCamera()}
                    >
                      <VideoOff className="mr-1.5 h-3.5 w-3.5" />
                      Close camera
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <Card className="rounded-2xl">
                <CardContent className="space-y-3 p-4 pt-4">
                  <Button
                    type="button"
                    size="lg"
                    className="h-14 w-full rounded-xl text-sm"
                    disabled={cameraStarting || uploadsDisabled}
                    onClick={openContinuousCamera}
                  >
                    {cameraStarting ? (
                      <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    ) : (
                      <Video className="mr-2 h-5 w-5" />
                    )}
                    {cameraStarting
                      ? "Opening camera…"
                      : "Open continuous camera"}
                  </Button>
                  <p className="text-center text-[11px] text-muted-foreground">
                    Keep the camera open to scan card after card. Each verified
                    card is saved to inventory automatically.
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-11 w-full rounded-xl text-xs"
                    disabled={uploadsDisabled}
                    onClick={() => cameraInputRef.current?.click()}
                  >
                    <Camera className="mr-1.5 h-4 w-4" />
                    Take one high-quality photo instead
                  </Button>
                </CardContent>
              </Card>
            )}

            {cameraError && (
              <p className="break-words rounded-xl border border-destructive/25 bg-destructive/5 px-3 py-2.5 text-xs text-destructive">
                {cameraError}
              </p>
            )}

            {rejectedCapture && (
              <div className="space-y-2 rounded-2xl border border-amber-400/50 bg-amber-500/10 p-3">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold">Image quality warning</p>
                    <p className="mt-0.5 break-words text-[11px] text-muted-foreground">
                      {rejectedCapture.message}
                    </p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-11 flex-1 text-xs"
                    onClick={() => setRejectedCapture(null)}
                  >
                    Retake photo
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-11 flex-1 text-xs"
                    onClick={() => {
                      const pending = rejectedCapture;
                      setRejectedCapture(null);
                      enqueueFiles([pending.file], {
                        captureMethod: pending.captureMethod,
                        captureDimensions: pending.captureDimensions,
                      });
                    }}
                  >
                    Upload anyway
                  </Button>
                </div>
              </div>
            )}

            {/* Last three scans */}
            {recent.length > 0 && (
              <Card className="rounded-2xl">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-sm">Recent scans</CardTitle>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      Last {Math.min(3, recent.length)}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2">
                  {recent.slice(0, 3).map((item) => renderRecentRow(item, true))}
                </CardContent>
              </Card>
            )}

            {/* Options and secondary actions, collapsed to reduce clutter */}
            <details className="group rounded-2xl border border-border/60 bg-card px-4 py-3 shadow-xs open:pb-4">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold [&::-webkit-details-marker]:hidden">
                Scan options
                <span className="text-[11px] font-normal text-muted-foreground transition-transform duration-200 group-open:rotate-180">
                  ▾
                </span>
              </summary>
              <div className="mt-3 space-y-3">
                {cameraSummary && (
                  <div className="rounded-xl border border-border/60 bg-background/70 px-3 py-2 text-[11px] text-muted-foreground">
                    <p className="font-medium text-foreground">Camera quality</p>
                    <p className="mt-0.5 break-words">
                      Preview {cameraSummary.width}×{cameraSummary.height}
                      {cameraSummary.maxPhotoWidth && cameraSummary.maxPhotoHeight
                        ? ` · still up to ${cameraSummary.maxPhotoWidth}×${cameraSummary.maxPhotoHeight}`
                        : ""}
                      {cameraSummary.rearCamera ? " · rear camera" : ""}
                    </p>
                    {liveQuality && (
                      <p className="mt-0.5 break-words tabular-nums">
                        Live card ≈ {liveQuality.effectiveCardShortEdge}px ·
                        sharpness {liveQuality.sharpness} · glare{" "}
                        {Math.round(liveQuality.glareRatio * 100)}%
                      </p>
                    )}
                    <p className="mt-0.5 break-words">
                      {[
                        cameraSummary.continuousFocus
                          ? "Continuous autofocus"
                          : cameraSummary.autofocus
                            ? "Autofocus"
                            : null,
                        cameraSummary.exposureControl ? "Auto exposure" : null,
                        cameraSummary.whiteBalanceControl ? "Auto white balance" : null,
                        cameraSummary.torch ? "Torch" : null,
                      ]
                        .filter(Boolean)
                        .join(" · ") || "Basic camera controls only"}
                    </p>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor="mobile-game-hint"
                    className="text-[11px] font-medium text-muted-foreground"
                  >
                    Game hint
                  </label>
                  <Select
                    items={{
                      auto: "Auto-detect game",
                      ...Object.fromEntries(
                        orderedGames.map((g) => [g.slug, g.name])
                      ),
                    }}
                    value={gameHint}
                    onValueChange={(v) => {
                      if (v) setGameHint(v);
                    }}
                    disabled={uploadsDisabled}
                  >
                    <SelectTrigger
                      id="mobile-game-hint"
                      className="h-11 w-full rounded-xl text-xs"
                    >
                      <SelectValue placeholder="Game hint" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">Auto-detect game</SelectItem>
                      {orderedGames.map((g) => (
                        <SelectItem key={g.slug} value={g.slug}>
                          {g.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 rounded-xl text-xs"
                    disabled={uploadsDisabled}
                    onClick={() => backInputRef.current?.click()}
                  >
                    <ImagePlus className="mr-1.5 h-4 w-4" />
                    {backFile ? "Back attached ✓" : "Optional back"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 rounded-xl text-xs"
                    disabled={uploadsDisabled}
                    onClick={() => galleryInputRef.current?.click()}
                  >
                    <Upload className="mr-1.5 h-4 w-4" />
                    Batch gallery
                  </Button>
                </div>

                {lastCapture && (
                  <div className="flex items-center gap-3 rounded-xl border border-border/60 bg-background/70 p-2.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={lastCapture.url}
                      alt="Latest captured card"
                      className="h-16 w-12 shrink-0 rounded-md border bg-black object-contain"
                    />
                    <div className="min-w-0 text-[11px] text-muted-foreground">
                      <p className="break-words font-medium text-foreground">
                        {lastCapture.name}
                      </p>
                      {lastCapture.width > 0 && lastCapture.height > 0 && (
                        <p>
                          {lastCapture.width}×{lastCapture.height}px · original
                          quality
                        </p>
                      )}
                      <p>Method: {lastCapture.method.replace(/_/g, " ")}</p>
                    </div>
                  </div>
                )}
              </div>
            </details>

            {/* Full queue and recognition history */}
            {recent.length > 3 && (
              <details className="group rounded-2xl border border-border/60 bg-card px-4 py-3 shadow-xs open:pb-4">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold [&::-webkit-details-marker]:hidden">
                  Scan queue &amp; history ({recent.length})
                  <span className="text-[11px] font-normal text-muted-foreground transition-transform duration-200 group-open:rotate-180">
                    ▾
                  </span>
                </summary>
                <div className="mt-3 max-h-80 space-y-2 overflow-y-auto pr-1">
                  {recent.slice(3).map((item) => renderRecentRow(item, true))}
                </div>
              </details>
            )}

            {/* Ended session: open summary again */}
            {sessionEnded && (
              <Button
                type="button"
                variant="outline"
                className="h-12 w-full rounded-xl text-sm"
                onClick={() => setSummaryOpen(true)}
              >
                <History className="mr-1.5 h-4 w-4" />
                Show session summary
              </Button>
            )}

            {/* Hidden file inputs preserved from the existing flow */}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              disabled={uploadsDisabled}
              onChange={(e) => {
                void handlePickedFiles(e.target.files, "native_camera");
                e.target.value = "";
              }}
            />
            <input
              ref={backInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              disabled={uploadsDisabled}
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                setBackFile(file);
                e.target.value = "";
              }}
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              disabled={uploadsDisabled}
              onChange={(e) => {
                void handlePickedFiles(e.target.files, "gallery_upload");
                e.target.value = "";
              }}
            />
          </>
        )}
      </main>

      {/* Bottom scan notifications: above the bottom safe area, never over controls */}
      <div
        aria-live="polite"
        aria-relevant="additions"
        className="pointer-events-none fixed inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 mx-auto flex w-full max-w-md flex-col gap-2 px-4"
      >
        {notifications.map((note) => (
          <div
            key={note.id}
            role={note.tone === "error" ? "alert" : "status"}
            className={`pointer-events-auto relative flex animate-toast-in items-start gap-3 overflow-hidden rounded-2xl border bg-card/95 p-3 pr-9 text-card-foreground shadow-xl backdrop-blur ${
              note.tone === "success"
                ? "border-emerald-500/40"
                : note.tone === "warning"
                  ? "border-amber-500/40"
                  : note.tone === "error"
                    ? "border-destructive/40"
                    : "border-primary/30"
            }`}
          >
            {note.imageUrl ? (
              <div className="h-16 w-11 shrink-0 overflow-hidden rounded-lg bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={note.imageUrl}
                  alt={note.cardName || "Scanned card"}
                  className="h-full w-full object-cover"
                />
              </div>
            ) : (
              <div
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                  note.tone === "success"
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                    : note.tone === "warning"
                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      : note.tone === "error"
                        ? "bg-destructive/15 text-destructive"
                        : "bg-primary/10 text-primary"
                }`}
              >
                {note.tone === "success" ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : note.tone === "warning" ? (
                  <AlertTriangle className="h-4 w-4" />
                ) : note.tone === "error" ? (
                  <AlertTriangle className="h-4 w-4" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p
                className={`flex items-center gap-1.5 text-xs font-semibold ${
                  note.tone === "success"
                    ? "text-emerald-700 dark:text-emerald-400"
                    : note.tone === "warning"
                      ? "text-amber-700 dark:text-amber-300"
                      : note.tone === "error"
                        ? "text-destructive"
                        : "text-foreground"
                }`}
              >
                {note.tone === "success" && <CheckCircle2 className="h-3.5 w-3.5" />}
                {note.title}
              </p>
              {note.cardName && (
                <p className="mt-0.5 break-words text-sm font-semibold leading-snug">
                  {note.cardName}
                </p>
              )}
              {(note.setName || note.cardNumber || note.rarity || note.finish) && (
                <p className="mt-0.5 break-words text-[11px] leading-snug text-muted-foreground">
                  {[
                    note.setName,
                    note.cardNumber ? `#${note.cardNumber}` : null,
                    note.rarity,
                    note.finish,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
              {note.message && (
                <p className="mt-1 break-words text-[11px] leading-snug text-muted-foreground">
                  {note.message}
                </p>
              )}
              {note.actionLabel && note.onAction && (
                <button
                  type="button"
                  onClick={() => {
                    note.onAction?.();
                    dismissNotification(note.id);
                  }}
                  className="mt-2 inline-flex h-11 items-center rounded-lg border border-border bg-background px-3 text-[11px] font-semibold text-foreground transition-colors hover:bg-muted"
                >
                  {note.actionLabel}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissNotification(note.id)}
              className="absolute right-1 top-1 inline-flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>

      <Dialog open={summaryOpen} onOpenChange={setSummaryOpen}>
        <DialogContent className="max-h-[85dvh] max-w-md overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>Session summary</DialogTitle>
            <DialogDescription className="break-words">
              {session?.name || "Mobile scanning session"}
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-xl bg-muted/60 px-3 py-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Successful scans
              </p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums">
                {savedCount + reviewCount}
              </p>
            </div>
            <div className="rounded-xl bg-muted/60 px-3 py-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Total scans
              </p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums">
                {session?.total_items ?? recent.length}
              </p>
            </div>
            <div className="rounded-xl bg-emerald-500/10 px-3 py-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                Added to inventory
              </p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                {savedCount}
              </p>
            </div>
            <div className="rounded-xl bg-amber-500/10 px-3 py-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-400">
                Needs review
              </p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                {reviewCount}
              </p>
            </div>
            <div className="rounded-xl bg-destructive/10 px-3 py-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wide text-destructive">
                Failed scans
              </p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums text-destructive">
                {failedCount}
              </p>
            </div>
            <div className="rounded-xl bg-muted/60 px-3 py-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Pending or unsaved
              </p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums">
                {remainingPending}
              </p>
            </div>
          </div>
          {remainingPending > 0 && (
            <p className="text-[11px] text-muted-foreground">
              Pending cards will finish processing and save automatically when
              connected.
            </p>
          )}
          {recent.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold">Recent scans</p>
              <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                {recent.slice(0, 5).map((item) => (
                  <div
                    key={`summary-${item.id}`}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border/60 px-2.5 py-2 text-xs"
                  >
                    <span className="min-w-0 break-words">
                      {item.cardName || item.fileName}
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {statusLabel(item.status)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <DialogFooter className="flex-col gap-2 sm:flex-col">
            <Button
              type="button"
              className="h-11 w-full rounded-xl"
              nativeButton={false}
              render={<Link href="/scan-history" />}
            >
              <History className="mr-1.5 h-4 w-4" />
              View scan history
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-11 w-full rounded-xl"
              onClick={() => setSummaryOpen(false)}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
