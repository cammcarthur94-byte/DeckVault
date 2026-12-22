"use client";

import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Wrench,
} from "lucide-react";
import type {
  DashboardActionCenter,
  DashboardActionIssue,
} from "@/lib/dashboard/overview";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface ActionCenterSectionProps {
  actionCenter: DashboardActionCenter;
}

function PriorityColumn({
  title,
  count,
  tone,
  issues,
  emptyLabel,
}: {
  title: string;
  count: number;
  tone: "critical" | "warning" | "cleanup";
  issues: DashboardActionIssue[];
  emptyLabel: string;
}) {
  const Icon =
    tone === "critical"
      ? AlertCircle
      : tone === "warning"
        ? AlertTriangle
        : Wrench;

  const badgeClass =
    tone === "critical"
      ? count > 0
        ? "bg-destructive/12 text-destructive"
        : "bg-muted text-muted-foreground"
      : tone === "warning"
        ? count > 0
          ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
          : "bg-muted text-muted-foreground"
        : count > 0
          ? "bg-sky-500/12 text-sky-700 dark:text-sky-300"
          : "bg-muted text-muted-foreground";

  const iconClass =
    tone === "critical"
      ? "text-destructive"
      : tone === "warning"
        ? "text-amber-600 dark:text-amber-400"
        : "text-sky-600 dark:text-sky-400";

  return (
    <div className="flex flex-col rounded-lg border bg-muted/15 p-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
          <Icon className={cn("h-3.5 w-3.5", count > 0 ? iconClass : "text-muted-foreground")} />
          {title}
        </span>
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums",
            badgeClass
          )}
        >
          {count.toLocaleString()}
        </span>
      </div>

      {issues.length === 0 ? (
        <div className="flex flex-1 items-center gap-2 rounded-md border border-dashed bg-background/60 px-2.5 py-2 text-[11px] text-muted-foreground">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span>{emptyLabel}</span>
        </div>
      ) : (
        <div className="space-y-1">
          {issues.map((issue) => (
            <Link
              key={issue.id}
              href={issue.href}
              title={issue.description}
              className="group flex items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-1.5 transition-colors hover:border-primary/40 hover:bg-accent/40"
            >
              <div className="flex min-w-0 items-baseline gap-1.5">
                <p className="truncate text-xs font-medium text-foreground">
                  {issue.label}
                </p>
                <span className="hidden shrink-0 text-[10px] text-muted-foreground sm:inline">
                  {issue.actionLabel}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums",
                    badgeClass
                  )}
                >
                  {issue.count.toLocaleString()}
                </span>
                <ArrowRight className="h-3 w-3 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function ActionCenterSection({
  actionCenter,
}: ActionCenterSectionProps) {
  return (
    <Card className="shadow-xs gap-2.5 py-3">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 px-3 pb-0">
        <div>
          <div className="flex items-center gap-2">
            <CardTitle className="text-sm font-semibold">
              Action Center
            </CardTitle>
            <Badge
              variant={
                actionCenter.criticalCount > 0
                  ? "destructive"
                  : actionCenter.totalIssues > 0
                    ? "secondary"
                    : "outline"
              }
              className="h-5 px-1.5 text-[10px] tabular-nums"
            >
              {actionCenter.totalIssues === 0
                ? "All clear"
                : `${actionCenter.totalIssues.toLocaleString()} item${actionCenter.totalIssues === 1 ? "" : "s"}`}
            </Badge>
          </div>
          <CardDescription className="text-xs">
            Current issues, each counted once.
          </CardDescription>
        </div>

        <Link
          href="/inventory/cleanup"
          className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
        >
          Open Inventory Cleanup
          <ArrowRight className="h-3 w-3" />
        </Link>
      </CardHeader>

      <CardContent className="px-3 pt-0">
        {actionCenter.totalIssues === 0 ? (
          <div className="flex items-center gap-3 rounded-lg border border-dashed bg-emerald-500/[0.03] px-3 py-3">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              <p className="text-xs font-semibold">All caught up</p>
              <p className="text-[11px] text-muted-foreground">
                No critical sync errors, pending scan reviews, or inventory
                cleanup items need attention right now.
              </p>
            </div>
          </div>
        ) : (
          <div className="grid gap-2 md:grid-cols-3">
            <PriorityColumn
              title="Critical"
              count={actionCenter.criticalCount}
              tone="critical"
              issues={actionCenter.critical}
              emptyLabel="No critical sync, oversell, or publish errors"
            />
            <PriorityColumn
              title="Needs Review"
              count={actionCenter.needsReviewCount}
              tone="warning"
              issues={actionCenter.needsReview}
              emptyLabel="No scans, duplicates, or card details to review"
            />
            <PriorityColumn
              title="Inventory Cleanup"
              count={actionCenter.cleanupCount}
              tone="cleanup"
              issues={actionCenter.cleanup}
              emptyLabel="Locations and acquisition costs are complete"
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
