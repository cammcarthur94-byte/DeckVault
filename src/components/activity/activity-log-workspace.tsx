"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Boxes,
  Clock,
  ExternalLink,
  RotateCcw,
  ScanLine,
  Search,
  ShoppingCart,
  Store,
  X,
} from "lucide-react";
import {
  ACTIVITY_CATEGORY_LABELS,
  type ActivityCategory,
  type ActivityLogEvent,
} from "@/lib/activity/log";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";

interface ActivityLogWorkspaceProps {
  events: ActivityLogEvent[];
  businessName: string;
}

const CATEGORY_ORDER: ActivityCategory[] = [
  "inventory",
  "scanning",
  "marketplace",
  "orders",
  "issues",
];

const SORT_ITEMS: Record<string, string> = {
  newest: "Newest first",
  oldest: "Oldest first",
};

const PAGE_SIZE = 20;

function CategoryIcon({ category }: { category: ActivityCategory }) {
  switch (category) {
    case "inventory":
      return <Boxes className="h-3.5 w-3.5" />;
    case "scanning":
      return <ScanLine className="h-3.5 w-3.5" />;
    case "marketplace":
      return <Store className="h-3.5 w-3.5" />;
    case "orders":
      return <ShoppingCart className="h-3.5 w-3.5" />;
    case "issues":
      return <AlertTriangle className="h-3.5 w-3.5" />;
  }
}

function categoryBadgeClass(category: ActivityCategory): string {
  switch (category) {
    case "inventory":
      return "bg-primary/10 text-primary";
    case "scanning":
      return "bg-sky-500/15 text-sky-700 dark:text-sky-300";
    case "marketplace":
      return "bg-violet-500/15 text-violet-700 dark:text-violet-300";
    case "orders":
      return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
    case "issues":
      return "bg-amber-500/15 text-amber-800 dark:text-amber-200";
  }
}

function formatTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function ActivityLogWorkspace({
  events,
  businessName,
}: ActivityLogWorkspaceProps) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<"all" | ActivityCategory>("all");
  const [sortBy, setSortBy] = useState("newest");
  const [page, setPage] = useState(1);

  const counts = useMemo(() => {
    const base: Record<"all" | ActivityCategory, number> = {
      all: events.length,
      inventory: 0,
      scanning: 0,
      marketplace: 0,
      orders: 0,
      issues: 0,
    };
    for (const event of events) base[event.category] += 1;
    return base;
  }, [events]);

  const hasFilters =
    search.trim() !== "" || category !== "all" || sortBy !== "newest";

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = events.filter((event) => {
      if (category !== "all" && event.category !== category) return false;
      if (!q) return true;
      return `${event.title} ${event.detail} ${ACTIVITY_CATEGORY_LABELS[event.category]}`
        .toLowerCase()
        .includes(q);
    });
    if (sortBy === "oldest") {
      return [...list].sort(
        (a, b) =>
          new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
      );
    }
    return [...list].sort(
      (a, b) =>
        new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
  }, [events, search, category, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visible = filtered.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE
  );

  function resetFilters() {
    setSearch("");
    setCategory("all");
    setSortBy("newest");
    setPage(1);
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Activity Log"
        description={`${businessName} · Recorded inventory, scanning, marketplace, and order events. Only real workspace events appear; history is not backfilled.`}
      />

      <Card className="shadow-xs">
        <CardContent className="space-y-3 p-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search activity..."
                aria-label="Search activity log"
                className="h-9 pl-8 pr-7 text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setPage(1);
                  }}
                  aria-label="Clear activity search"
                  className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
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
                  className="h-9 w-[140px] text-xs"
                  aria-label="Sort activity log"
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

          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Filter activity by category"
          >
            <button
              type="button"
              onClick={() => {
                setCategory("all");
                setPage(1);
              }}
              aria-pressed={category === "all"}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-medium transition-colors duration-150 ${
                category === "all"
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              All
              <span className="tabular-nums opacity-70">{counts.all}</span>
            </button>
            {CATEGORY_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setCategory(id);
                  setPage(1);
                }}
                aria-pressed={category === id}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-medium transition-colors duration-150 ${
                  category === id
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                {ACTIVITY_CATEGORY_LABELS[id]}
                <span className="tabular-nums opacity-70">{counts[id]}</span>
              </button>
            ))}
          </div>

          <p className="text-[11px] text-muted-foreground">
            Showing {filtered.length.toLocaleString()} of{" "}
            {events.length.toLocaleString()} recorded event
            {events.length === 1 ? "" : "s"}
            {hasFilters ? " matching your filters" : ""}.
          </p>
        </CardContent>
      </Card>

      {events.length === 0 ? (
        <Card className="border-dashed shadow-none">
          <CardContent className="flex flex-col items-center gap-3 px-4 py-12 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Clock className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold">No activity recorded yet</p>
              <p className="mx-auto max-w-md text-xs text-muted-foreground">
                Inventory additions, scan sessions, listing changes, and orders
                will appear here as they are recorded.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-9 text-xs"
              nativeButton={false}
              render={<Link href="/inventory" />}
            >
              Open Inventory
            </Button>
          </CardContent>
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="border-dashed shadow-none">
          <CardContent className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <p className="text-sm font-semibold">No events match these filters</p>
            <p className="text-xs text-muted-foreground">
              Try a different search term or clear the category filter.
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9 text-xs"
              onClick={resetFilters}
            >
              <RotateCcw className="mr-1 h-3 w-3" />
              Reset Filters
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          <Card className="shadow-xs">
            <CardContent className="divide-y p-0">
              {visible.map((event) => (
                <div
                  key={event.id}
                  className="flex flex-col gap-1.5 px-3 py-2.5 transition-colors hover:bg-muted/20 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${categoryBadgeClass(event.category)}`}
                    >
                      <CategoryIcon category={event.category} />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-xs font-semibold sm:text-[13px]">
                          {event.title}
                        </p>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${categoryBadgeClass(event.category)}`}
                        >
                          {ACTIVITY_CATEGORY_LABELS[event.category]}
                        </span>
                        {event.quantityDelta !== null &&
                          event.quantityDelta !== 0 && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
                                event.quantityDelta > 0
                                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                  : "bg-destructive/15 text-destructive"
                              }`}
                            >
                              {event.quantityDelta > 0 ? "+" : ""}
                              {event.quantityDelta}
                            </span>
                          )}
                      </div>
                      <p className="mt-0.5 break-words text-[11px] text-muted-foreground sm:text-xs">
                        {event.detail}
                      </p>
                      <p className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground">
                        <Clock className="h-3 w-3" />
                        {formatTimestamp(event.timestamp)}
                      </p>
                    </div>
                  </div>
                  {event.href && (
                    <Button
                      size="xs"
                      variant="ghost"
                      className="shrink-0 self-start text-muted-foreground"
                      nativeButton={false}
                      render={<Link href={event.href} />}
                    >
                      Open
                      <ExternalLink className="ml-1 h-3 w-3" />
                    </Button>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>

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
