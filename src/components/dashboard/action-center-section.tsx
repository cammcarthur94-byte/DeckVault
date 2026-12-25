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

function destinationLabel(href: string): string {
  if (href.startsWith("/scanning/issues")) return "Open Scan Issues";
  if (href.startsWith("/scanning")) return "Open Scanning";
  if (href.startsWith("/listings")) return "Open Listings";
  if (href.startsWith("/marketplaces")) return "Open Marketplaces";
  if (href.startsWith("/orders")) return "Open Orders";
  return "Open Inventory Cleanup";
}

export function ActionCenterSection({ actionCenter }: ActionCenterSectionProps) {
  const prioritized: DashboardActionIssue[] = [
    ...actionCenter.critical,
    ...actionCenter.needsReview,
    ...actionCenter.cleanup,
  ].slice(0, MAX_VISIBLE);
  const topIssue = prioritized[0] ?? null;
  const hiddenIssueCount = Math.max(
    0,
    actionCenter.totalIssues - prioritized.reduce((sum, item) => sum + item.count, 0)
  );

  return (
    <Card className="shadow-xs gap-2.5 py-3 h-full">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 px-4 pb-0">
        <div>
          <CardTitle className="text-sm font-semibold">Priority Actions</CardTitle>
          <CardDescription className="text-xs">
            {actionCenter.totalIssues === 0
              ? "Nothing needs attention."
              : `${actionCenter.totalIssues.toLocaleString()} open item${actionCenter.totalIssues === 1 ? "" : "s"}, highest priority first.`}
          </CardDescription>
        </div>
        {topIssue && (
          <Link
            href={topIssue.href}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
          >
            {destinationLabel(topIssue.href)}
            <ArrowRight className="h-3 w-3" />
          </Link>
        )}
      </CardHeader>

      <CardContent className="px-4 pt-0">
        {actionCenter.totalIssues === 0 ? (
          <div className="flex items-center gap-3 rounded-xl bg-emerald-500/[0.06] px-3 py-3">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <p className="text-xs text-muted-foreground">
              No sync errors, duplicate listings, scan reviews, or cleanup items need attention.
            </p>
          </div>
        ) : (
          <div>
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
              const actionText = issue.actionLabel || (issue.priority === "critical" ? "Fix" : "Review");
              return (
                <Link
                  key={issue.id}
                  href={issue.href}
                  title={issue.description}
                  className="group -mx-2 flex items-center justify-between gap-3 rounded-lg border-b border-border/60 px-2 py-2 transition-colors duration-150 first:pt-1 last:border-b-0 last:pb-1 hover:bg-muted/40 hover:text-primary"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Icon className={cn("h-3.5 w-3.5 shrink-0", tone)} />
                    <span className="min-w-0">
                      <span className="block break-words text-xs font-medium leading-snug text-foreground">
                        {issue.label}
                      </span>
                      <span className="mt-0.5 block break-words text-[10px] leading-snug text-muted-foreground">
                        {issue.description}
                      </span>
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold tabular-nums">
                      {issue.count.toLocaleString()}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-primary">
                      {actionText}
                      <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </span>
                </Link>
              );
            })}
            {hiddenIssueCount > 0 && (
              <p className="border-t border-border/60 px-0 pt-2 text-[11px] text-muted-foreground">
                +{hiddenIssueCount.toLocaleString()} more open item
                {hiddenIssueCount === 1 ? "" : "s"} across Scanning, Listings, and Inventory
                Cleanup.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
