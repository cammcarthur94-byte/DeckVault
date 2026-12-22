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
    <Card className="shadow-xs gap-2.5 py-3">
      <CardHeader className="flex flex-row items-center justify-between gap-2 px-3 pb-0">
        <div>
          <CardTitle className="text-sm font-semibold">Recent Activity</CardTitle>
          <CardDescription className="text-xs">Last three workspace events.</CardDescription>
        </div>
        <Link href="/activity-log" className="text-[11px] font-medium text-primary hover:underline">
          View all
        </Link>
      </CardHeader>
      <CardContent className="px-3 pt-0">
        {shown.length === 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-dashed bg-muted/15 px-3 py-4 text-xs text-muted-foreground">
            <Activity className="h-4 w-4" />
            No activity yet.
          </div>
        ) : (
          <div className="divide-y">
            {shown.map((event) => (
              <Link
                key={event.id}
                href={event.href}
                className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0 hover:text-primary"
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
                    <span className="block truncate text-xs font-medium">{event.title}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">{event.summary}</span>
                  </span>
                </span>
                <span className={cn("shrink-0 text-[10px] text-muted-foreground", event.status === "error" && "text-destructive")}>
                  {formatRelative(event.timestamp)}
                </span>
              </Link>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
