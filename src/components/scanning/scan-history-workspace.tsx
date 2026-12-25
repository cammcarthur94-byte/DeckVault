"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Clock,
  Play,
  RotateCcw,
  ScanLine,
  Search,
  X,
} from "lucide-react";
import type { ScanHistorySession } from "@/lib/scanning/history";
import { formatScanTimestamp } from "@/lib/scanning/format";
import { formatCurrencyValue } from "@/lib/pricing/currency";
import { summarizeScanHistory } from "@/lib/scanning/history";
import { PageHeader } from "@/components/shared/page-header";
import { MetricCard } from "@/components/shared/metric-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Card,
  CardContent,
} from "@/components/ui/card";

interface ScanHistoryWorkspaceProps {
  sessions: ScanHistorySession[];
  businessName: string;
  currency?: string;
}

const STATUS_ITEMS: Record<string, string> = {
  all: "All statuses",
  active: "Active",
  processing: "Processing",
  paused: "Paused",
  completed: "Completed",
  canceled: "Canceled",
};

const RESULT_ITEMS: Record<string, string> = {
  all: "All results",
  needs_review: "Has items needing review",
  failed: "Has failed scans",
  clean: "All items recognized",
  in_progress: "Still processing",
};

const SORT_ITEMS: Record<string, string> = {
  newest: "Newest first",
  oldest: "Oldest first",
  largest: "Most scans",
  most_review: "Most needing review",
};

const PAGE_SIZE = 8;

function statusClass(status: string): string {
  switch (status) {
    case "completed":
      return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
    case "paused":
      return "bg-amber-500/15 text-amber-800 dark:text-amber-200";
    case "canceled":
      return "bg-muted text-muted-foreground";
    case "processing":
    case "active":
    default:
      return "bg-primary/10 text-primary";
  }
}

function statusLabel(status: string): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function itemStatusLabel(status: string): string {
  switch (status) {
    case "matched":
      return "Identified";
    case "added_to_inventory":
      return "In Inventory";
    case "needs_review":
      return "Needs Review";
    case "failed":
      return "Failed";
    case "processing":
      return "Processing";
    case "queued":
      return "Queued";
    default:
      return status;
  }
}

function itemStatusClass(status: string): string {
  switch (status) {
    case "matched":
    case "added_to_inventory":
      return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
    case "needs_review":
      return "bg-amber-500/15 text-amber-800 dark:text-amber-200";
    case "failed":
      return "bg-destructive/15 text-destructive";
    default:
      return "bg-muted text-muted-foreground";
  }
}

function formatDate(value: string): string {
  return formatScanTimestamp(value);
}

export function ScanHistoryWorkspace({
  sessions,
  businessName,
  currency = "USD",
}: ScanHistoryWorkspaceProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [resultFilter, setResultFilter] = useState("all");
  const [sortBy, setSortBy] = useState("newest");
  const [page, setPage] = useState(1);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const summary = useMemo(() => summarizeScanHistory(sessions), [sessions]);

  const hasFilters =
    search.trim() !== "" ||
    statusFilter !== "all" ||
    resultFilter !== "all" ||
    sortBy !== "newest";

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = sessions.filter((session) => {
      if (statusFilter !== "all" && session.status !== statusFilter) {
        return false;
      }
      if (resultFilter === "needs_review" && session.needsReviewCount === 0) {
        return false;
      }
      if (resultFilter === "failed" && session.failedCount === 0) {
        return false;
      }
      if (
        resultFilter === "in_progress" &&
        session.inProgressCount === 0
      ) {
        return false;
      }
      if (resultFilter === "clean") {
        const done = session.items.filter((i) =>
          ["matched", "added_to_inventory"].includes(i.status)
        ).length;
        if (session.items.length === 0 || done !== session.items.length) {
          return false;
        }
      }
      if (!q) return true;
      if (session.name.toLowerCase().includes(q)) return true;
      return session.items.some((item) =>
        `${item.cardName ?? ""} ${item.setName ?? ""} ${item.rarity ?? ""}`
          .toLowerCase()
          .includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === "oldest") {
        return (
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
        );
      }
      if (sortBy === "largest") {
        return b.totalItems - a.totalItems || b.recognizedCount - a.recognizedCount;
      }
      if (sortBy === "most_review") {
        return (
          b.needsReviewCount + b.failedCount - (a.needsReviewCount + a.failedCount)
        );
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [sessions, search, statusFilter, resultFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visible = filtered.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE
  );

  function resetFilters() {
    setSearch("");
    setStatusFilter("all");
    setResultFilter("all");
    setSortBy("newest");
    setPage(1);
  }

  function toggleExpanded(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Scan History"
        description={`${businessName} · Review past scan sessions, recognition results, and resume or review a session.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Scan History" },
        ]}
        actions={
          <Button
            size="sm"
            className="h-9"
            nativeButton={false}
            render={<Link href="/scanning" />}
          >
            <ScanLine className="mr-1.5 h-3.5 w-3.5" />
            Start New Scan
          </Button>
        }
      />

      <section
        aria-label="Scan history summary"
        className="grid grid-cols-2 gap-3 xl:grid-cols-4"
      >
        <MetricCard
          label="Scan Sessions"
          value={summary.sessionCount.toLocaleString()}
          subtext="Recorded batches"
          icon={<ScanLine className="h-4 w-4" />}
          tone="accent"
          compact
        />
        <MetricCard
          label="Total Scans"
          value={summary.totalScans.toLocaleString()}
          subtext="Across all sessions"
          icon={<Clock className="h-4 w-4" />}
          compact
        />
        <MetricCard
          label="Recognized"
          value={summary.recognized.toLocaleString()}
          subtext="Matched or added to inventory"
          icon={<Play className="h-4 w-4" />}
          tone={summary.recognized > 0 ? "success" : "default"}
          compact
        />
        <MetricCard
          label="Needs Review"
          value={summary.needsReview.toLocaleString()}
          subtext={`${summary.failed.toLocaleString()} failed scan${summary.failed === 1 ? "" : "s"}`}
          icon={<AlertTriangle className="h-4 w-4" />}
          tone={summary.needsReview + summary.failed > 0 ? "warning" : "default"}
          compact
        />
      </section>

      <Card className="shadow-xs">
        <CardContent className="space-y-3 p-3">
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative w-full lg:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search session or card name..."
                aria-label="Search scan history"
                className="h-9 pl-8 pr-7 text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setPage(1);
                  }}
                  aria-label="Clear scan history search"
                  className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Select
                items={STATUS_ITEMS}
                value={statusFilter}
                onValueChange={(v) => {
                  if (v) {
                    setStatusFilter(v);
                    setPage(1);
                  }
                }}
              >
                <SelectTrigger
                  className="h-9 w-[140px] text-xs"
                  aria-label="Filter by session status"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(STATUS_ITEMS).map(([k, label]) => (
                    <SelectItem key={k} value={k}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                items={RESULT_ITEMS}
                value={resultFilter}
                onValueChange={(v) => {
                  if (v) {
                    setResultFilter(v);
                    setPage(1);
                  }
                }}
              >
                <SelectTrigger
                  className="h-9 w-[190px] text-xs"
                  aria-label="Filter by recognition results"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(RESULT_ITEMS).map(([k, label]) => (
                    <SelectItem key={k} value={k}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                items={SORT_ITEMS}
                value={sortBy}
                onValueChange={(v) => {
                  if (v) {
                    setSortBy(v);
                    setPage(1);
                  }
                }}
              >
                <SelectTrigger
                  className="h-9 w-[170px] text-xs"
                  aria-label="Sort scan history"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(SORT_ITEMS).map(([k, label]) => (
                    <SelectItem key={k} value={k}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {hasFilters && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-9 text-xs text-muted-foreground"
                  onClick={resetFilters}
                >
                  <RotateCcw className="mr-1 h-3 w-3" />
                  Reset
                </Button>
              )}
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Showing {filtered.length.toLocaleString()} of{" "}
            {sessions.length.toLocaleString()} session
            {sessions.length === 1 ? "" : "s"}
            {hasFilters ? " matching your filters" : ""}. Recognition counts come
            from recorded scan items.
          </p>
        </CardContent>
      </Card>

      {sessions.length === 0 ? (
        <Card className="border-dashed shadow-none">
          <CardContent className="flex flex-col items-center gap-3 px-4 py-12 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
              <ScanLine className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold">No scan sessions yet</p>
              <p className="max-w-md text-xs text-muted-foreground">
                Start scanning cards to create your first session. Completed and
                paused sessions will appear here with their recognition results.
              </p>
            </div>
            <Button
              size="sm"
              className="h-8 text-xs"
              nativeButton={false}
              render={<Link href="/scanning" />}
            >
              <ScanLine className="mr-1.5 h-3.5 w-3.5" />
              Start Scanning
            </Button>
          </CardContent>
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="border-dashed shadow-none">
          <CardContent className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <p className="text-sm font-semibold">No sessions match these filters</p>
            <p className="text-xs text-muted-foreground">
              Clear the search or reset the filters to see all sessions.
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              onClick={resetFilters}
            >
              <RotateCcw className="mr-1 h-3 w-3" />
              Reset Filters
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {visible.map((session) => {
            const expanded = expandedIds.has(session.id);
            const outstanding = session.needsReviewCount + session.failedCount;
            return (
              <Card key={session.id} className="shadow-xs transition-shadow duration-200 hover:shadow-md">
                <CardContent className="p-0">
                  <div className="flex flex-col gap-2 p-2.5 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex min-w-0 items-start gap-2">
                      <button
                        type="button"
                        onClick={() => toggleExpanded(session.id)}
                        aria-expanded={expanded}
                        aria-label={`${expanded ? "Hide" : "Show"} scan items for ${session.name}`}
                        className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        {expanded ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </button>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="break-words text-sm font-semibold">
                            {session.name}
                          </p>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${statusClass(session.status)}`}
                          >
                            {statusLabel(session.status)}
                          </span>
                        </div>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                          <Clock className="h-3 w-3" />
                          {formatDate(session.createdAt)}
                          <span>·</span>
                          <span>
                            {session.totalItems.toLocaleString()} scan
                            {session.totalItems === 1 ? "" : "s"}
                          </span>
                          {session.totalMarketValue !== null && (
                            <>
                              <span>·</span>
                              <span>
                                Value {formatCurrencyValue(session.totalMarketValue, currency)}
                              </span>
                            </>
                          )}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">
                            Recognized {session.recognizedCount}
                          </span>
                          {session.needsReviewCount > 0 && (
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-800 dark:text-amber-200">
                              Needs review {session.needsReviewCount}
                            </span>
                          )}
                          {session.failedCount > 0 && (
                            <span className="rounded bg-destructive/15 px-1.5 py-0.5 text-destructive">
                              Failed {session.failedCount}
                            </span>
                          )}
                          {session.inProgressCount > 0 && (
                            <span className="rounded bg-primary/10 px-1.5 py-0.5 text-primary">
                              Processing {session.inProgressCount}
                            </span>
                          )}
                          {session.addedToInventoryCount > 0 && (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">
                              In inventory {session.addedToInventoryCount}
                            </span>
                          )}
                          <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">
                            Recognition{" "}
                            {session.recognitionRate !== null
                              ? `${session.recognitionRate}%`
                              : "—"}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5 self-start sm:pl-2">
                      <Button
                        size="xs"
                        variant="outline"
                        nativeButton={false}
                        render={
                          <Link href={`/scanning?session=${encodeURIComponent(session.id)}`} />
                        }
                      >
                        <Play className="mr-1 h-3 w-3" />
                        {outstanding > 0
                          ? `Review ${outstanding} item${outstanding === 1 ? "" : "s"}`
                          : "Open Session"}
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        nativeButton={false}
                        render={
                          <Link href={`/scanning?session=${encodeURIComponent(session.id)}`} />
                        }
                        title="Resume this session in the scanning workspace"
                      >
                        Resume
                      </Button>
                    </div>
                  </div>

                  {expanded && (
                    <div className="border-t bg-muted/20 p-3">
                      {session.items.length === 0 ? (
                        <p className="rounded-md border border-dashed bg-background px-3 py-4 text-center text-xs text-muted-foreground">
                          No scan items recorded in this session yet.
                        </p>
                      ) : (
                        <>
                          <div className="table-scroll max-h-[50vh] overflow-y-auto rounded-xl border bg-background">
                            <table className="w-full min-w-[560px] text-xs">
                              <thead className="sticky top-0 z-10 border-b bg-muted/95 text-[11px] text-muted-foreground backdrop-blur">
                                <tr>
                                  <th className="px-2.5 py-1.5 text-left font-medium">
                                    Card
                                  </th>
                                  <th className="px-2.5 py-1.5 text-left font-medium">
                                    Status
                                  </th>
                                  <th className="px-2.5 py-1.5 text-left font-medium">
                                    Confidence
                                  </th>
                                  <th className="px-2.5 py-1.5 text-left font-medium">
                                    Market Value
                                  </th>
                                </tr>
                              </thead>
                              <tbody className="divide-y">
                                {session.items.map((item) => (
                                  <tr key={item.id} className="table-row-hover hover:bg-muted/30">
                                    <td className="px-2.5 py-2">
                                      <p className="font-medium break-words">
                                        {item.cardName || "Unidentified card"}
                                      </p>
                                      <p className="text-[10px] text-muted-foreground">
                                        {[item.setName, item.rarity]
                                          .filter(Boolean)
                                          .join(" · ") || "No set or rarity"}
                                      </p>
                                    </td>
                                    <td className="px-2.5 py-1.5">
                                      <span
                                        className={`rounded px-1.5 py-0.5 text-[10px] ${itemStatusClass(item.status)}`}
                                      >
                                        {itemStatusLabel(item.status)}
                                      </span>
                                    </td>
                                    <td className="px-2.5 py-1.5 tabular-nums text-muted-foreground">
                                      {item.confidencePercent !== null
                                        ? `${item.confidencePercent}%`
                                        : "—"}
                                    </td>
                                    <td className="px-2.5 py-1.5 tabular-nums text-muted-foreground">
                                      {item.marketValue !== null
                                        ? formatCurrencyValue(item.marketValue, currency)
                                        : "Price unavailable"}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          <p className="mt-1.5 text-[10px] text-muted-foreground">
                            Showing up to 60 most recent items in this session.
                            {session.missingPriceCount > 0
                              ? ` ${session.missingPriceCount} item${session.missingPriceCount === 1 ? "" : "s"} have no recorded price.`
                              : ""}
                          </p>
                        </>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}

          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p className="text-[11px] text-muted-foreground">
                Page {safePage} of {totalPages}
              </p>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
