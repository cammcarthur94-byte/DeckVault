"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Copy,
  Filter,
  FolderUp,
  Loader2,
  Pause,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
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
import type {
  ScanItemRecord,
  ScanSessionRecord,
} from "@/components/scanning/types";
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
  visionProvider: "gemini" | "openai" | "none";
  businessName: string;
  preferences: UserPreferences;
}

export function ScanningWorkspace({
  initialSessions,
  visionProvider,
  businessName,
  preferences,
}: ScanningWorkspaceProps) {
  const orderedGames = orderGamesByPreference(preferences.preferredGames);
  const [sessions, setSessions] = useState<ScanSessionRecord[]>(initialSessions);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    initialSessions[0]?.id ?? null
  );
  const [activeSession, setActiveSession] = useState<ScanSessionRecord | null>(
    initialSessions[0] ?? null
  );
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
  const [loadingSession, setLoadingSession] = useState(false);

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

  // Review dialog
  const [reviewItem, setReviewItem] = useState<ScanItemRecord | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const seenFingerprintsRef = useRef<Set<string>>(new Set());
  const realtimeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadSeqRef = useRef(0);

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
      setItems(dedupedItems);
      setQrDataUrl(json.qrDataUrl ?? null);
      setMobileUrl(json.mobileUrl ?? null);
      setQrError(json.qrError ?? null);
      setQrStatus(json.qrStatus ?? null);
      setQrGuidance(Array.isArray(json.qrGuidance) ? json.qrGuidance : []);
      setSessions((prev) =>
        prev.map((s) => (s.id === json.session.id ? json.session : s))
      );
    } catch {
      if (seq === loadSeqRef.current) {
        setBannerError("Network error while loading scanning session.");
      }
    } finally {
      if (seq === loadSeqRef.current) setLoadingSession(false);
    }
  }, []);

  useEffect(() => {
    if (!activeSessionId) return;
    let cancelled = false;
    fetch(`/api/scanning/sessions/${activeSessionId}`)
      .then((res) => res.json().then((json) => ({ ok: res.ok, json })))
      .then(({ ok, json }) => {
        if (cancelled) return;
        if (!ok) {
          setBannerError(json.error || "Failed to load scanning session.");
          return;
        }
        setActiveSession(json.session);
        setItems(
          Array.from(
            new Map<string, ScanItemRecord>(
              (json.items ?? []).map(
                (item: ScanItemRecord) =>
                  [item.id, item] as [string, ScanItemRecord]
              )
            ).values()
          )
        );
        setQrDataUrl(json.qrDataUrl ?? null);
        setMobileUrl(json.mobileUrl ?? null);
        setQrError(json.qrError ?? null);
        setQrStatus(json.qrStatus ?? null);
        setQrGuidance(Array.isArray(json.qrGuidance) ? json.qrGuidance : []);
        setSessions((prev) =>
          prev.map((s) => (s.id === json.session.id ? json.session : s))
        );
      })
      .catch(() => {
        if (!cancelled) {
          setBannerError("Network error while loading scanning session.");
        }
      });
    return () => {
      cancelled = true;
    };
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
    const name =
      newSessionName.trim() ||
      `Scan Batch ${new Date().toLocaleDateString()} ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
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

  async function uploadFiles(fileList: FileList | File[]) {
    if (!activeSessionId) {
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
    const previewEntries = imageFiles.map((file, index) => {
      const url = URL.createObjectURL(file);
      previewUrlsRef.current.push(url);
      return {
        id: `${Date.now()}-${index}-${file.name}`,
        file,
        name: file.name || `Card ${index + 1}`,
        url,
        status: "queued" as const,
      };
    });
    const previewByFile = new Map(
      previewEntries.map((entry) => [entry.file, entry.id])
    );
    setUploadPreviews(
      previewEntries.map(({ id, name, url }) => ({ id, name, url, status: "queued" }))
    );
    function markPreview(file: File, status: "uploading" | "done" | "failed") {
      const id = previewByFile.get(file);
      if (!id) return;
      setUploadPreviews((prev) =>
        prev.map((item) => (item.id === id ? { ...item, status } : item))
      );
    }

    // Safe concurrency limit (4 parallel workers) + client compression + instant dedup
    const queue = [...imageFiles];
    const CONCURRENCY = Math.min(4, queue.length);
    let completed = 0;
    let duplicates = 0;
    let failed = 0;
    let savedBytes = 0;

    async function worker() {
      while (queue.length > 0) {
        const rawFile = queue.shift();
        if (!rawFile) break;
        markPreview(rawFile, "uploading");
        try {
          const optimized = await optimizeCardImageForUpload(rawFile);
          const sessionFingerprint = `${activeSessionId}:${optimized.fingerprint}`;

          // Instant client-side duplicate detection (zero network or AI call!)
          if (seenFingerprintsRef.current.has(sessionFingerprint)) {
            duplicates += 1;
            markPreview(rawFile, "done");
            continue;
          }
          seenFingerprintsRef.current.add(sessionFingerprint);
          savedBytes += Math.max(
            0,
            optimized.originalBytes - optimized.optimizedBytes
          );

          const fd = new FormData();
          fd.append("front", optimized.file);
          fd.append("sourceType", "desktop_upload");
          if (gameHint !== "auto") fd.append("gameHint", gameHint);

          const res = await fetch(
            `/api/scanning/sessions/${activeSessionId}/upload?async=true`,
            { method: "POST", body: fd }
          );
          const json = await res.json();
          if (!res.ok) {
            failed += 1;
            seenFingerprintsRef.current.delete(sessionFingerprint);
            markPreview(rawFile, "failed");
            setBannerError(json.error || `Failed to process ${rawFile.name}`);
          } else if (json.duplicate) {
            duplicates += 1;
            markPreview(rawFile, "done");
          } else {
            markPreview(rawFile, "done");
          }
        } catch {
          failed += 1;
          markPreview(rawFile, "failed");
        } finally {
          completed += 1;
          setUploadProgress({
            total: imageFiles.length,
            completed,
            duplicates,
            failed,
          });
        }
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    await loadSessionDetail(activeSessionId);
    const savedMb = (savedBytes / (1024 * 1024)).toFixed(1);
    setBannerInfo(
      `Processed ${completed} file(s)${savedBytes > 50_000 ? ` (${savedMb} MB compressed)` : ""}${duplicates ? ` (${duplicates} duplicate skipped)` : ""}${failed ? ` (${failed} failed)` : ""}.`
    );
  }

  async function handleDeleteItem(itemId: string) {
    const res = await fetch(`/api/scanning/items/${itemId}`, {
      method: "DELETE",
    });
    if (res.ok && activeSessionId) {
      await loadSessionDetail(activeSessionId);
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
          <>
            <Button
              size="sm"
              variant="outline"
              className="h-9"
              nativeButton={false}
              render={<Link href="/sift" />}
            >
              <Filter className="mr-1.5 h-3.5 w-3.5" />
              Scan &amp; Sift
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
          </>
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

      {/* Session Selector Bar */}
      {sessions.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-medium text-muted-foreground">
              Active Session:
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
                }
              }}
            >
              <SelectTrigger className="w-64 h-8 text-xs">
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
            {activeSession && (
              <StatusBadge status={activeSession.status} className="capitalize" />
            )}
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

          {activeSession && (
            <div className="flex items-center gap-2">
              {activeSession.status === "paused" ? (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => handleSessionStatus("active")}
                >
                  <Play className="mr-1 h-3.5 w-3.5" /> Resume
                </Button>
              ) : (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => handleSessionStatus("paused")}
                >
                  <Pause className="mr-1 h-3.5 w-3.5" /> Pause
                </Button>
              )}
              <Button
                size="xs"
                variant="outline"
                onClick={() => handleSessionStatus("completed")}
              >
                <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Complete
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => activeSessionId && loadSessionDetail(activeSessionId)}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loadingSession ? "animate-spin" : ""}`}
                />
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Upload + Mobile QR + Progress Grid */}
      {activeSession ? (
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Desktop Upload Dropzone */}
          <Card className="lg:col-span-7 shadow-xs">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">Desktop Card Upload</CardTitle>
                  <CardDescription className="text-xs">
                    Drag &amp; drop images, select multiple files, or upload an
                    entire folder.
                  </CardDescription>
                </div>
                <Select
                  items={{
                    auto: "Auto-detect game",
                    ...Object.fromEntries(orderedGames.map((g) => [g.slug, g.name])),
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
                className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-5 text-center transition-all duration-150 ${
                  dragActive
                    ? "border-primary bg-primary/5 scale-[1.01]"
                    : "border-muted-foreground/25 hover:border-primary/50 hover:bg-muted/30"
                }`}
              >
                <UploadCloud className={`mb-2 h-7 w-7 ${dragActive ? "text-primary" : "text-muted-foreground"}`} />
                <p className="text-sm font-medium">
                  {dragActive ? "Release to upload cards" : "Drop card images here to scan"}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  JPEG, PNG, WebP, or HEIC up to 15 MB per card
                </p>
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <UploadCloud className="mr-1.5 h-3.5 w-3.5" />
                    Select Images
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
                    if (e.target.files?.length) uploadFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
              </div>

              {uploadProgress && (
                <div className="space-y-1.5 rounded-md border bg-muted/40 px-3 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">
                      Upload batch: {uploadProgress.completed}/{uploadProgress.total}{" "}
                      processed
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
                          (uploadProgress.completed / Math.max(1, uploadProgress.total)) * 100
                        )}%`,
                      }}
                    />
                  </div>
                  {(uploadProgress.duplicates > 0 || uploadProgress.failed > 0) && (
                    <p className="text-[11px] text-muted-foreground">
                      {uploadProgress.duplicates > 0
                        ? `${uploadProgress.duplicates} duplicate skipped`
                        : ""}
                      {uploadProgress.duplicates > 0 && uploadProgress.failed > 0 ? " · " : ""}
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
                          preview.status === "failed" ? "border-destructive" : ""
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

          {/* Mobile QR Pairing */}
          <Card className="lg:col-span-5 shadow-xs">
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-1.5 text-base">
                    <QrCode className="h-4 w-4 text-primary" />
                    Mobile QR Scanner
                  </CardTitle>
                  <CardDescription className="mt-1 text-xs">
                    Scan with your phone to capture cards directly into this live
                    session.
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
                <div className="flex flex-col items-center gap-2.5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={qrDataUrl}
                    alt="Mobile scanning session QR code"
                    className="h-44 w-44 rounded-lg border bg-white p-2 shadow-sm"
                  />
                  {mobileUrl && (
                    <>
                      <code className="w-full break-all rounded-md bg-muted px-2 py-1.5 text-center text-[10px] text-muted-foreground">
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
                        {copiedUrl ? "Copied Mobile Link" : "Copy Mobile Link"}
                      </Button>
                    </>
                  )}
                  <div className="grid w-full grid-cols-2 gap-1.5 text-[11px] text-muted-foreground">
                    <span className="rounded bg-muted/60 px-2 py-1">1. Scan QR</span>
                    <span className="rounded bg-muted/60 px-2 py-1">2. Sign in</span>
                    <span className="rounded bg-muted/60 px-2 py-1">3. Allow camera</span>
                    <span className="rounded bg-muted/60 px-2 py-1">4. Capture cards</span>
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
                      <p className="text-[11px] text-muted-foreground">{qrError}</p>
                    </div>
                  </div>
                  {qrStatus === "configuration_required" && qrGuidance.length > 0 && (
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
                      <p className="text-[10px] text-muted-foreground">
                        Local HTTP pages cannot use the phone camera. DeckLedger
                        does not expose your local server automatically.
                      </p>
                    </>
                  )}
                  {qrStatus !== "configuration_required" && (
                    <p className="text-[11px] text-muted-foreground">
                      Create a new session from the controls above to generate a
                      fresh QR code.
                    </p>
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
                  <li>The phone needs the public HTTPS link, not localhost or a LAN IP.</li>
                  <li>Sign in on the phone with a member of this business workspace.</li>
                  <li>Allow camera access when Safari or Chrome asks.</li>
                  <li>Expired or completed sessions need a new QR code.</li>
                </ul>
              </details>
            </CardContent>
          </Card>

          {/* Session Progress */}
          <Card className="lg:col-span-12 shadow-xs">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">Session Progress</CardTitle>
                  <CardDescription className="text-xs">
                    Live recognition summary for this batch.
                  </CardDescription>
                </div>
                <Badge variant="outline" className="text-[11px] font-normal">
                  Vision: {visionProvider === "none" ? "Manual catalog matching" : visionProvider}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
              <div className="rounded-md border p-2.5">
                <p className="text-[11px] text-muted-foreground">Total Scans</p>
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
                <p className={`text-xl font-semibold tabular-nums ${failedScans > 0 ? "text-destructive" : ""}`}>
                  {failedScans}
                </p>
              </div>
              <div className="rounded-md border p-2.5">
                <p className="text-[11px] text-muted-foreground">Connected Devices</p>
                <p className="text-xl font-semibold tabular-nums">
                  {mobileUploads > 0 ? 1 : 0}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  {mobileUploads > 0 ? `${mobileUploads} mobile scan(s)` : "No phone paired yet"}
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : (
        <Card className="shadow-xs">
          <CardContent className="py-12 text-center space-y-3">
            <p className="text-sm font-medium">
              No scanning sessions created yet.
            </p>
            <p className="text-xs text-muted-foreground">
              Create your first named scanning session above to upload card
              images or pair a smartphone via QR code.
            </p>
          </CardContent>
        </Card>
      )}

      {activeSession &&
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

      {/* Scan Results Table (12-column structured table + bulk inventory actions) */}
      {activeSession && (
        <ScanResultsTable
          sessionName={activeSession.name}
          items={items}
          onRefresh={() => {
            if (activeSessionId) return loadSessionDetail(activeSessionId);
          }}
          onReviewItem={(item) => setReviewItem(item)}
          onDeleteItem={handleDeleteItem}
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
