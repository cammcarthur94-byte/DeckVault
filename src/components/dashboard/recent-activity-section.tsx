"use client";

import Link from "next/link";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  ScanLine,
  ShoppingCart,
  Tag,
} from "lucide-react";
import type { DashboardActivityEvent } from "@/lib/dashboard/overview";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface RecentActivitySectionProps {
  events: DashboardActivityEvent[];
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

const STATUS_PILL_STYLES: Record<DashboardActivityEvent["status"], string> = {
  success: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  warning: "bg-amber-500/12 text-amber-700 dark:text-amber-400",
  error: "bg-destructive/10 text-destructive",
  info: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
};

function formatRelative(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const mins = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (mins >= 0 && mins < 1) return "Just now";
  if (mins > 0 && mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours > 0 && hours < 24) return `${hours}h ago`;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function RecentActivitySection({ events }: RecentActivitySectionProps) {
  const shown = events.slice(0, 3);

  return (
    <Card className="shadow-xs gap-2.5 py-3 h-full">
      <CardHeader className="flex flex-row items-center justify-between gap-2 px-4 pb-0">
        <div>
          <CardTitle className="text-sm font-semibold">Recent Activity</CardTitle>
          <CardDescription className="text-xs">Last three workspace events.</CardDescription>
        </div>
        <Link href="/activity-log" className="text-[11px] font-medium text-primary hover:underline">
          View all
        </Link>
      </CardHeader>
      <CardContent className="px-4 pt-0">
        {shown.length === 0 ? (
          <div className="flex items-center gap-2 rounded-xl bg-muted/30 px-3 py-4 text-xs text-muted-foreground">
            <Activity className="h-4 w-4" />
            No activity yet.
          </div>
        ) : (
          <div>
            {shown.map((event) => (
              <Link
                key={event.id}
                href={event.href}
                className="group -mx-2 flex items-start justify-between gap-2 rounded-lg border-b border-border/60 px-2 py-2 transition-colors duration-150 first:pt-1 last:border-b-0 last:pb-1 hover:bg-muted/40 hover:text-primary"
              >
                <span className="flex min-w-0 items-start gap-2">
                  <span className="mt-0.5 shrink-0">
                    {event.status === "success" && event.kind !== "listing_published" && event.kind !== "order" && event.kind !== "sync" ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <EventIcon kind={event.kind} />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block break-words text-xs font-medium leading-snug">{event.title}</span>
                    <span className="mt-0.5 block break-words text-[11px] leading-snug text-muted-foreground">{event.summary}</span>
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none",
                      STATUS_PILL_STYLES[event.status] ?? STATUS_PILL_STYLES.info
                    )}
                  >
                    {event.statusLabel}
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    {formatRelative(event.timestamp)}
                  </span>
                </span>
              </Link>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
