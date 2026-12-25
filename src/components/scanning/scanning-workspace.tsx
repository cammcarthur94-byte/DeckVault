"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  AlertTriangle,
  ArrowLeftRight,
  Camera,
  CheckCircle2,
  ChevronDown,
  Copy,
  Filter,
  FolderUp,
  History,
  ImagePlus,
  Loader2,
  Pause,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  UploadCloud,
  Wifi,
  WifiOff,
} from "lucide-react";
import {
  getDefaultGamePreference,
  orderGamesByPreference,
  type UserPreferences,
} from "@/lib/settings/preferences";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { optimizeCardImageForUpload } from "@/lib/scanning/client-image";
import {
  fetchWithRetry,
  UploadTimeoutError,
} from "@/lib/scanning/batch-upload";
import {
  mergeScanItemsWithLocal,
  sortScanItemsByBatchOrder,
} from "@/lib/scanning/batch-order";
import { resolveInitialSessionState } from "@/lib/scanning/session-selection";
import type {
  ScanItemRecord,
  ScanSessionRecord,
} from "@/components/scanning/types";
import { defaultScanSessionName } from "@/lib/scanning/format";
import { ScanResultsTable } from "@/components/scanning/scan-results-table";
import { ReviewItemDialog } from "@/components/scanning/review-item-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge, type SemanticTone } from "@/components/shared/status-badge";
import { PageHeader } from "@/components/shared/page-header";
import { Input } from "@/components/ui/input";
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

interface ScanningWorkspaceProps {
  initialSessions: ScanSessionRecord[];
  initialSessionId?: string | null;
  initialItemId?: string | null;
  visionProvider: "gemini" | "openai" | "none";
  businessName: string;
  preferences: UserPreferences;
}

function makePlaceholderScanItem(params: {
  id: string;
  sessionId: string;
  batchIndex: number;
  previewUrl: string;
  createdAt: string;
}): ScanItemRecord {
  return {
    id: params.id,
    session_id: params.sessionId,
    source_type: "desktop_upload",
    front_image_path: "",
    back_image_path: null,
    front_signed_url: params.previewUrl,
    back_signed_url: null,
    status: "processing",
    matched_catalog_id: null,
    matched_card: null,
    candidates: [],
    confidence_score: null,
    condition_estimate: null,
    condition_override: null,
    finish_override: null,
    language_override: null,
    game_hint: null,
    target_location_id: null,
    market_price_snapshot: null,
    currency: null,
    price_source: null,
    price_retrieved_at: null,
    image_quality_notes: null,
    review_reason: null,
    error_message: null,
    batch_index: params.batchIndex,
    vision_raw: { cardName: null },
    created_at: params.createdAt,
  };
}

export function ScanningWorkspace({
  initialSessions,
  initialSessionId = null,
  initialItemId = null,
  visionProvider,
  businessName,
  preferences,
}: ScanningWorkspaceProps) {
  const orderedGames = orderGamesByPreference(preferences.preferredGames);
  const [sessions, setSessions] = useState<ScanSessionRecord[]>(initialSessions);
  const initialSessionState = resolveInitialSessionState(
    initialSessionId,
    initialSessions
  );
  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    initialSessionState.activeSessionId
  );
  const [activeSession, setActiveSession] = useState<ScanSessionRecord | null>(
    initialSessionState.activeSession
  );
  // Step 1: 3-option launcher ("choose") -> clicking Computer or Mobile starts a brand-new blank session.
  const [intakeMode, setIntakeMode] = useState<"choose" | "upload" | "qr">(
    initialSessionState.intakeMode
  );
  const [endingAndStarting, setEndingAndStarting] = useState(false);
  const [items, setItems] = useState<ScanItemRecord[]>([]);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [mobileUrl, setMobileUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [qrStatus, setQrStatus] = useState<string | null>(null);
  const [qrGuidance, setQrGuidance] = useState<string[]>([]);
  const [showQrHelp, setShowQrHelp] = useState(true);
  const [realtimeStatus, setRealtimeStatus] = useState<
    "connected" | "reconnecting" | "polling" | "offline"
  >("polling");
  const [loadingSession, setLoadingSession] = useState(
    Boolean(initialSessionState.activeSessionId)
  );

  // Create session
  const [newSessionName, setNewSessionName] = useState("");
  const [creatingSession, setCreatingSession] = useState(false);

  // Uploads
  const [gameHint, setGameHint] = useState<string>(() =>
    getDefaultGamePreference(preferences)
  );
  const [uploadProgress, setUploadProgress] = useState<{
    total: number;
    completed: number;
    duplicates: number;
    failed: number;
  } | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [launcherDragActive, setLauncherDragActive] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerInfo, setBannerInfo] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [uploadPreviews, setUploadPreviews] = useState<
    Array<{
      id: string;
      name: string;
      url: string;
      status: "queued" | "uploading" | "done" | "failed";
    }>
  >([]);
  const previewUrlsRef = useRef<string[]>([]);
  const pendingReviewItemIdRef = useRef<string | null>(initialItemId);

  // Review dialog
  const [reviewItem, setReviewItem] = useState<ScanItemRecord | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const seenFingerprintsRef = useRef<Set<string>>(new Set());
  const localUploadFilesRef = useRef<
    Map<string, { file: File; batchIndex: number }>
  >(new Map());
  const batchIndexRef = useRef(0);
  const realtimeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadSeqRef = useRef(0);

  const openPendingReviewItem = useCallback((list: ScanItemRecord[]) => {
    const pendingId = pendingReviewItemIdRef.current;
    if (!pendingId) return;
    const match = list.find((item) => item.id === pendingId);
    if (match) {
      setReviewItem(match);
      pendingReviewItemIdRef.current = null;
    }
  }, [setReviewItem]);

  const syncBatchIndexFloor = useCallback((items: ScanItemRecord[]) => {
    for (const item of items) {
      if (typeof item.batch_index === "number") {
        batchIndexRef.current = Math.max(
          batchIndexRef.current,
          item.batch_index + 1
        );
      }
    }
  }, []);

  useEffect(() => {
    batchIndexRef.current = 0;
    localUploadFilesRef.current.clear();
  }, [activeSessionId]);

  const loadSessionDetail = useCallback(async (sessionId: string) => {
    const seq = ++loadSeqRef.current;
    setLoadingSession(true);
    setBannerError(null);
    try {
      const res = await fetch(`/api/scanning/sessions/${sessionId}`);
      const json = await res.json();
      if (seq !== loadSeqRef.current) return;
      if (!res.ok) {
        setBannerError(json.error || "Failed to load scanning session.");
        return;
      }
      setActiveSession(json.session);
      const dedupedItems: ScanItemRecord[] = Array.from(
        new Map<string, ScanItemRecord>(
          (json.items ?? []).map(
            (item: ScanItemRecord) => [item.id, item] as [string, ScanItemRecord]
          )
        ).values()
      );
      syncBatchIndexFloor(dedupedItems);
      openPendingReviewItem(dedupedItems);
      setItems((prev) =>
        mergeScanItemsWithLocal(dedupedItems, prev, sessionId)
      );
      setQrDataUrl(json.qrDataUrl ?? null);
      setMobileUrl(json.mobileUrl ?? null);
      setQrError(json.qrError ?? null);
      setQrStatus(json.qrStatus ?? null);
      setQrGuidance(Array.isArray(json.qrGuidance) ? json.qrGuidance : []);
      setSessions((prev) => {
        const exists = prev.some((s) => s.id === json.session.id);
        return exists
          ? prev.map((s) => (s.id === json.session.id ? json.session : s))
          : [json.session, ...prev];
      });
    } catch {
      if (seq === loadSeqRef.current) {
        setBannerError("Network error while loading scanning session.");
      }
    } finally {
      if (seq === loadSeqRef.current) setLoadingSession(false);
    }
  }, [syncBatchIndexFloor, openPendingReviewItem]);

  useEffect(() => {
    if (!activeSessionId) return;
    void loadSessionDetail(activeSessionId);
  }, [activeSessionId, loadSessionDetail]);

  // Keep state in sync when the URL requests another session (back/forward or link navigation).
  useEffect(() => {
    if (!initialSessionId) return;
    const matched =
      initialSessions.find((session) => session.id === initialSessionId) ?? null;
    setActiveSessionId((prev) =>
      prev === initialSessionId ? prev : initialSessionId
    );
    setActiveSession((prev) =>
      prev?.id === initialSessionId ? prev : matched
    );
    setIntakeMode((prev) => (prev === "choose" ? "upload" : prev));
  }, [initialSessionId, initialSessions]);

  // Reflect the selected session in the URL so refreshes and shared links reopen it.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.location.pathname !== "/scanning") return;
    const url = new URL(window.location.href);
    if (activeSessionId) {
      if (url.searchParams.get("session") === activeSessionId) return;
      url.searchParams.set("session", activeSessionId);
    } else {
      if (!url.searchParams.has("session")) return;
      url.searchParams.delete("session");
    }
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`
    );
  }, [activeSessionId]);

  // Realtime with reconnect, polling fallback, focus refresh, and deduplicated reloads.
  useEffect(() => {
    const sessionId = activeSessionId;
    if (!sessionId) return;
    const activeId: string = sessionId;
    const supabase = createSupabaseBrowserClient();
    let closed = false;
    let channel: RealtimeChannel | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    function stopPolling() {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    }

    function applyStatus(status: "connected" | "reconnecting" | "polling" | "offline") {
      if (closed) return;
      setRealtimeStatus(status);
      stopPolling();
      if (status !== "offline") {
        // Keep a lightweight 8s safety poll even when Realtime reports connected
        // so mobile uploads always appear in Session Progress without manual refresh.
        const intervalMs = status === "connected" ? 8000 : 4000;
        pollTimer = setInterval(() => {
          if (document.visibilityState === "visible" && navigator.onLine) {
            loadSessionDetail(activeId);
          }
        }, intervalMs);
      }
    }

    function scheduleReload() {
      if (realtimeTimerRef.current) clearTimeout(realtimeTimerRef.current);
      realtimeTimerRef.current = setTimeout(() => {
        loadSessionDetail(activeId);
      }, 350);
    }

    function connect() {
      if (closed) return;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (!navigator.onLine) {
        applyStatus("offline");
        return;
      }
      if (!supabase) {
        applyStatus("polling");
        return;
      }

      if (channel) {
        supabase.removeChannel(channel);
        channel = null;
      }
      applyStatus("reconnecting");

      channel = supabase
        .channel(`scan-session-${activeId}-${Date.now()}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "scan_items",
            filter: `session_id=eq.${activeId}`,
          },
          scheduleReload
        )
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "scan_sessions",
            filter: `id=eq.${activeId}`,
          },
          scheduleReload
        )
        .subscribe((status) => {
          if (closed) return;
          if (status === "SUBSCRIBED") {
            applyStatus("connected");
            loadSessionDetail(activeId);
          } else if (status === "TIMED_OUT" || status === "CHANNEL_ERROR") {
            applyStatus("reconnecting");
            if (reconnectTimer) clearTimeout(reconnectTimer);
            reconnectTimer = setTimeout(connect, 3000);
          } else if (status === "CLOSED") {
            applyStatus(navigator.onLine ? "polling" : "offline");
          }
        });
    }

    function handleFocus() {
      if (navigator.onLine) loadSessionDetail(activeId);
    }
    function handleVisibility() {
      if (!document.hidden && navigator.onLine) loadSessionDetail(activeId);
    }
    function handleOnline() {
      applyStatus("reconnecting");
      connect();
    }
    function handleOffline() {
      applyStatus("offline");
    }

    window.addEventListener("focus", handleFocus);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    document.addEventListener("visibilitychange", handleVisibility);

    connect();

    return () => {
      closed = true;
      if (realtimeTimerRef.current) clearTimeout(realtimeTimerRef.current);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      stopPolling();
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      document.removeEventListener("visibilitychange", handleVisibility);
      if (channel && supabase) {
        supabase.removeChannel(channel);
      } else if (channel) {
        channel.unsubscribe();
      }
    };
  }, [activeSessionId, loadSessionDetail]);

  async function handleCreateSession(e: React.FormEvent) {
    e.preventDefault();
    const name = newSessionName.trim() || defaultScanSessionName("Scan Batch");
    setCreatingSession(true);
    setBannerError(null);
    try {
      const res = await fetch("/api/scanning/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const json = await res.json();
      if (!res.ok) {
        setBannerError(json.error || "Could not create session.");
        return;
      }
      setSessions((prev) => [json.session, ...prev]);
      setActiveSessionId(json.session.id);
      setActiveSession(json.session);
      setIntakeMode("upload");
      setQrDataUrl(json.qrDataUrl ?? null);
      setMobileUrl(json.mobileUrl ?? null);
      setQrError(json.qrError ?? null);
      setQrStatus(json.qrStatus ?? null);
      setQrGuidance(Array.isArray(json.qrGuidance) ? json.qrGuidance : []);
      setNewSessionName("");
      setItems([]);
      setUploadPreviews([]);
      for (const url of previewUrlsRef.current) URL.revokeObjectURL(url);
      previewUrlsRef.current = [];
    } finally {
      setCreatingSession(false);
    }
  }

  useEffect(() => {
    return () => {
      for (const url of previewUrlsRef.current) URL.revokeObjectURL(url);
    };
  }, []);

  async function handleSessionStatus(
    status: ScanSessionRecord["status"]
  ) {
    if (!activeSessionId) return;
    const res = await fetch(`/api/scanning/sessions/${activeSessionId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      setBannerError(json.error || "Could not update session status.");
      return;
    }
    const json = await res.json();
    setActiveSession(json.session);
    setSessions((prev) =>
      prev.map((s) => (s.id === json.session.id ? json.session : s))
    );
    await loadSessionDetail(activeSessionId);
  }

  async function handleRotateToken() {
    if (!activeSessionId) return;
    setBannerError(null);
    const res = await fetch(`/api/scanning/sessions/${activeSessionId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rotateToken: true }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setBannerError(json.error || "Could not rotate the mobile QR token.");
      return;
    }
    await loadSessionDetail(activeSessionId);
    setBannerInfo("New mobile QR generated. Old scan links no longer work.");
  }

  async function sendCardUpload(params: {
    sessionId: string;
    file: File;
    batchIndex: number;
    gameHintValue: string;
    uploadSource?: "folder";
  }): Promise<
    | { ok: true; scanItemId: string; duplicate: boolean; savedBytes: number }
    | { ok: false; reason: string }
  > {
    let sessionFingerprint: string | null = null;
    try {
      const optimized = await optimizeCardImageForUpload(params.file, {
        maxDimension: 1024,
        quality: 0.84,
      });
      sessionFingerprint = `${params.sessionId}:${optimized.fingerprint}`;

      // Instant client-side duplicate detection (zero network or AI call).
      if (seenFingerprintsRef.current.has(sessionFingerprint)) {
        return { ok: true, scanItemId: "", duplicate: true, savedBytes: 0 };
      }
      seenFingerprintsRef.current.add(sessionFingerprint);
      const savedBytes = Math.max(
        0,
        optimized.originalBytes - optimized.optimizedBytes
      );

      const fd = new FormData();
      fd.append("front", optimized.file);
      fd.append("sourceType", "desktop_upload");
      if (params.uploadSource) fd.append("uploadSource", params.uploadSource);
      fd.append("batchIndex", String(params.batchIndex));
      if (params.gameHintValue !== "auto") {
        fd.append("gameHint", params.gameHintValue);
      }

      const res = await fetchWithRetry(
        `/api/scanning/sessions/${params.sessionId}/upload?async=true`,
        { method: "POST", body: fd }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        seenFingerprintsRef.current.delete(sessionFingerprint);
        const reason =
          typeof json.error === "string" && json.error.trim()
            ? json.error.trim().slice(0, 180)
            : `Upload failed (HTTP ${res.status})`;
        return { ok: false, reason };
      }
      return {
        ok: true,
        scanItemId:
          typeof json.scanItemId === "string" ? json.scanItemId : "",
        duplicate: Boolean(json.duplicate),
        savedBytes,
      };
    } catch (err) {
      if (sessionFingerprint) {
        seenFingerprintsRef.current.delete(sessionFingerprint);
      }
      if (err instanceof UploadTimeoutError) {
        return { ok: false, reason: err.message };
      }
      const rawReason =
        err instanceof Error && err.message
          ? err.message
          : "Network error during upload";
      return { ok: false, reason: rawReason.slice(0, 180) };
    }
  }

  async function uploadFiles(
    fileList: FileList | File[],
    options?: { fromFolder?: boolean; sessionId?: string }
  ) {
    const sessionId: string = options?.sessionId ?? activeSessionId ?? "";
    if (!sessionId) {
      setBannerError("Create or select a scanning session first.");
      return;
    }
    const imageFiles = Array.from(fileList).filter((f) =>
      f.type.startsWith("image/")
    );
    if (imageFiles.length === 0) {
      setBannerError("No supported image files selected.");
      return;
    }

    setBannerError(null);
    setBannerInfo(null);
    setUploadProgress({
      total: imageFiles.length,
      completed: 0,
      duplicates: 0,
      failed: 0,
    });

    // Keep lightweight previews so users can see which cards are queued or failed.
    for (const url of previewUrlsRef.current) URL.revokeObjectURL(url);
    previewUrlsRef.current = [];

    const batchTimestamp = Date.now();
    const batchStartIndex = batchIndexRef.current;
    const entries = imageFiles.map((file, index) => {
      const batchIndex = batchStartIndex + index;
      const url = URL.createObjectURL(file);
      previewUrlsRef.current.push(url);
      const previewId = `${batchTimestamp}-${index}-${file.name}`;
      const placeholderId = `pending-${sessionId}-${batchTimestamp}-${index}`;
      return {
        previewId,
        placeholderId,
        file,
        name: file.name || `Card ${index + 1}`,
        url,
        batchIndex,
      };
    });
    batchIndexRef.current = batchStartIndex + entries.length;

    setUploadPreviews(
      entries.map((entry) => ({
        id: entry.previewId,
        name: entry.name,
        url: entry.url,
        status: "queued",
      }))
    );

    // Render placeholder rows immediately, in exact upload order.
    const placeholderItems = entries.map((entry) =>
      makePlaceholderScanItem({
        id: entry.placeholderId,
        sessionId,
        batchIndex: entry.batchIndex,
        previewUrl: entry.url,
        createdAt: new Date(batchTimestamp + entry.batchIndex).toISOString(),
      })
    );
    setItems((prev) =>
      sortScanItemsByBatchOrder([...prev, ...placeholderItems])
    );

    function markPreview(
      previewId: string,
      status: "uploading" | "done" | "failed"
    ) {
      setUploadPreviews((prev) =>
        prev.map((item) =>
          item.id === previewId ? { ...item, status } : item
        )
      );
    }

    // Controlled queue: max 4 simultaneous uploads, 20s per-card timeout,
    // exponential backoff retries for 429/5xx.
    const queue = [...entries];
    const CONCURRENCY = Math.min(4, queue.length);
    let completed = 0;
    let duplicates = 0;
    let failed = 0;
    let savedBytes = 0;

    async function worker() {
      while (queue.length > 0) {
        const entry = queue.shift();
        if (!entry) break;
        markPreview(entry.previewId, "uploading");

        const result = await sendCardUpload({
          sessionId,
          file: entry.file,
          batchIndex: entry.batchIndex,
          gameHintValue: gameHint,
          uploadSource: options?.fromFolder ? "folder" : undefined,
        });

        if (result.ok) {
          savedBytes += result.savedBytes;
          if (result.duplicate) {
            duplicates += 1;
            markPreview(entry.previewId, "done");
            setItems((prev) =>
              prev.filter((item) => item.id !== entry.placeholderId)
            );
          } else if (result.scanItemId) {
            markPreview(entry.previewId, "done");
            const realId = result.scanItemId;
            setItems((prev) =>
              sortScanItemsByBatchOrder(
                prev.map((item) =>
                  item.id === entry.placeholderId
                    ? {
                        ...item,
                        id: realId,
                        status: "queued" as const,
                        batch_index: entry.batchIndex,
                      }
                    : item
                )
              )
            );
          } else {
            failed += 1;
            markPreview(entry.previewId, "failed");
            const reason = "Upload succeeded without a scan item id";
            localUploadFilesRef.current.set(entry.placeholderId, {
              file: entry.file,
              batchIndex: entry.batchIndex,
            });
            setItems((prev) =>
              prev.map((item) =>
                item.id === entry.placeholderId
                  ? {
                      ...item,
                      status: "failed" as const,
                      error_message: reason,
                      review_reason: reason,
                    }
                  : item
              )
            );
            setBannerError(`Failed to process ${entry.name}: ${reason}`);
          }
        } else {
          failed += 1;
          markPreview(entry.previewId, "failed");
          localUploadFilesRef.current.set(entry.placeholderId, {
            file: entry.file,
            batchIndex: entry.batchIndex,
          });
          // Keep the row in the table with a short error and Retry action.
          setItems((prev) =>
            prev.map((item) =>
              item.id === entry.placeholderId
                ? {
                    ...item,
                    status: "failed" as const,
                    error_message: result.reason,
                    review_reason: result.reason,
                  }
                : item
            )
          );
          setBannerError(`Failed to process ${entry.name}: ${result.reason}`);
        }

        completed += 1;
        setUploadProgress({
          total: imageFiles.length,
          completed,
          duplicates,
          failed,
        });
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    await loadSessionDetail(sessionId);
    const savedMb = (savedBytes / (1024 * 1024)).toFixed(1);
    setBannerInfo(
      `Processed ${completed} file(s)${savedBytes > 50_000 ? ` (${savedMb} MB compressed)` : ""}${duplicates ? ` (${duplicates} duplicate skipped)` : ""}${failed ? ` (${failed} failed)` : ""}.`
    );
  }

  async function retryLocalUpload(item: ScanItemRecord) {
    const pending = localUploadFilesRef.current.get(item.id);
    if (!pending) return;
    setItems((prev) =>
      sortScanItemsByBatchOrder(
        prev.map((entry) =>
          entry.id === item.id
            ? {
                ...entry,
                status: "processing" as const,
                error_message: null,
                review_reason: null,
              }
            : entry
        )
      )
    );
    const result = await sendCardUpload({
      sessionId: item.session_id,
      file: pending.file,
      batchIndex: pending.batchIndex,
      gameHintValue: gameHint,
    });
    if (result.ok) {
      localUploadFilesRef.current.delete(item.id);
      if (result.duplicate) {
        setItems((prev) => prev.filter((entry) => entry.id !== item.id));
      } else if (result.scanItemId) {
        const realId = result.scanItemId;
        setItems((prev) =>
          sortScanItemsByBatchOrder(
            prev.map((entry) =>
              entry.id === item.id
                ? {
                    ...entry,
                    id: realId,
                    status: "queued" as const,
                    error_message: null,
                    review_reason: null,
                  }
                : entry
            )
          )
        );
      }
      await loadSessionDetail(item.session_id);
    } else {
      setItems((prev) =>
        prev.map((entry) =>
          entry.id === item.id
            ? {
                ...entry,
                status: "failed" as const,
                error_message: result.reason,
                review_reason: result.reason,
              }
            : entry
        )
      );
      setBannerError(`Retry failed: ${result.reason}`);
    }
  }

  async function handleRetryItem(item: ScanItemRecord) {
    if (item.id.startsWith("local-") || item.id.startsWith("pending-")) {
      await retryLocalUpload(item);
      return;
    }
    setItems((prev) =>
      prev.map((entry) =>
        entry.id === item.id
          ? {
              ...entry,
              status: "processing" as const,
              error_message: null,
              review_reason: null,
            }
          : entry
      )
    );
    try {
      const res = await fetch(`/api/scanning/items/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retry" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const reason =
          typeof json.error === "string" && json.error.trim()
            ? json.error.trim().slice(0, 180)
            : `Retry failed (HTTP ${res.status})`;
        setItems((prev) =>
          prev.map((entry) =>
            entry.id === item.id
              ? {
                  ...entry,
                  status: "failed" as const,
                  error_message: reason,
                  review_reason: reason,
                }
              : entry
          )
        );
        setBannerError(`Retry failed: ${reason}`);
        return;
      }
      if (activeSessionId) await loadSessionDetail(activeSessionId);
    } catch (err) {
      const reason =
        err instanceof Error && err.message
          ? err.message.slice(0, 180)
          : "Network error while retrying scan";
      setItems((prev) =>
        prev.map((entry) =>
          entry.id === item.id
            ? {
                ...entry,
                status: "failed" as const,
                error_message: reason,
                review_reason: reason,
              }
            : entry
        )
      );
      setBannerError(`Retry failed: ${reason}`);
    }
  }

  async function startFreshSessionForMode(mode: "upload" | "qr") {
    if (creatingSession) return;
    setCreatingSession(true);
    setBannerError(null);
    setBannerInfo(null);
    const defaultLabel = mode === "qr" ? "Mobile Scan" : "Computer Scan";
    const sessionName = newSessionName.trim() || defaultScanSessionName(defaultLabel);
    try {
      const res = await fetch("/api/scanning/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: sessionName }),
      });
      const json = await res.json();
      if (!res.ok) {
        setBannerError(json.error || "Could not create scanning session.");
        return;
      }
      const created: ScanSessionRecord = json.session;
      setSessions((prev) => [created, ...prev]);
      setActiveSession(created);
      setActiveSessionId(created.id);
      setQrDataUrl(json.qrDataUrl ?? null);
      setMobileUrl(json.mobileUrl ?? null);
      setQrError(json.qrError ?? null);
      setQrStatus(json.qrStatus ?? null);
      setQrGuidance(Array.isArray(json.qrGuidance) ? json.qrGuidance : []);
      setItems([]);
      setUploadPreviews([]);
      for (const url of previewUrlsRef.current) URL.revokeObjectURL(url);
      previewUrlsRef.current = [];
      setNewSessionName("");
      setIntakeMode(mode);
    } catch {
      setBannerError("Network error while creating scanning session.");
    } finally {
      setCreatingSession(false);
    }
  }

  async function handleEndSessionAndReturn() {
    if (!activeSessionId || !activeSession) return;
    await handleSessionStatus("completed");
    setBannerInfo(
      `Ended session #${activeSession.id.slice(0, 8).toUpperCase()} (${activeSession.name}). Start a new scan below when ready.`
    );
  }

  async function handleEndAndStartNewSession() {
    if (endingAndStarting) return;
    setEndingAndStarting(true);
    setBannerError(null);
    setBannerInfo(null);
    const sessionName = newSessionName.trim() || defaultScanSessionName("Scan Batch");
    try {
      if (activeSessionId && activeSession && activeSession.status !== "completed") {
        await fetch(`/api/scanning/sessions/${activeSessionId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "completed" }),
        });
      }
      const res = await fetch("/api/scanning/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: sessionName }),
      });
      const json = await res.json();
      if (!res.ok) {
        setBannerError(json.error || "Could not start a new scan session.");
        return;
      }
      const created: ScanSessionRecord = json.session;
      setSessions((prev) => [
        created,
        ...prev.map((s) =>
          s.id === activeSessionId ? { ...s, status: "completed" as const } : s
        ),
      ]);
      setActiveSession(created);
      setActiveSessionId(created.id);
      setQrDataUrl(json.qrDataUrl ?? null);
      setMobileUrl(json.mobileUrl ?? null);
      setQrError(json.qrError ?? null);
      setQrStatus(json.qrStatus ?? null);
      setQrGuidance(Array.isArray(json.qrGuidance) ? json.qrGuidance : []);
      setItems([]);
      setUploadPreviews([]);
      for (const url of previewUrlsRef.current) URL.revokeObjectURL(url);
      previewUrlsRef.current = [];
      setNewSessionName("");
      setIntakeMode("upload");
      setBannerInfo(
        `Previous session completed. Started fresh session "${created.name}".`
      );
    } catch {
      setBannerError("Network error while starting a new session.");
    } finally {
      setEndingAndStarting(false);
    }
  }

  async function handleDeleteItem(itemId: string) {
    if (itemId.startsWith("local-") || itemId.startsWith("pending-")) {
      localUploadFilesRef.current.delete(itemId);
      setItems((prev) => prev.filter((item) => item.id !== itemId));
      return;
    }
    const res = await fetch(`/api/scanning/items/${itemId}`, {
      method: "DELETE",
    });
    if (res.ok && activeSessionId) {
      await loadSessionDetail(activeSessionId);
    }
  }

  async function handleDiscardDraft(sessionId: string) {
    setBannerError(null);
    const res = await fetch(`/api/scanning/sessions/${sessionId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "canceled" }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setBannerError(json.error || "Could not discard the draft session.");
      return;
    }
    setSessions((prev) =>
      prev.map((s) =>
        s.id === sessionId
          ? (json.session ?? { ...s, status: "canceled" as const })
          : s
      )
    );
    if (activeSessionId === sessionId) {
      setActiveSession(json.session ?? null);
      setActiveSessionId(null);
      setIntakeMode("choose");
    }
    setBannerInfo("Empty draft session discarded.");
  }

  async function handleLauncherDrop(files: File[]) {
    if (creatingSession) return;
    const imageFiles = files.filter((f) => f.type.startsWith("image/"));
    if (imageFiles.length === 0) {
      setBannerError("No supported image files selected.");
      return;
    }
    setCreatingSession(true);
    setBannerError(null);
    setBannerInfo(null);
    const sessionName =
      newSessionName.trim() || defaultScanSessionName("Computer Scan");
    try {
      const res = await fetch("/api/scanning/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: sessionName }),
      });
      const json = await res.json();
      if (!res.ok) {
        setBannerError(json.error || "Could not create scanning session.");
        return;
      }
      const created: ScanSessionRecord = json.session;
      setSessions((prev) => [created, ...prev]);
      setActiveSession(created);
      setActiveSessionId(created.id);
      setQrDataUrl(json.qrDataUrl ?? null);
      setMobileUrl(json.mobileUrl ?? null);
      setQrError(json.qrError ?? null);
      setQrStatus(json.qrStatus ?? null);
      setQrGuidance(Array.isArray(json.qrGuidance) ? json.qrGuidance : []);
      setItems([]);
      setUploadPreviews([]);
      for (const url of previewUrlsRef.current) URL.revokeObjectURL(url);
      previewUrlsRef.current = [];
      setNewSessionName("");
      setIntakeMode("upload");
      await uploadFiles(imageFiles, { sessionId: created.id });
    } catch {
      setBannerError("Network error while creating scanning session.");
    } finally {
      setCreatingSession(false);
    }
  }

  const mobileUploads = items.filter((item) => item.source_type === "mobile_qr").length;
  const failedScans = items.filter((item) => item.status === "failed").length;
  const latestItem = [...items].sort(
    (a, b) =>
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  )[0];
  const latestRecognizedName =
    latestItem?.matched_card?.card_name ||
    latestItem?.vision_raw?.cardName ||
    null;

  const mobilePairing = (() => {
    if (qrStatus === "configuration_required" || (qrError && !qrDataUrl && qrStatus !== "session_expired" && qrStatus !== "session_unavailable")) {
      return {
        label: "Configuration Required",
        tone: "warning" as SemanticTone,
        detail: "Mobile QR is disabled until a public HTTPS origin is configured.",
      };
    }
    if (qrStatus === "session_expired" || qrStatus === "session_unavailable") {
      return {
        label: qrStatus === "session_expired" ? "Session Expired" : "Session Closed",
        tone: "neutral" as SemanticTone,
        detail: qrError || "Create a new session to scan more cards.",
      };
    }
    if (!qrDataUrl) {
      return {
        label: "Preparing QR...",
        tone: "neutral" as SemanticTone,
        detail: "Generating a secure scan link for this session.",
      };
    }
    if (realtimeStatus === "offline") {
      return {
        label: "Connection Failed",
        tone: "danger" as SemanticTone,
        detail: "Desktop is offline. Reconnect it, then refresh the QR card.",
      };
    }
    if (realtimeStatus === "reconnecting") {
      return {
        label: "Reconnecting",
        tone: "warning" as SemanticTone,
        detail: "Restoring live updates from the scanning session...",
      };
    }
    if (mobileUploads > 0) {
      return {
        label: "Connected",
        tone: "success" as SemanticTone,
        detail: `${mobileUploads} mobile scan(s) received. New captures appear here live.`,
      };
    }
    return {
      label: "Ready to Connect",
      tone: "info" as SemanticTone,
      detail: "Scan the QR code or copy the link to open the phone scanner.",
    };
  })();

  async function copyMobileLink() {
    if (!mobileUrl) return;
    try {
      await navigator.clipboard.writeText(mobileUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      setBannerError("Could not copy the link. Select the link and copy it manually.");
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Card Scanning"
        description={`${businessName} · Pair a phone via QR, drop images or folders, verify matches, and push directly to inventory.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Scanning" },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-9"
              nativeButton={false}
              render={<Link href="/scan-history" />}
            >
              <History className="mr-1.5 h-4 w-4" />
              Recent Sessions
            </Button>
            <form onSubmit={handleCreateSession} className="flex flex-wrap gap-2">
              <Input
                className="w-44 sm:w-52 h-9 text-sm"
                placeholder="New session name..."
                value={newSessionName}
                onChange={(e) => setNewSessionName(e.target.value)}
                disabled={creatingSession}
              />
              <Button type="submit" size="sm" className="h-9" disabled={creatingSession}>
                {creatingSession ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="mr-1.5 h-4 w-4" />
                )}
                New Session
              </Button>
            </form>
          </div>
        }
      />

      {visionProvider === "none" && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>AI Vision Key Not Configured (Manual Catalog Matching Active)</AlertTitle>
          <AlertDescription className="text-xs">
            Uploaded card images are stored securely and queued for manual
            matching against live catalogs (Scryfall, Pokémon TCG, YGOPRODeck,
            DigimonCard). Add{" "}
            <code className="font-mono">GEMINI_API_KEY</code> or{" "}
            <code className="font-mono">OPENAI_API_KEY</code> to{" "}
            <code className="font-mono">.env.local</code> to enable automated
            OCR + AI Vision extraction.
          </AlertDescription>
        </Alert>
      )}

      {bannerError && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="text-xs">{bannerError}</AlertDescription>
        </Alert>
      )}

      {bannerInfo && (
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription className="text-xs">{bannerInfo}</AlertDescription>
        </Alert>
      )}

      {/* Session Selector Bar (shown only when inside an active/selected session) */}
      {activeSession && intakeMode !== "choose" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="rounded-md bg-muted px-2 py-1 font-mono text-xs font-semibold text-foreground">
              #{activeSession.id.slice(0, 8).toUpperCase()}
            </span>
            <Select
              items={Object.fromEntries(
                sessions.map((s) => [
                  s.id,
                  `${s.name} (${s.total_items} scans · ${s.status})`,
                ])
              )}
              value={activeSessionId || ""}
              onValueChange={(v) => {
                if (v) {
                  setActiveSessionId(v);
                  setActiveSession(
                    sessions.find((session) => session.id === v) ?? null
                  );
                  setIntakeMode("upload");
                  setItems([]);
                }
              }}
            >
              <SelectTrigger className="w-60 sm:w-72 h-8 text-xs">
                <SelectValue placeholder="Select session" />
              </SelectTrigger>
              <SelectContent>
                {sessions.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name} ({s.total_items} scans · {s.status})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <StatusBadge status={activeSession.status} className="capitalize" />
            <StatusBadge
              status={realtimeStatus}
              label={
                realtimeStatus === "connected"
                  ? "Live"
                  : realtimeStatus === "reconnecting"
                    ? "Reconnecting"
                    : realtimeStatus === "polling"
                      ? "Polling"
                      : "Offline"
              }
              tone={
                realtimeStatus === "connected"
                  ? "success"
                  : realtimeStatus === "offline"
                    ? "danger"
                    : "warning"
              }
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeSession.status === "paused" ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() => handleSessionStatus("active")}
              >
                <Play className="mr-1 h-3.5 w-3.5" /> Resume
              </Button>
            ) : activeSession.status !== "completed" ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() => handleSessionStatus("paused")}
              >
                <Pause className="mr-1 h-3.5 w-3.5" /> Pause
              </Button>
            ) : null}
            {activeSession.status !== "completed" && (
              <Button
                size="xs"
                variant="destructive"
                onClick={handleEndSessionAndReturn}
              >
                <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> End Session
              </Button>
            )}
            <Button
              size="xs"
              variant="default"
              disabled={endingAndStarting}
              onClick={handleEndAndStartNewSession}
            >
              {endingAndStarting ? (
                <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="mr-1 h-3.5 w-3.5" />
              )}
              New Session
            </Button>
            {activeSession.status === "active" &&
              activeSession.total_items === 0 && (
                <Button
                  size="xs"
                  variant="ghost"
                  title="Discard this empty draft session"
                  onClick={() => void handleDiscardDraft(activeSession.id)}
                >
                  <Trash2 className="mr-1 h-3.5 w-3.5" /> Discard Draft
                </Button>
              )}
            <Button
              size="xs"
              variant="ghost"
              onClick={() => activeSessionId && loadSessionDetail(activeSessionId)}
              title="Refresh session"
              aria-label="Refresh session"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingSession ? "animate-spin" : ""}`}
              />
            </Button>
          </div>
        </div>
      )}

      {/* Step 1: 3-Option Launcher vs Step 2: Blank Session + Focused Intake + Scan Details + Table */}
      {activeSessionId && !activeSession ? (
        <Card className="shadow-xs">
          <CardContent className="flex flex-col items-center justify-center gap-2 py-12 text-center">
            {loadingSession || !bannerError ? (
              <>
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                <p className="text-sm font-medium">Loading scan session...</p>
                <p className="text-xs text-muted-foreground">
                  Fetching the scanned items for this batch.
                </p>
              </>
            ) : (
              <>
                <AlertTriangle className="h-6 w-6 text-destructive" />
                <p className="text-sm font-medium">
                  Could not open this scan session
                </p>
                <p className="max-w-md text-xs text-muted-foreground">
                  {bannerError}
                </p>
                <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      if (activeSessionId) void loadSessionDetail(activeSessionId);
                    }}
                  >
                    Try again
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    nativeButton={false}
                    render={<Link href="/scan-history" />}
                  >
                    Back to Scan History
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      ) : intakeMode === "choose" || !activeSession ? (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-3">
            {/* Option 1: Upload from Computer (drag-and-drop zone) */}
            <button
              type="button"
              disabled={creatingSession}
              onClick={() => void startFreshSessionForMode("upload")}
              onDragOver={(e) => {
                e.preventDefault();
                setLauncherDragActive(true);
              }}
              onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                setLauncherDragActive(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setLauncherDragActive(false);
                if (e.dataTransfer.files?.length) {
                  void handleLauncherDrop(Array.from(e.dataTransfer.files));
                }
              }}
              className={`group flex flex-col items-start justify-between rounded-xl border-2 border-dashed bg-card p-6 text-left shadow-xs transition-all disabled:opacity-60 ${
                launcherDragActive
                  ? "scale-[1.01] border-primary bg-primary/5"
                  : "border-border hover:border-primary hover:bg-primary/[0.03]"
              }`}
            >
              <div
                className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${
                  launcherDragActive
                    ? "bg-primary text-primary-foreground"
                    : "bg-primary/10 text-primary group-hover:bg-primary group-hover:text-primary-foreground"
                }`}
              >
                {creatingSession ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <UploadCloud className="h-5 w-5" />
                )}
              </div>
              <div className="mt-4 space-y-1.5">
                <h3 className="text-base font-semibold text-foreground">
                  Upload from Computer
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {launcherDragActive
                    ? "Release to start a session and upload these cards."
                    : "Drag and drop files here or click to browse. Start a fresh scan session with card images or entire folders from your computer."}
                </p>
              </div>
              <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-primary">
                Start Computer Upload →
              </span>
            </button>

            {/* Option 2: Mobile Upload (QR Code) */}
            <button
              type="button"
              disabled={creatingSession}
              onClick={() => void startFreshSessionForMode("qr")}
              className="group flex flex-col items-start justify-between rounded-xl border-2 border-border bg-card p-6 text-left shadow-xs transition-all hover:border-primary hover:bg-primary/[0.03] disabled:opacity-60"
            >
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                {creatingSession ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <QrCode className="h-5 w-5" />
                )}
              </div>
              <div className="mt-4 space-y-1.5">
                <h3 className="text-base font-semibold text-foreground">
                  Mobile Upload (QR Code)
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Start a fresh session and scan a QR code on your phone for
                  live camera scanning or batch-uploading from Phone Gallery.
                </p>
              </div>
              <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-primary">
                Start Mobile QR Scan →
              </span>
            </button>

            {/* Option 3: Scan & Sift */}
            <Link
              href="/sift"
              className="group flex flex-col items-start justify-between rounded-xl border-2 border-border bg-card p-6 text-left shadow-xs transition-all hover:border-primary hover:bg-primary/[0.03]"
            >
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                <Filter className="h-5 w-5" />
              </div>
              <div className="mt-4 space-y-1.5">
                <h3 className="text-base font-semibold text-foreground">
                  Scan &amp; Sift
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Configure automated sorting rules to route scanned cards by
                  market value, rarity, game, or condition.
                </p>
              </div>
              <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-primary">
                Open Scan &amp; Sift →
              </span>
            </Link>
          </div>

        </div>
      ) : (
        <div className="space-y-4">
            {/* Compact Mode Switcher Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/25 px-3 py-2">
              <div className="inline-flex items-center gap-1 rounded-md bg-muted p-0.5">
                <button
                  type="button"
                  onClick={() => setIntakeMode("upload")}
                  className={`inline-flex items-center gap-1.5 rounded px-3 py-1 text-xs font-medium transition-colors ${
                    intakeMode === "upload"
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <UploadCloud className="h-3.5 w-3.5" />
                  Upload Files / Camera
                </button>
                <button
                  type="button"
                  onClick={() => setIntakeMode("qr")}
                  className={`inline-flex items-center gap-1.5 rounded px-3 py-1 text-xs font-medium transition-colors ${
                    intakeMode === "qr"
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <QrCode className="h-3.5 w-3.5" />
                  Mobile QR Scanner
                </button>
              </div>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => setIntakeMode("choose")}
              >
                <ArrowLeftRight className="mr-1 h-3 w-3" />
                Change Method
              </Button>
            </div>

            {/* Active Intake Panel (Either Upload/Camera OR QR Scanner) */}
            {intakeMode === "upload" ? (
              <Card className="shadow-xs">
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-base">
                        Upload Card Photos or Capture via Camera
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Drag &amp; drop images or folders on desktop, or use your
                        phone camera and photo gallery to batch upload.
                      </CardDescription>
                    </div>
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
                    >
                      <SelectTrigger className="w-40 h-8 text-xs">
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
                </CardHeader>
                <CardContent className="space-y-3">
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragActive(true);
                    }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActive(false);
                      if (e.dataTransfer.files?.length) {
                        uploadFiles(e.dataTransfer.files);
                      }
                    }}
                    className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-6 text-center transition-all duration-150 ${
                      dragActive
                        ? "border-primary bg-primary/5 scale-[1.01]"
                        : "border-muted-foreground/25 hover:border-primary/50 hover:bg-muted/30"
                    }`}
                  >
                    <UploadCloud
                      className={`mb-2 h-7 w-7 ${dragActive ? "text-primary" : "text-muted-foreground"}`}
                    />
                    <p className="text-sm font-medium">
                      {dragActive
                        ? "Release to upload cards"
                        : "Drop card images here, or pick an option below"}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      JPEG, PNG, WebP, or HEIC up to 15 MB per card
                    </p>
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="default"
                        onClick={() => cameraInputRef.current?.click()}
                      >
                        <Camera className="mr-1.5 h-3.5 w-3.5" />
                        Take Photo (Camera)
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <ImagePlus className="mr-1.5 h-3.5 w-3.5" />
                        Batch Upload Photos / Gallery
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => folderInputRef.current?.click()}
                      >
                        <FolderUp className="mr-1.5 h-3.5 w-3.5" />
                        Upload Folder
                      </Button>
                    </div>
                    <input
                      ref={cameraInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files?.length) uploadFiles(e.target.files);
                        e.target.value = "";
                      }}
                    />
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files?.length) uploadFiles(e.target.files);
                        e.target.value = "";
                      }}
                    />
                    <input
                      ref={folderInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      webkitdirectory=""
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files?.length) {
                          uploadFiles(e.target.files, { fromFolder: true });
                        }
                        e.target.value = "";
                      }}
                    />
                  </div>

                  {uploadProgress && (
                    <div className="space-y-1.5 rounded-md border bg-muted/40 px-3 py-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">
                          Upload batch: {uploadProgress.completed}/
                          {uploadProgress.total} processed
                        </span>
                        {uploadProgress.completed < uploadProgress.total ? (
                          <span className="flex items-center gap-1.5 text-muted-foreground">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Working
                          </span>
                        ) : (
                          <Badge variant="secondary" className="text-[10px]">
                            Done
                          </Badge>
                        )}
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary transition-all duration-200"
                          style={{
                            width: `${Math.round(
                              (uploadProgress.completed /
                                Math.max(1, uploadProgress.total)) *
                                100
                            )}%`,
                          }}
                        />
                      </div>
                      {(uploadProgress.duplicates > 0 ||
                        uploadProgress.failed > 0) && (
                        <p className="text-[11px] text-muted-foreground">
                          {uploadProgress.duplicates > 0
                            ? `${uploadProgress.duplicates} duplicate skipped`
                            : ""}
                          {uploadProgress.duplicates > 0 &&
                          uploadProgress.failed > 0
                            ? " · "
                            : ""}
                          {uploadProgress.failed > 0
                            ? `${uploadProgress.failed} failed — check the error above`
                            : ""}
                        </p>
                      )}
                    </div>
                  )}

                  {uploadPreviews.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-medium text-muted-foreground">
                        Upload preview ({uploadPreviews.length})
                      </p>
                      <div className="flex gap-2 overflow-x-auto pb-1">
                        {uploadPreviews.slice(0, 12).map((preview) => (
                          <div
                            key={preview.id}
                            className={`relative h-16 w-12 shrink-0 overflow-hidden rounded border bg-muted ${
                              preview.status === "failed"
                                ? "border-destructive"
                                : ""
                            }`}
                            title={`${preview.name} — ${preview.status}`}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={preview.url}
                              alt={preview.name}
                              className="h-full w-full object-cover"
                            />
                            <div className="absolute inset-x-0 bottom-0 flex items-center justify-center bg-black/60 py-0.5 text-white">
                              {preview.status === "done" ? (
                                <CheckCircle2 className="h-3 w-3 text-emerald-300" />
                              ) : preview.status === "failed" ? (
                                <AlertTriangle className="h-3 w-3 text-red-300" />
                              ) : (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            ) : (
              <Card className="shadow-xs">
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <CardTitle className="flex items-center gap-1.5 text-base">
                        <QrCode className="h-4 w-4 text-primary" />
                        Mobile QR Scanner
                      </CardTitle>
                      <CardDescription className="mt-1 text-xs">
                        Scan with your phone to capture cards or batch upload
                        from your phone gallery directly into this live session.
                      </CardDescription>
                    </div>
                    <StatusBadge
                      status="mobile-pairing"
                      label={mobilePairing.label}
                      tone={mobilePairing.tone}
                      className="shrink-0"
                    />
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex items-center gap-2 rounded-md border bg-muted/30 px-2.5 py-2 text-[11px] text-muted-foreground">
                    {mobilePairing.tone === "success" ? (
                      <Wifi className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    ) : mobilePairing.tone === "danger" ? (
                      <WifiOff className="h-3.5 w-3.5 shrink-0 text-destructive" />
                    ) : mobilePairing.tone === "warning" ? (
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                    ) : (
                      <Smartphone className="h-3.5 w-3.5 shrink-0 text-primary" />
                    )}
                    <span>{mobilePairing.detail}</span>
                  </div>

                  {qrDataUrl ? (
                    <div className="flex flex-col items-center gap-2.5 sm:flex-row sm:items-start sm:gap-6">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={qrDataUrl}
                        alt="Mobile scanning session QR code"
                        className="h-44 w-44 shrink-0 rounded-lg border bg-white p-2 shadow-sm"
                      />
                      <div className="flex-1 w-full space-y-2.5">
                        {mobileUrl && (
                          <>
                            <code className="block w-full break-all rounded-md bg-muted px-2.5 py-2 text-[10px] text-muted-foreground">
                              {mobileUrl}
                            </code>
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              className="w-full"
                              onClick={copyMobileLink}
                            >
                              <Copy className="mr-1.5 h-3 w-3" />
                              {copiedUrl
                                ? "Copied Mobile Link"
                                : "Copy Mobile Link"}
                            </Button>
                          </>
                        )}
                        <div className="grid w-full grid-cols-2 gap-1.5 text-[11px] text-muted-foreground">
                          <span className="rounded bg-muted/60 px-2 py-1">
                            1. Scan QR
                          </span>
                          <span className="rounded bg-muted/60 px-2 py-1">
                            2. Sign in
                          </span>
                          <span className="rounded bg-muted/60 px-2 py-1">
                            3. Allow camera
                          </span>
                          <span className="rounded bg-muted/60 px-2 py-1">
                            4. Capture or upload
                          </span>
                        </div>
                        {activeSession &&
                          activeSession.status !== "completed" &&
                          activeSession.status !== "canceled" && (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              className="w-full"
                              onClick={handleRotateToken}
                            >
                              <RefreshCw className="mr-1.5 h-3 w-3" />
                              New QR Code
                            </Button>
                          )}
                      </div>
                    </div>
                  ) : qrError ? (
                    <div
                      className={`space-y-2.5 rounded-lg border p-3 text-xs ${
                        qrStatus === "configuration_required"
                          ? "border-amber-500/30 bg-amber-500/5"
                          : "border-border bg-muted/30"
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        {qrStatus === "configuration_required" ? (
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                        ) : (
                          <QrCode className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                        )}
                        <div className="space-y-1">
                          <p className="font-semibold">
                            {qrStatus === "configuration_required"
                              ? "Configuration Required"
                              : qrStatus === "session_expired"
                                ? "Session Expired"
                                : "QR Unavailable"}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {qrError}
                          </p>
                        </div>
                      </div>
                      {qrStatus === "configuration_required" &&
                        qrGuidance.length > 0 && (
                          <>
                            <div className="rounded-md border bg-background p-2 font-mono text-[10px] text-muted-foreground">
                              NEXT_PUBLIC_MOBILE_APP_URL=https://your-public-tunnel.example
                            </div>
                            <button
                              type="button"
                              onClick={() => setShowQrHelp((v) => !v)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                              aria-expanded={showQrHelp}
                            >
                              <ShieldCheck className="h-3.5 w-3.5" />
                              {showQrHelp ? "Hide setup help" : "Show setup help"}
                              <ChevronDown
                                className={`h-3.5 w-3.5 transition-transform ${showQrHelp ? "rotate-180" : ""}`}
                              />
                            </button>
                            {showQrHelp && (
                              <ol className="list-decimal space-y-1 pl-4 text-[11px] text-muted-foreground">
                                {qrGuidance.map((line) => (
                                  <li key={line}>{line}</li>
                                ))}
                              </ol>
                            )}
                          </>
                        )}
                    </div>
                  ) : (
                    <div className="flex h-44 w-44 items-center justify-center rounded-lg border bg-muted text-xs text-muted-foreground">
                      Generating QR...
                    </div>
                  )}

                  <details className="rounded-md border bg-muted/20 px-2.5 py-2 text-[11px] text-muted-foreground">
                    <summary className="cursor-pointer font-medium text-foreground">
                      QR troubleshooting
                    </summary>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4">
                      <li>
                        The phone needs the public HTTPS link, not localhost or a
                        LAN IP.
                      </li>
                      <li>
                        Sign in on the phone with a member of this business
                        workspace.
                      </li>
                      <li>
                        Allow camera access when Safari or Chrome asks.
                      </li>
                      <li>
                        Expired or completed sessions need a new QR code.
                      </li>
                    </ul>
                  </details>
                </CardContent>
              </Card>
            )}

            {/* Scan Details (Session Progress) */}
            <Card className="shadow-xs">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">
                      Scan Details ·{" "}
                      <span className="font-mono text-xs text-muted-foreground">
                        #{activeSession.id.slice(0, 8).toUpperCase()}
                      </span>
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Live recognition summary for this batch.
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-[11px] font-normal">
                      Vision:{" "}
                      {visionProvider === "none"
                        ? "Manual catalog matching"
                        : visionProvider}
                    </Badge>
                    {activeSession.status !== "completed" &&
                      activeSession.total_items > 0 && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={endingAndStarting}
                          onClick={handleEndAndStartNewSession}
                        >
                          Wrap Up &amp; Start Next Batch
                        </Button>
                      )}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                <div className="rounded-md border p-2.5">
                  <p className="text-[11px] text-muted-foreground">
                    Total Scans
                  </p>
                  <p className="text-xl font-semibold tabular-nums">
                    {activeSession.total_items}
                  </p>
                </div>
                <div className="rounded-md border p-2.5">
                  <p className="text-[11px] text-muted-foreground">Processed</p>
                  <p className="text-xl font-semibold tabular-nums">
                    {activeSession.processed_items}
                  </p>
                </div>
                <div className="rounded-md border p-2.5">
                  <p className="text-[11px] text-muted-foreground">
                    Awaiting Review
                  </p>
                  <p className="text-xl font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                    {activeSession.needs_review_items}
                  </p>
                </div>
                <div className="rounded-md border p-2.5">
                  <p className="text-[11px] text-muted-foreground">Failed</p>
                  <p
                    className={`text-xl font-semibold tabular-nums ${failedScans > 0 ? "text-destructive" : ""}`}
                  >
                    {failedScans}
                  </p>
                </div>
                <div className="rounded-md border p-2.5">
                  <p className="text-[11px] text-muted-foreground">
                    Connected Devices
                  </p>
                  <p className="text-xl font-semibold tabular-nums">
                    {mobileUploads > 0 ? 1 : 0}
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    {mobileUploads > 0
                      ? `${mobileUploads} mobile scan(s)`
                      : "No phone paired yet"}
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>
      )}

      {activeSession &&
        intakeMode !== "choose" &&
        preferences.showLatestRecognizedCard &&
        latestItem &&
        latestRecognizedName && (
          <Alert>
            <CheckCircle2 className="h-4 w-4" />
            <AlertTitle className="text-xs font-semibold">
              Latest recognized card
            </AlertTitle>
            <AlertDescription className="text-xs">
              {latestRecognizedName}
              {latestItem.matched_card?.set_name
                ? ` · ${latestItem.matched_card.set_name}`
                : ""}
            </AlertDescription>
          </Alert>
        )}

      {/* Scan Results Table (shown once user selects an intake mode) */}
      {activeSession && intakeMode !== "choose" && (
        <ScanResultsTable
          sessionName={activeSession.name}
          items={items}
          onRefresh={() => {
            if (activeSessionId) return loadSessionDetail(activeSessionId);
          }}
          onReviewItem={(item) => setReviewItem(item)}
          onDeleteItem={handleDeleteItem}
          onRetryItem={handleRetryItem}
        />
      )}

      {/* Side-by-Side Image Comparison, Top-3 Candidates & Manual Catalog Search */}
      <ReviewItemDialog
        key={reviewItem?.id ?? "none"}
        item={reviewItem}
        open={reviewItem !== null}
        onOpenChange={(open) => {
          if (!open) setReviewItem(null);
        }}
        onUpdated={() => {
          if (activeSessionId) loadSessionDetail(activeSessionId);
        }}
        showSuggestions={preferences.showRecognitionSuggestions}
      />
    </div>
  );
}
