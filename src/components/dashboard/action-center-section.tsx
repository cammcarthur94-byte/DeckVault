"use client";

import Link from "next/link";
import { AlertCircle, AlertTriangle, ArrowRight, CheckCircle2, Wrench } from "lucide-react";
import type { DashboardActionCenter, DashboardActionIssue } from "@/lib/dashboard/overview";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface ActionCenterSectionProps {
  actionCenter: DashboardActionCenter;
}

const MAX_VISIBLE = 6;

export function ActionCenterSection({ actionCenter }: ActionCenterSectionProps) {
  const prioritized: DashboardActionIssue[] = [
    ...actionCenter.critical,
    ...actionCenter.needsReview,
    ...actionCenter.cleanup,
  ].slice(0, MAX_VISIBLE);
  const hiddenIssueCount = Math.max(
    0,
    actionCenter.totalIssues - prioritized.reduce((sum, item) => sum + item.count, 0)
  );

  return (
    <Card className="shadow-xs gap-2.5 py-3">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 px-3 pb-0">
        <div>
          <CardTitle className="text-sm font-semibold">Priority Actions</CardTitle>
          <CardDescription className="text-xs">
            {actionCenter.totalIssues === 0
              ? "Nothing needs attention."
              : `${actionCenter.totalIssues.toLocaleString()} open item${actionCenter.totalIssues === 1 ? "" : "s"}, highest priority first.`}
          </CardDescription>
        </div>
        <Link
          href="/inventory/cleanup"
          className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
        >
          Open Cleanup
          <ArrowRight className="h-3 w-3" />
        </Link>
      </CardHeader>

      <CardContent className="px-3 pt-0">
        {actionCenter.totalIssues === 0 ? (
          <div className="flex items-center gap-3 rounded-lg border border-dashed bg-emerald-500/[0.03] px-3 py-3">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <p className="text-xs text-muted-foreground">
              No sync errors, duplicate listings, scan reviews, or cleanup items need attention.
            </p>
          </div>
        ) : (
          <div className="space-y-1">
            {prioritized.map((issue) => {
              const Icon =
                issue.priority === "critical"
                  ? AlertCircle
                  : issue.priority === "needs_review"
                    ? AlertTriangle
                    : Wrench;
              const tone =
                issue.priority === "critical"
                  ? "text-destructive"
                  : issue.priority === "needs_review"
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-sky-600 dark:text-sky-400";
              return (
                <Link
                  key={issue.id}
                  href={issue.href}
                  title={issue.description}
                  className="group flex items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-1.5 transition-colors hover:border-primary/40 hover:bg-accent/40"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Icon className={cn("h-3.5 w-3.5 shrink-0", tone)} />
                    <span className="truncate text-xs font-medium text-foreground">
                      {issue.label}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold tabular-nums">
                      {issue.count.toLocaleString()}
                    </span>
                    <ArrowRight className="h-3 w-3 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                  </span>
                </Link>
              );
            })}
            {hiddenIssueCount > 0 && (
              <p className="px-1 pt-1 text-[11px] text-muted-foreground">
                +{hiddenIssueCount.toLocaleString()} more items in Inventory Cleanup.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
