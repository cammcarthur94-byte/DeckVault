"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  ChevronDown,
  RefreshCw,
  ScanLine,
  Search,
  ShoppingCart,
  Tag,
} from "lucide-react";
import type { DashboardActivityEvent } from "@/lib/dashboard/overview";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface RecentActivitySectionProps {
  events: DashboardActivityEvent[];
}

type ActivityFilter =
  | "all"
  | "scan"
  | "listings"
  | "orders"
  | "inventory"
  | "errors";
type ActivitySort = "newest" | "oldest" | "failed";

const FILTERS: Array<{ id: ActivityFilter; label: string }> = [
  { id: "all", label: "All Activity" },
  { id: "scan", label: "Scanning" },
  { id: "listings", label: "Listings" },
  { id: "orders", label: "Orders" },
  { id: "inventory", label: "Inventory" },
  { id: "errors", label: "Errors" },
];

const PAGE_SIZE = 8;

function formatReadableTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const diffMs = Date.now() - date.getTime();
  const mins = Math.floor(diffMs / 60_000);
  if (mins >= 0 && mins < 1) return "Just now";
  if (mins > 0 && mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours > 0 && hours < 24) return `${hours}h ago`;
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function EventIcon({ kind }: { kind: DashboardActivityEvent["kind"] }) {
  switch (kind) {
    case "scan":
      return <ScanLine className="h-3.5 w-3.5 text-primary" />;
    case "listing_published":
      return <Tag className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />;
    case "listing_failed":
      return <AlertCircle className="h-3.5 w-3.5 text-destructive" />;
    case "sync":
      return <RefreshCw className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />;
    case "order":
      return <ShoppingCart className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />;
  }
}

function matchesFilter(event: DashboardActivityEvent, filter: ActivityFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "scan":
      return event.kind === "scan";
    case "listings":
      return event.kind === "listing_published" || event.kind === "listing_failed";
    case "orders":
      return event.kind === "order";
    case "inventory":
      return event.kind === "sync";
    case "errors":
      return event.status === "error";
  }
}

function failureRank(status: DashboardActivityEvent["status"]): number {
  if (status === "error") return 0;
  if (status === "warning") return 1;
  return 2;
}

export function RecentActivitySection({ events }: RecentActivitySectionProps) {
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [sort, setSort] = useState<ActivitySort>("newest");
  const [query, setQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [visibleState, setVisibleState] = useState<{ key: string; count: number }>({
    key: "all|newest|",
    count: PAGE_SIZE,
  });

  const viewKey = `${filter}|${sort}|${query.trim().toLowerCase()}`;
  const visibleCount =
    visibleState.key === viewKey ? visibleState.count : PAGE_SIZE;

  const filteredEvents = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = events.filter((event) => {
      if (!matchesFilter(event, filter)) return false;
      if (!needle) return true;
      const haystack = [
        event.title,
        event.summary,
        event.statusLabel,
        event.actionLabel ?? "",
        event.technicalDetails ?? "",
        event.marketplace ?? "",
        event.kind.replace(/_/g, " "),
        ...(event.details ?? []).flatMap((d) => [d.label, d.meta ?? ""]),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });

    const sorted = [...list];
    if (sort === "failed") {
      sorted.sort(
        (a, b) =>
          failureRank(a.status) - failureRank(b.status) ||
          Date.parse(b.timestamp) - Date.parse(a.timestamp)
      );
    } else if (sort === "oldest") {
      sorted.sort(
        (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
      );
    } else {
      sorted.sort(
        (a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)
      );
    }
    return sorted;
  }, [events, filter, sort, query]);

  const shownEvents = filteredEvents.slice(0, visibleCount);
  const hiddenCount = filteredEvents.length - shownEvents.length;
  const hasActiveControls = filter !== "all" || sort !== "newest" || query.trim() !== "";

  function resetControls() {
    setFilter("all");
    setSort("newest");
    setQuery("");
  }

  return (
    <Card className="shadow-xs gap-3 py-3">
      <CardHeader className="px-3 pb-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="text-sm font-semibold">
              Recent Activity
            </CardTitle>
            <CardDescription className="text-xs">
              Grouped scans, listings, inventory syncs, and orders.
            </CardDescription>
          </div>
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {filteredEvents.length} of {events.length} event
            {events.length === 1 ? "" : "s"}
          </span>
        </div>

        {/* Filters, search, and sort */}
        <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
          <div
            role="group"
            aria-label="Activity type filter"
            className="flex flex-wrap items-center gap-1"
          >
            {FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={filter === item.id}
                onClick={() => setFilter(item.id)}
                className={cn(
                  "rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                  filter === item.id
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex flex-1 flex-wrap items-center gap-1.5 sm:justify-end">
            <div className="relative min-w-[140px] flex-1 sm:max-w-[220px]">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search card, marketplace, type"
                aria-label="Search activity"
                className="h-7 pl-6.5 text-[11px]"
              />
            </div>
            <select
              aria-label="Sort activity"
              value={sort}
              onChange={(e) => setSort(e.target.value as ActivitySort)}
              className="h-7 rounded-md border bg-background px-2 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="failed">Failed First</option>
            </select>
          </div>
        </div>
      </CardHeader>

      <CardContent className="px-3 pt-0">
        {events.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed bg-muted/15 px-4 py-5 text-center">
            <Activity className="h-4 w-4 text-muted-foreground" />
            <p className="mt-1.5 text-xs font-medium">No recent activity yet</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Scan cards, publish listings, or sync an order to see live
              activity here.
            </p>
          </div>
        ) : filteredEvents.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed bg-muted/15 px-3 py-3 text-[11px] text-muted-foreground">
            <span>No activity matches these filters.</span>
            <Button size="xs" variant="outline" onClick={resetControls}>
              Clear filters
            </Button>
          </div>
        ) : (
          <>
            <div className="divide-y">
              {shownEvents.map((event) => {
                const isExpanded = expandedId === event.id;
                const details = event.details ?? [];
                const hasDetails =
                  details.length > 0 || Boolean(event.technicalDetails);
                const pillClass =
                  event.status === "success"
                    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : event.status === "error"
                      ? "bg-destructive/10 text-destructive"
                      : event.status === "warning"
                        ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                        : "bg-sky-500/10 text-sky-700 dark:text-sky-300";

                return (
                  <div key={event.id} className="py-1.5 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-start gap-2">
                        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded bg-muted/70">
                          <EventIcon kind={event.kind} />
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Link
                              href={event.href}
                              className="truncate text-xs font-semibold text-foreground hover:text-primary"
                            >
                              {event.title}
                            </Link>
                            <span
                              className={cn(
                                "rounded-full px-1.5 py-0.5 text-[10px] font-medium capitalize leading-none",
                                pillClass
                              )}
                            >
                              {event.statusLabel}
                            </span>
                            {(event.groupCount ?? 1) > 1 && (
                              <span
                                className="rounded-full border bg-muted/40 px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground tabular-nums"
                                title={`${event.groupCount} records grouped in this event`}
                              >
                                ×{event.groupCount}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                            {event.summary}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {formatReadableTimestamp(event.timestamp)}
                        </span>
                        {hasDetails && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedId(isExpanded ? null : event.id)
                            }
                            aria-expanded={isExpanded}
                            aria-label={`Toggle details for ${event.title}`}
                            className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            <ChevronDown
                              className={cn(
                                "h-3 w-3 transition-transform",
                                isExpanded && "rotate-180"
                              )}
                            />
                          </button>
                        )}
                        <Link
                          href={event.href}
                          aria-label={`${event.actionLabel ?? "Open"} — ${event.title}`}
                          className="inline-flex h-5 items-center gap-0.5 rounded px-1 text-[10px] font-medium text-primary hover:bg-muted"
                        >
                          {event.actionLabel ?? "Open"}
                          <ArrowUpRight className="h-3 w-3" />
                        </Link>
                      </div>
                    </div>

                    {isExpanded && hasDetails && (
                      <div className="mt-1.5 ml-7 space-y-1.5 rounded-md border bg-muted/25 px-2.5 py-1.5">
                        {details.length > 0 && (
                          <ul className="max-h-40 space-y-0.5 overflow-y-auto text-[11px]">
                            {details.map((detail, idx) => (
                              <li
                                key={`${detail.label}-${idx}`}
                                className="flex items-start justify-between gap-2"
                              >
                                <span className="min-w-0 break-words text-foreground">
                                  {detail.label}
                                </span>
                                {detail.meta && (
                                  <span className="shrink-0 text-[10px] text-muted-foreground">
                                    {detail.meta}
                                  </span>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                        {event.technicalDetails && (
                          <p className="break-all font-mono text-[10px] text-muted-foreground">
                            {event.technicalDetails}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {hiddenCount > 0 && (
              <div className="mt-2 flex items-center justify-between gap-2 border-t pt-2">
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  Showing {shownEvents.length} of {filteredEvents.length}
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    setVisibleState({
                      key: viewKey,
                      count: visibleCount + PAGE_SIZE,
                    })
                  }
                >
                  Show {Math.min(PAGE_SIZE, hiddenCount)} more
                </Button>
              </div>
            )}
            {hiddenCount === 0 && filteredEvents.length > PAGE_SIZE && hasActiveControls && (
              <div className="mt-2 flex justify-end border-t pt-2">
                <Button size="xs" variant="ghost" onClick={resetControls}>
                  Clear filters
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
