"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ImagePlus,
  Layers,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Upload,
  Video,
  VideoOff,
  Wifi,
  WifiOff,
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

interface MobileSessionInfo {
  id: string;
  name: string;
  status: string;
  total_items: number;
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
    | "needs_review"
    | "duplicate"
    | "error";
  detail?: string;
  cardName?: string | null;
  setName?: string | null;
  cardNumber?: string | null;
  rarity?: string | null;
  confidenceScore?: number | null;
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

async function openHighResRearCameraStream(): Promise<MediaStream> {
  const tiers: MediaStreamConstraints[] = [
    // Prefer the rear camera explicitly first, then relax if the device has no
    // rear-facing camera (desktop webcams, tablets with only a front camera).
    {
      video: {
        facingMode: { exact: "environment" },
        width: { ideal: 2560, min: 1280 },
        height: { ideal: 1920, min: 720 },
      },
      audio: false,
    },
    {
      video: {
        facingMode: { exact: "environment" },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
      audio: false,
    },
    {
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 2560, min: 1280 },
        height: { ideal: 1920, min: 720 },
      },
      audio: false,
    },
    {
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
      audio: false,
    },
    {
      video: {
        facingMode: { ideal: "environment" },
      },
      audio: false,
    },
  ];

  let lastErr: unknown = null;
  for (const constraints of tiers) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const track = stream.getVideoTracks()[0];
      if (track?.applyConstraints) {
        try {
          const caps =
            typeof track.getCapabilities === "function"
              ? (track.getCapabilities() as Record<string, unknown>)
              : {};
          const advanced: Record<string, unknown> = {};
          if (
            Array.isArray(caps.focusMode) &&
            caps.focusMode.includes("continuous")
          ) {
            advanced.focusMode = "continuous";
          }
          if (caps.zoom && typeof caps.zoom === "object") {
            const z = caps.zoom as { min?: number; max?: number };
            if (typeof z.min === "number" && z.min <= 1) {
              advanced.zoom = 1;
            }
          }
          if (Object.keys(advanced).length > 0) {
            await track.applyConstraints({
              advanced: [advanced as MediaTrackConstraintSet],
            });
          }

          // The browser can return a low-resolution stream even when ideal
          // values were requested. If the actual track is below HD, ask for the
          // best resolution the camera reports it can deliver (capped at 2560px).
          const settings = (track.getSettings?.() ?? {}) as {
            width?: number;
            height?: number;
          };
          const actualLong = Math.max(settings.width ?? 0, settings.height ?? 0);
          const capDims = caps as {
            width?: { max?: number };
            height?: { max?: number };
          };
          const maxW = capDims.width?.max;
          const maxH = capDims.height?.max;
          if (
            actualLong > 0 &&
            actualLong < 1920 &&
            typeof maxW === "number" &&
            typeof maxH === "number"
          ) {
            try {
              await track.applyConstraints({
                width: { ideal: Math.min(maxW, 2560) },
                height: { ideal: Math.min(maxH, 1920) },
              });
            } catch {
              // Keep the higher-quality stream that was already granted
            }
          }
        } catch {
          // Optional capability constraint not supported on this browser
        }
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

  function syncServerRecentItems(serverItems: ServerRecentItem[] | undefined) {
    if (!Array.isArray(serverItems) || serverItems.length === 0) return;

    const latestCompleted = serverItems.find(
      (item) => item.status === "matched" || item.status === "needs_review"
    );
    if (latestCompleted) {
      setLatestRecognized(latestCompleted);
    }

    const byId = new Map(serverItems.map((item) => [item.id, item]));
    setRecent((prev) =>
      prev.map((entry) => {
        if (!entry.scanItemId) return entry;
        const srv = byId.get(entry.scanItemId);
        if (!srv) return entry;
        if (srv.status === "matched") {
          return {
            ...entry,
            status: "matched",
            cardName: srv.cardName,
            setName: srv.setName,
            cardNumber: srv.cardNumber,
            rarity: srv.rarity,
            confidenceScore: srv.confidenceScore,
            detail: [srv.cardName, srv.setName, srv.cardNumber ? `#${srv.cardNumber}` : null]
              .filter(Boolean)
              .join(" · "),
          };
        }
        if (srv.status === "needs_review") {
          return {
            ...entry,
            status: "needs_review",
            cardName: srv.cardName,
            setName: srv.setName,
            cardNumber: srv.cardNumber,
            rarity: srv.rarity,
            confidenceScore: srv.confidenceScore,
            detail: srv.cardName
              ? `Review: ${srv.cardName}`
              : srv.reviewReason || "Needs review on desktop",
          };
        }
        if (srv.status === "failed") {
          return {
            ...entry,
            status: "error",
            detail: srv.reviewReason || "Recognition failed",
          };
        }
        if (srv.status === "processing" || srv.status === "queued") {
          return {
            ...entry,
            status: "processing",
            detail: "Identifying card...",
          };
        }
        return entry;
      })
    );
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
          setLoadState("ready");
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
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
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
    const handlePageHide = () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.clearTimeout(initial);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, []);

  const hasProcessingItems = recent.some((r) => r.status === "processing");

  // Poll faster (3.5s) while cards are actively being identified so mobile shows live results
  useEffect(() => {
    const sessionId = session?.id;
    if (!sessionId || loadState !== "ready") return;
    let cancelled = false;
    const pollMs = hasProcessingItems || inFlightCount > 0 ? 3500 : 15000;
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
          setOnline(true);
        }
      } catch {
        if (!cancelled) setOnline(false);
      }
    }, pollMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [token, session?.id, loadState, hasProcessingItems, inFlightCount]);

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
      const video = videoRef.current;
      if (!video || video.videoWidth === 0 || capturingRef.current) return;
      const probe = analyzeSourceImageQuality(
        video,
        video.videoWidth,
        video.videoHeight
      );
      if (!probe) return;
      setLiveQuality(probe.quality);

      if (!autoCaptureEnabled) {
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
  }, [cameraActive, videoReady, autoCaptureEnabled, session?.can_upload]);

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
                ? { ...r, status: "error", detail: "Network error. Tap Retry." }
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

  async function startLiveCamera() {
    if (cameraStarting || cameraActive) return;
    setCameraError(null);
    setRejectedCapture(null);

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

    setCameraStarting(true);
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      const stream = await openHighResRearCameraStream();
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      const caps = (track?.getCapabilities?.() ?? {}) as Record<string, unknown>;
      setTorchSupported(Boolean(caps.torch));
      setTorchOn(false);
      setAutofocusSupported(
        Array.isArray(caps.focusMode) && caps.focusMode.includes("continuous")
      );
      setVideoReady(false);
      setStreamResolution(null);
      setCameraActive(true);
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") {
        setCameraError(
          "Camera permission was denied. Allow camera access in the browser settings, then try again."
        );
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        setCameraError("No camera was found on this device. Use Batch Gallery instead.");
      } else if (name === "NotReadableError" || name === "TrackStartError") {
        setCameraError("The camera is busy or unavailable. Close other camera apps and try again.");
      } else {
        setCameraError("Camera could not start. Check permissions and HTTPS, then try again.");
      }
    } finally {
      setCameraStarting(false);
    }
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

  function stopLiveCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setVideoReady(false);
    setStreamResolution(null);
    setLiveQuality(null);
    setCameraActive(false);
    setTorchSupported(false);
    setTorchOn(false);
    setAutofocusSupported(false);
  }

  useEffect(() => {
    return () => {
      if (lastCaptureUrlRef.current) {
        URL.revokeObjectURL(lastCaptureUrlRef.current);
        lastCaptureUrlRef.current = null;
      }
    };
  }, []);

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
    if (mode === "quality") {
      setAutoCaptureEnabled(false);
      stopLiveCamera();
      return;
    }
    void startLiveCamera();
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
    startLiveCamera();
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
      enqueueFiles([file], {
        captureMethod,
        captureDimensions: `${captureW}x${captureH}`,
      });
    } finally {
      capturingRef.current = false;
      setCapturing(false);
    }
  }

  const uploadsDisabled = session?.can_upload === false;
  const pairedConnection = (() => {
    if (!online) {
      return {
        label: session ? "Reconnecting" : "Connection Failed",
        tone: "bg-amber-500/12 text-amber-700 border-amber-500/30 dark:text-amber-300",
        icon: <WifiOff className="h-3 w-3" />,
      };
    }
    if (loadState === "loading") {
      return {
        label: "Ready to Connect",
        tone: "bg-primary/10 text-primary border-primary/25",
        icon: <Loader2 className="h-3 w-3 animate-spin" />,
      };
    }
    if (loadState === "auth_required") {
      return {
        label: "Sign In Required",
        tone: "bg-amber-500/12 text-amber-700 border-amber-500/30 dark:text-amber-300",
        icon: <ShieldAlert className="h-3 w-3" />,
      };
    }
    if (loadState === "session_expired") {
      return {
        label: "Session Expired",
        tone: "bg-muted text-muted-foreground border-border",
        icon: <AlertTriangle className="h-3 w-3" />,
      };
    }
    if (loadState === "configuration_required") {
      return {
        label: "Configuration Required",
        tone: "bg-destructive/10 text-destructive border-destructive/25",
        icon: <AlertTriangle className="h-3 w-3" />,
      };
    }
    if (loadState === "connection_failed") {
      return {
        label: "Connection Failed",
        tone: "bg-destructive/10 text-destructive border-destructive/25",
        icon: <WifiOff className="h-3 w-3" />,
      };
    }
    if (inFlightCount > 0 || hasProcessingItems) {
      return {
        label: inFlightCount > 0 ? "Uploading" : "Identifying",
        tone: "bg-sky-500/10 text-sky-700 border-sky-500/25 dark:text-sky-300",
        icon: <Loader2 className="h-3 w-3 animate-spin" />,
      };
    }
    return {
      label: "Connected",
      tone: "bg-emerald-500/10 text-emerald-700 border-emerald-500/25 dark:text-emerald-300",
      icon: <Wifi className="h-3 w-3" />,
    };
  })();

  return (
    <div className="min-h-screen bg-muted/30 px-4 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto max-w-md space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <p className="text-sm font-semibold">DeckLedger Mobile Scan</p>
              <p className="text-[11px] text-muted-foreground">
                High-res capture · Live desktop sync
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {inFlightCount > 0 && (
              <Badge variant="outline" className="text-[10px] gap-1">
                <Loader2 className="h-3 w-3 animate-spin" />
                {inFlightCount}
              </Badge>
            )}
            {session && (
              <Badge variant="secondary" className="text-xs tabular-nums">
                {session.total_items} scanned
              </Badge>
            )}
          </div>
        </div>

        <div
          className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${pairedConnection.tone}`}
        >
          {pairedConnection.icon}
          <span>{pairedConnection.label}</span>
        </div>

        {!secureContext && (
          <Alert>
            <ShieldAlert className="h-4 w-4" />
            <AlertTitle>HTTPS Required for Camera</AlertTitle>
            <AlertDescription className="text-xs">
              Open this scanner from the HTTPS link on the desktop QR code.
              Plain HTTP blocks phone camera access.
            </AlertDescription>
          </Alert>
        )}

        {loading && (
          <Card>
            <CardContent className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Connecting to desktop session...
            </CardContent>
          </Card>
        )}

        {authRequired && (
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">Sign In Required</CardTitle>
                <Badge variant="outline" className="text-[10px]">
                  <ShieldAlert className="mr-1 h-3 w-3" /> Secure pairing
                </Badge>
              </div>
              <CardDescription className="text-xs">
                Sign in with your business account on this phone to upload scans
                into this session. You will return here after sign-in.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Button
                className="h-11 w-full"
                nativeButton={false}
                render={
                  <Link href={`/login?next=${encodeURIComponent(`/scan/${token}`)}`} />
                }
              >
                Sign In to Continue
              </Button>
            </CardContent>
          </Card>
        )}

        {loadError && loadState !== "auth_required" && (
          <Alert variant={loadState === "session_expired" ? "default" : "destructive"}>
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>
              {loadState === "session_expired"
                ? "Session Expired"
                : loadState === "configuration_required"
                  ? "Configuration Required"
                  : "Connection Failed"}
            </AlertTitle>
            <AlertDescription className="space-y-2 text-xs">
              <p>{loadError}</p>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setReloadKey((v) => v + 1)}
              >
                <RefreshCw className="mr-1 h-3 w-3" />
                Try Again
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {session && (
          <>
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base truncate">
                    {session.name}
                  </CardTitle>
                  <Badge variant="outline" className="capitalize text-xs">
                    {session.status}
                  </Badge>
                </div>
                <CardDescription className="text-xs">
                  Captures preserve high-resolution text &amp; symbols and upload
                  in the background while you keep scanning.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {uploadsDisabled && (
                  <Alert>
                    <AlertTriangle className="h-4 w-4" />
                    <AlertTitle>Session is {session.status}</AlertTitle>
                    <AlertDescription className="text-xs">
                      Resume this session on desktop to upload more cards.
                    </AlertDescription>
                  </Alert>
                )}

                <Select
                  items={{
                    auto: "Auto-detect game",
                    ...Object.fromEntries(orderedGames.map((g) => [g.slug, g.name])),
                  }}
                  value={gameHint}
                  onValueChange={(v) => {
                    if (v) setGameHint(v);
                  }}
                  disabled={uploadsDisabled}
                >
                  <SelectTrigger className="w-full h-9 text-xs">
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

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={scanMode === "quality"}
                    onClick={() => selectScanMode("quality")}
                    className={`rounded-lg border p-2.5 text-left transition-colors ${
                      scanMode === "quality"
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : "border-border bg-background"
                    }`}
                  >
                    <span className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
                      <Camera className="h-3.5 w-3.5" />
                      Quality Scan
                      {isAndroid && (
                        <Badge variant="secondary" className="px-1 py-0 text-[9px]">
                          Recommended
                        </Badge>
                      )}
                    </span>
                    <span className="mt-1 block text-[10px] text-muted-foreground">
                      High-resolution photo. Best for small text.
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={scanMode === "continuous"}
                    onClick={() => selectScanMode("continuous")}
                    className={`rounded-lg border p-2.5 text-left transition-colors ${
                      scanMode === "continuous"
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : "border-border bg-background"
                    }`}
                  >
                    <span className="flex items-center gap-1.5 text-xs font-semibold">
                      <Video className="h-3.5 w-3.5" />
                      Continuous Scan
                    </span>
                    <span className="mt-1 block text-[10px] text-muted-foreground">
                      Live camera for fast repeated scans.
                    </span>
                  </button>
                </div>

                {cameraError && (
                  <p className="text-xs text-destructive">{cameraError}</p>
                )}

                {rejectedCapture && (
                  <div className="rounded-lg border border-amber-400/50 bg-amber-500/10 p-3 space-y-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
                      <div className="space-y-0.5">
                        <p className="text-xs font-semibold">Image Quality Warning</p>
                        <p className="text-[11px] text-muted-foreground">
                          {rejectedCapture.message}
                        </p>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        className="flex-1"
                        onClick={() => setRejectedCapture(null)}
                      >
                        Retake Photo
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        onClick={() => {
                          const pending = rejectedCapture;
                          setRejectedCapture(null);
                          enqueueFiles([pending.file], {
                            captureMethod: pending.captureMethod,
                            captureDimensions: pending.captureDimensions,
                          });
                        }}
                      >
                        Upload Anyway
                      </Button>
                    </div>
                  </div>
                )}

                {pendingFinish && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50/90 dark:bg-amber-950/30 p-3 space-y-2">
                    <div>
                      <p className="text-xs font-semibold">
                        Finish Needs Confirmation
                      </p>
                      <p className="text-[11px] text-muted-foreground">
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
                      <div className="flex items-center gap-2">
                        {cameraActive && videoReady && (
                          <Button
                            type="button"
                            size="sm"
                            className="h-8 text-xs flex-1"
                            disabled={verifyingFinish}
                            onClick={runMultiAngleFinishVerification}
                          >
                            {verifyingFinish ? (
                              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                            ) : null}
                            {verifyingFinish ? "Tilting..." : "Verify Finish"}
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs flex-1"
                          disabled={verifyingFinish}
                          onClick={() => setShowManualFinishPicker(true)}
                        >
                          Select Manually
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
                            className="h-7 text-[11px]"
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
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                    {finishVerifyMsg}
                  </p>
                )}

                {scanMode === "quality" ? (
                  <div className="space-y-2.5">
                    <div className="rounded-lg border bg-background p-3 space-y-1">
                      <p className="text-xs font-semibold flex items-center gap-1.5">
                        <Camera className="h-3.5 w-3.5 text-primary" />
                        Quality Scan
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Opens your phone camera for a full-resolution still photo.
                        Best for small collector numbers, set symbols, and rare
                        cards.
                      </p>
                      {isAndroid && (
                        <p className="text-[10px] font-medium text-primary">
                          Recommended on Android
                        </p>
                      )}
                    </div>
                    <Button
                      type="button"
                      size="lg"
                      className="w-full h-12 text-sm"
                      disabled={uploadsDisabled}
                      onClick={() => cameraInputRef.current?.click()}
                    >
                      <Camera className="mr-2 h-5 w-5" />
                      High-Quality Photo
                    </Button>
                    <p className="text-[10px] text-muted-foreground text-center">
                      The original photo is kept and uploaded at full resolution.
                    </p>
                  </div>
                ) : cameraActive ? (
                  <div className="space-y-2.5">
                    <div className="relative overflow-hidden rounded-xl border bg-black aspect-[3/4]">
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
                      {/* Precision Card Alignment Frame */}
                      <div
                        className={`pointer-events-none absolute inset-5 rounded-xl border-2 transition-colors ${
                          liveQuality?.ok
                            ? "border-emerald-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.22)]"
                            : "border-white/75 shadow-[0_0_0_9999px_rgba(0,0,0,0.28)]"
                        }`}
                      />
                      {/* Top Quality & Resolution Bar */}
                      {videoReady && (
                        <div className="pointer-events-none absolute inset-x-2 top-2 flex items-center justify-between gap-2">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium backdrop-blur-sm ${
                              liveQuality?.ok
                                ? "bg-emerald-500/85 text-white"
                                : "bg-black/70 text-amber-300"
                            }`}
                          >
                            {liveQuality
                              ? liveQuality.ok
                                ? "Sharp · Ready"
                                : liveQuality.userMessage
                              : "Align full card inside frame"}
                          </span>
                          {streamResolution && (
                            <span className="rounded-full bg-black/65 px-2 py-0.5 font-mono text-[10px] text-white/85">
                              {streamResolution}
                            </span>
                          )}
                        </div>
                      )}
                      {videoReady && (
                        <div className="pointer-events-none absolute inset-x-0 bottom-2 text-center text-[11px] font-medium text-white/90">
                          {autofocusSupported ? "Autofocus on · " : ""}
                          Fill frame · Keep collector # and set symbol visible
                        </div>
                      )}
                      {!videoReady && (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-xs text-white">
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          Starting high-res camera...
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <Button
                        type="button"
                        size="lg"
                        className="col-span-2 h-12"
                        disabled={!videoReady || capturing || uploadsDisabled}
                        onClick={() => void captureLiveFrame()}
                      >
                        {capturing ? (
                          <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                        ) : (
                          <Camera className="mr-2 h-5 w-5" />
                        )}
                        {capturing ? "Capturing..." : "Capture Card"}
                      </Button>
                      <Button
                        type="button"
                        size="lg"
                        variant="outline"
                        className="h-12"
                        onClick={stopLiveCamera}
                      >
                        <VideoOff className="h-5 w-5" />
                      </Button>
                    </div>

                    <div className="flex items-center justify-between rounded-lg border bg-background px-3 py-2">
                      <div className="min-w-0 pr-2">
                        <p className="text-xs font-medium flex items-center gap-1.5">
                          <Sparkles className="h-3.5 w-3.5 text-primary" />
                          Auto-Capture When Steady
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          Captures automatically when card is sharp &amp; still
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="xs"
                        variant={autoCaptureEnabled ? "default" : "outline"}
                        disabled={uploadsDisabled}
                        onClick={() => setAutoCaptureEnabled((v) => !v)}
                      >
                        {autoCaptureEnabled ? "ON" : "OFF"}
                      </Button>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {torchSupported && (
                        <Button
                          type="button"
                          size="xs"
                          variant={torchOn ? "default" : "outline"}
                          onClick={() => void toggleTorch()}
                        >
                          <Zap className="mr-1 h-3.5 w-3.5" />
                          {torchOn ? "Torch On" : "Torch Off"}
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={uploadsDisabled}
                        onClick={() => {
                          stopLiveCamera();
                          window.setTimeout(
                            () => cameraInputRef.current?.click(),
                            60
                          );
                        }}
                      >
                        <Camera className="mr-1 h-3.5 w-3.5" />
                        High-Quality Photo
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <Button
                      type="button"
                      size="lg"
                      className="w-full h-12 text-sm"
                      disabled={cameraStarting || uploadsDisabled}
                      onClick={startLiveCamera}
                    >
                      {cameraStarting ? (
                        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                      ) : (
                        <Video className="mr-2 h-5 w-5" />
                      )}
                      {cameraStarting ? "Opening Camera..." : "Open Continuous Camera"}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="w-full"
                      disabled={uploadsDisabled}
                      onClick={() => cameraInputRef.current?.click()}
                    >
                      <Camera className="mr-1.5 h-4 w-4" />
                      High-Quality Photo (Native Camera)
                    </Button>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={uploadsDisabled}
                    onClick={() => backInputRef.current?.click()}
                  >
                    <ImagePlus className="mr-1.5 h-4 w-4" />
                    {backFile ? "Back Attached ✓" : "Optional Back"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={uploadsDisabled}
                    onClick={() => galleryInputRef.current?.click()}
                  >
                    <Upload className="mr-1.5 h-4 w-4" />
                    Batch Gallery
                  </Button>
                </div>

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
              </CardContent>
            </Card>

            {/* Latest Captured Image (local preview, not sent to recognition) */}
            {lastCapture && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Latest Captured Image
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={lastCapture.url}
                    alt="Latest captured card"
                    className="h-24 w-20 rounded-md border object-contain bg-black"
                  />
                  <div className="min-w-0 text-[11px] text-muted-foreground space-y-0.5">
                    <p className="font-medium text-foreground truncate">
                      {lastCapture.name}
                    </p>
                    {lastCapture.width > 0 && lastCapture.height > 0 && (
                      <p>
                        {lastCapture.width}×{lastCapture.height}px · original quality
                      </p>
                    )}
                    <p>
                      Method: {lastCapture.method.replace(/_/g, " ")}
                    </p>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Latest Recognized Card Summary */}
            {latestRecognized && (
              <Card className="border-primary/25">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Latest Recognized Card
                    </CardTitle>
                    <Badge
                      variant={
                        latestRecognized.status === "matched" ? "default" : "secondary"
                      }
                      className="text-[10px]"
                    >
                      {latestRecognized.status === "matched"
                        ? "Verified Match"
                        : "Needs Review"}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-1 text-xs">
                  <p className="font-semibold text-sm">
                    {latestRecognized.cardName || "Unidentified Card"}
                  </p>
                  <p className="text-muted-foreground">
                    {[
                      latestRecognized.setName,
                      latestRecognized.cardNumber
                        ? `#${latestRecognized.cardNumber}`
                        : null,
                      latestRecognized.rarity,
                      latestRecognized.finish,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "Confirm exact printing on desktop"}
                  </p>
                  {latestRecognized.status === "needs_review" &&
                    latestRecognized.reviewReason && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-300 pt-1">
                        {latestRecognized.reviewReason}
                      </p>
                    )}
                </CardContent>
              </Card>
            )}

            {recent.length > 0 && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">
                    Scan Queue &amp; Recognition ({recent.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {recent.slice(0, 20).map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium truncate">
                          {item.cardName || item.fileName}
                        </p>
                        {item.detail && (
                          <p className="text-[11px] text-muted-foreground truncate">
                            {item.detail}
                          </p>
                        )}
                      </div>
                      {item.status === "uploading" ||
                      item.status === "queued" ||
                      item.status === "processing" ? (
                        <Loader2 className="h-4 w-4 animate-spin shrink-0 text-primary" />
                      ) : item.status === "matched" ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                      ) : item.status === "needs_review" ? (
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                      ) : item.status === "error" ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() => retryUpload(item.id)}
                        >
                          <RefreshCw className="mr-1 h-3 w-3" />
                          Retry
                        </Button>
                      ) : (
                        <AlertTriangle className="h-4 w-4 shrink-0 text-muted-foreground" />
                      )}
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
          </>
        )}
      </div>
    </div>
  );
}
