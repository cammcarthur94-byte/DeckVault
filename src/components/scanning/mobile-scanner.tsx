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
  Upload,
  Video,
  VideoOff,
  Wifi,
  WifiOff,
} from "lucide-react";
import {
  DEFAULT_USER_PREFERENCES,
  getDefaultGamePreference,
  orderGamesByPreference,
  type UserPreferences,
} from "@/lib/settings/preferences";
import { optimizeCardImageForUpload } from "@/lib/scanning/client-image";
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
  fileName: string;
  status: "queued" | "uploading" | "done" | "duplicate" | "error";
  detail?: string;
}

interface QueuedUploadTask {
  entryId: string;
  file: File;
  backFile: File | null;
  gameHint: string;
}

let uploadEntryCounter = 0;
function createUploadEntryId(): string {
  uploadEntryCounter += 1;
  return `${Date.now()}-${uploadEntryCounter}-${Math.random().toString(36).slice(2, 6)}`;
}

export function MobileScanner({ token }: { token: string }) {
  const [session, setSession] = useState<MobileSessionInfo | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadState, setLoadState] = useState<MobileLoadState>("loading");
  const [reloadKey, setReloadKey] = useState(0);
  const [online, setOnline] = useState(true);
  const [secureContext, setSecureContext] = useState(true);

  const [gameHint, setGameHint] = useState("auto");
  const [preferences, setPreferences] = useState<UserPreferences>(
    DEFAULT_USER_PREFERENCES
  );
  const autoStartedRef = useRef(false);
  const orderedGames = orderGamesByPreference(preferences.preferredGames);
  const [backFile, setBackFile] = useState<File | null>(null);
  const [recent, setRecent] = useState<RecentUpload[]>([]);
  const [inFlightCount, setInFlightCount] = useState(0);
  const [pendingFinish, setPendingFinish] = useState<PendingFinishPrompt | null>(null);
  const [verifyingFinish, setVerifyingFinish] = useState(false);
  const [showManualFinishPicker, setShowManualFinishPicker] = useState(false);
  const [finishVerifyMsg, setFinishVerifyMsg] = useState<string | null>(null);

  // Continuous live camera viewfinder state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const capturingRef = useRef(false);

  // Non-blocking background upload queue (concurrency = 2) + dedup set
  const queueRef = useRef<QueuedUploadTask[]>([]);
  const activeWorkersRef = useRef(0);
  const seenFingerprintsRef = useRef<Set<string>>(new Set());
  const queuedEntryIdsRef = useRef<Set<string>>(new Set());
  const retryTasksRef = useRef<Map<string, QueuedUploadTask>>(new Map());

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const backInputRef = useRef<HTMLInputElement | null>(null);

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

  // Keep session status current so paused/completed/expired sessions stop accepting photos.
  useEffect(() => {
    const sessionId = session?.id;
    if (!sessionId || loadState !== "ready") return;
    let cancelled = false;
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
          setOnline(true);
        }
      } catch {
        if (!cancelled) setOnline(false);
      }
    }, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [token, session?.id, loadState]);

  // Attach the stream only after React has rendered the video element.
  useEffect(() => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!cameraActive || !video || !stream) return;

    video.srcObject = stream;
    const markReady = () => {
      setVideoReady(video.videoWidth > 0 && video.videoHeight > 0);
    };
    video.addEventListener("loadedmetadata", markReady);
    if (video.readyState >= 1) markReady();
    video.play().catch(() => {
      setCameraError("Camera preview could not start. Tap Open Continuous Camera again.");
    });

    return () => {
      video.removeEventListener("loadedmetadata", markReady);
    };
  }, [cameraActive]);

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
            r.id === task.entryId ? { ...r, status: "uploading" } : r
          )
        );
        let fingerprint: string | null = null;
        try {
          const optimized = await optimizeCardImageForUpload(task.file);
          fingerprint = optimized.fingerprint;

          if (seenFingerprintsRef.current.has(optimized.fingerprint)) {
            retryTasksRef.current.delete(task.entryId);
            setRecent((prev) =>
              prev.map((r) =>
                r.id === task.entryId
                  ? {
                      ...r,
                      status: "duplicate",
                      detail: "Accidental duplicate skipped instantly",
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
          if (task.backFile) {
            const optBack = await optimizeCardImageForUpload(task.backFile);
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
                      status: "done",
                      detail: json.matchedName
                        ? `Matched: ${json.matchedName}`
                        : `Synced to desktop (${String(json.status).replace("_", " ")})`,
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

  function enqueueFiles(files: File[]) {
    if (session?.can_upload === false) return;
    const imageFiles = files.filter((f) => f.type.startsWith("image/"));
    if (imageFiles.length === 0) return;

    const currentBack = imageFiles.length === 1 ? backFile : null;
    if (currentBack) setBackFile(null);

    for (const file of imageFiles) {
      const entryId = createUploadEntryId();
      queuedEntryIdsRef.current.add(entryId);
      setRecent((prev) => [
        { id: entryId, fileName: file.name, status: "queued", detail: "Queued" },
        ...prev,
      ]);
      queueRef.current.push({
        entryId,
        file,
        backFile: currentBack,
        gameHint,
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
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 960 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setVideoReady(false);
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

  async function checkPendingFinishConfirmation() {
    try {
      const res = await fetch(`/api/scanning/mobile/${token}`);
      if (!res.ok) return;
      const json = await res.json().catch(() => ({}));
      if (json.pendingFinishItem) {
        setPendingFinish(json.pendingFinishItem);
        setShowManualFinishPicker(false);
        setFinishVerifyMsg(null);
      }
    } catch {
      // Non-blocking check
    }
  }

  async function runMultiAngleFinishVerification() {
    if (!pendingFinish || !videoRef.current || !videoReady || verifyingFinish) return;
    setVerifyingFinish(true);
    setFinishVerifyMsg("Gently tilt the card...");
    try {
      const video = videoRef.current;
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 720 / Math.max(1, video.videoWidth));
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");

      const blobs: Blob[] = [];
      for (let i = 0; i < 4; i += 1) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", 0.85)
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
    if (inFlightCount === 0 && recent.some((r) => r.status === "done")) {
      const timer = setTimeout(() => {
        checkPendingFinishConfirmation();
      }, 4500);
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inFlightCount, recent.length]);

  function stopLiveCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setVideoReady(false);
    setCameraActive(false);
  }

  useEffect(() => {
    if (
      autoStartedRef.current ||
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
    preferences.continuousMobileScanning,
    loadState,
    session?.id,
    session?.can_upload,
  ]);

  function captureLiveFrame() {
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

    const canvas = document.createElement("canvas");
    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      capturingRef.current = false;
      setCapturing(false);
      return;
    }

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        try {
          if (!blob) return;
          const file = new File([blob], `card-${Date.now()}.jpg`, {
            type: "image/jpeg",
          });
          enqueueFiles([file]);
        } finally {
          capturingRef.current = false;
          setCapturing(false);
        }
      },
      "image/jpeg",
      0.84
    );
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
    if (inFlightCount > 0) {
      return {
        label: "Uploading",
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
                Continuous capture · Live desktop sync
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

        <div className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${pairedConnection.tone}`}>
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
                render={<Link href={`/login?next=${encodeURIComponent(`/scan/${token}`)}`} />}
              >
                Sign In to Continue
              </Button>
              <p className="text-[11px] text-muted-foreground">
                If sign-in loops back here, confirm the QR link uses your public
                HTTPS domain and that the domain is listed in Supabase redirect URLs.
              </p>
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
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => setReloadKey((v) => v + 1)}
                >
                  <RefreshCw className="mr-1 h-3 w-3" />
                  Try Again
                </Button>
              </div>
              {loadState === "session_expired" && (
                <p className="text-[11px] text-muted-foreground">
                  Ask the desktop operator to create a new session and show a new
                  QR code.
                </p>
              )}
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
                  Captures compress automatically (~150 KB) and upload in the
                  background so you never wait between cards.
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

                {cameraError && (
                  <p className="text-xs text-destructive">{cameraError}</p>
                )}

                {pendingFinish && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50/90 dark:bg-amber-950/30 p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold">
                          Finish Needs Confirmation
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          <span className="font-medium text-foreground">
                            {pendingFinish.cardName}
                          </span>{" "}
                          may be {pendingFinish.availableFinishes.join(" or ")}. Move
                          your phone slightly to capture the foil pattern.
                        </p>
                      </div>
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

                {cameraActive ? (
                  <div className="space-y-2">
                    <div className="relative overflow-hidden rounded-lg border bg-black aspect-[3/4]">
                      <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        onLoadedMetadata={() => setVideoReady(true)}
                        className="h-full w-full object-cover"
                      />
                      <div className="pointer-events-none absolute inset-6 rounded-xl border-2 border-white/70 shadow-[0_0_0_9999px_rgba(0,0,0,0.18)]" />
                      {videoReady && (
                        <div className="pointer-events-none absolute inset-x-0 bottom-2 text-center text-[11px] font-medium text-white/90">
                          Hold one card inside the frame
                        </div>
                      )}
                      {!videoReady && (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-xs text-white">
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          Starting camera...
                        </div>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <Button
                        type="button"
                        size="lg"
                        className="col-span-2 h-12"
                        disabled={!videoReady || capturing || uploadsDisabled}
                        onClick={captureLiveFrame}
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
                      Native Single Photo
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
                    if (e.target.files?.length)
                      enqueueFiles(Array.from(e.target.files));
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
                    if (e.target.files?.length)
                      enqueueFiles(Array.from(e.target.files));
                    e.target.value = "";
                  }}
                />
              </CardContent>
            </Card>

            {recent.length > 0 && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">
                    Live Recognition Feed ({recent.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {recent.slice(0, 20).map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium truncate">{item.fileName}</p>
                        {item.detail && (
                          <p className="text-[11px] text-muted-foreground truncate">
                            {item.detail}
                          </p>
                        )}
                      </div>
                      {item.status === "uploading" || item.status === "queued" ? (
                        <Loader2 className="h-4 w-4 animate-spin shrink-0 text-primary" />
                      ) : item.status === "done" ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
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
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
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
