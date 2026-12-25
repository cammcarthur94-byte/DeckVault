"use client";

import { useEffect, useMemo } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Inbox,
  RefreshCw,
  ScanLine,
  Wrench,
} from "lucide-react";
import type { NavBadgeKey } from "@/lib/config/navigation";
import {
  getRemainingBadgeCount,
} from "@/lib/navigation/badge-clearing";
import type { ScanIssueRow } from "@/lib/scanning/issues";
import type { ListingErrorSummary } from "@/lib/navigation/load-badges";
import { useBadgeBaselines } from "@/components/layout/use-badge-baselines";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export interface ActionCenterCategory {
  key: NavBadgeKey;
  label: string;
  description: string;
  count: number;
  href: string;
  openLabel: string;
}

export interface ActionCenterCleanupCategory {
  id: string;
  label: string;
  description: string;
  count: number;
  unit: "group" | "item";
  href: string;
}

interface ActionCenterWorkspaceProps {
  businessId: string;
  categories: ActionCenterCategory[];
  scanRows: ScanIssueRow[];
  cleanupCategories: ActionCenterCleanupCategory[];
  listingErrors: ListingErrorSummary[];
  selectedCategory: NavBadgeKey | null;
  dataComplete: boolean;
}

const CATEGORY_ICONS: Record<NavBadgeKey, typeof ScanLine> = {
  scans: ScanLine,
  listings: AlertTriangle,
  cleanup: Wrench,
  orders: ClipboardList,
  marketplaces: RefreshCw,
};

function formatIssueCount(count: number): string {
  return count > 999 ? "999+" : String(count);
}

export function ActionCenterWorkspace({
  businessId,
  categories,
  scanRows,
  cleanupCategories,
  listingErrors,
  selectedCategory,
  dataComplete,
}: ActionCenterWorkspaceProps) {
  const { baselines, clearBadge, restoreBadge, clearAll, syncBaselines } =
    useBadgeBaselines(businessId);

  const counts = useMemo(() => {
    const result: Record<NavBadgeKey, number> = {
      scans: 0,
      listings: 0,
      cleanup: 0,
      orders: 0,
      marketplaces: 0,
    };
    for (const category of categories) result[category.key] = category.count;
    return result;
  }, [categories]);

  const totalOpen = categories.reduce((sum, category) => sum + category.count, 0);
  const totalRemaining = categories.reduce(
    (sum, category) =>
      sum +
      getRemainingBadgeCount(category.count, baselines[category.key]),
    0
  );
  const activeCategories = categories.filter((category) => category.count > 0);
  const selected = selectedCategory
    ? categories.find((category) => category.key === selectedCategory) ?? null
    : null;

  // Lower saved baselines when the open count drops so later issues still show.
  useEffect(() => {
    if (dataComplete) syncBaselines(counts);
  }, [counts, dataComplete, syncBaselines]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Inbox className="h-4 w-4" />
            Action Center
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">
            Open issues
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Review scan problems, listing errors, cleanup items, open orders, and
            marketplace conflicts. Clear a badge count after you review that
            group. New issues show again.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => clearAll(counts)}
          disabled={!dataComplete || totalRemaining === 0}
        >
          <CheckCircle2 className="mr-2 h-4 w-4" />
          Clear all counts
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <Badge variant="secondary">
          {formatIssueCount(totalOpen)} open{" "}
          {totalOpen === 1 ? "item" : "items"}
        </Badge>
        <Badge variant="secondary">
          {activeCategories.length}{" "}
          {activeCategories.length === 1 ? "group" : "groups"}
        </Badge>
        {totalRemaining === 0 && totalOpen > 0 && (
          <Badge variant="outline">
            <CheckCircle2 className="mr-1 h-3 w-3" />
            All counts cleared
          </Badge>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {categories.map((category) => {
          const Icon = CATEGORY_ICONS[category.key];
          const baseline = baselines[category.key];
          const remaining = getRemainingBadgeCount(category.count, baseline);
          const isCleared = Boolean(baseline !== undefined && remaining === 0);
          const hasNew = Boolean(baseline !== undefined && remaining > 0);
          const isSelected = selectedCategory === category.key;

          return (
            <Card
              key={category.key}
              className={
                isSelected
                  ? "border-primary/60 ring-2 ring-primary/20"
                  : undefined
              }
            >
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                      <Icon className="h-4 w-4" />
                    </span>
                    <CardTitle className="text-base">
                      {category.label}
                    </CardTitle>
                  </div>
                  <span
                    className={
                      category.count > 0
                        ? "rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-semibold tabular-nums text-amber-800 dark:text-amber-200"
                        : "rounded-full bg-muted px-2.5 py-1 text-xs font-semibold tabular-nums text-muted-foreground"
                    }
                  >
                    {formatIssueCount(category.count)}
                  </span>
                </div>
                <CardDescription>{category.description}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {isCleared && (
                    <Badge variant="outline">
                      <CheckCircle2 className="mr-1 h-3 w-3" />
                      Count cleared
                    </Badge>
                  )}
                  {hasNew && (
                    <Badge variant="secondary">{remaining} new</Badge>
                  )}
                  {category.count === 0 && (
                    <span className="text-muted-foreground">
                      No open issues in this group.
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant={isSelected ? "default" : "outline"}
                    nativeButton={false}
                    render={
                      <Link href={`/action-center?category=${category.key}`} />
                    }
                  >
                    View group
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    nativeButton={false}
                    render={
                      <Link href={category.href}>
                        {category.openLabel}
                        <ArrowRight className="ml-1 h-3.5 w-3.5" />
                      </Link>
                    }
                  />
                  {isCleared ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      type="button"
                      onClick={() => restoreBadge(category.key)}
                    >
                      Show count
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      type="button"
                      onClick={() => clearBadge(category.key, category.count)}
                      disabled={category.count === 0}
                    >
                      Clear count
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {selected && (
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <CardTitle className="text-lg">{selected.label}</CardTitle>
              <CardDescription>{selected.description}</CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                nativeButton={false}
                render={
                  <Link href={selected.href}>
                    {selected.openLabel}
                    <ArrowRight className="ml-1 h-3.5 w-3.5" />
                  </Link>
                }
              />
              <Button
                size="sm"
                variant="ghost"
                nativeButton={false}
                render={<Link href="/action-center" />}
              >
                <ArrowLeft className="mr-1 h-3.5 w-3.5" />
                All groups
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {selected.key === "scans" && (
              <ScanIssueList rows={scanRows} />
            )}
            {selected.key === "cleanup" && (
              <CleanupIssueList categories={cleanupCategories} />
            )}
            {selected.key === "marketplaces" && (
              <CleanupIssueList
                categories={cleanupCategories.filter(
                  (category) => category.id === "marketplace_conflicts"
                )}
              />
            )}
            {selected.key === "listings" && (
              <ListingErrorList rows={listingErrors} />
            )}
            {selected.key === "orders" && (
              <IssueGroupSummary
                message={
                  selected.count > 0
                    ? `${selected.count} open ${selected.count === 1 ? "order needs" : "orders need"} attention. Open Order Management to continue fulfillment.`
                    : "No open orders need attention."
                }
              />
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function ScanIssueList({ rows }: { rows: ScanIssueRow[] }) {
  if (rows.length === 0) {
    return (
      <IssueGroupSummary message="No scan issues are open right now." />
    );
  }
  const visibleRows = rows.slice(0, 50);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Showing {visibleRows.length} of {rows.length} open scan issues. Open a row
        to review the card in Scanning.
      </p>
      <div className="divide-y rounded-lg border">
        {visibleRows.map((row) => (
          <div
            key={row.id}
            className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">
                {row.cardName || "Unidentified card"}
                {row.setNumber ? ` · ${row.setNumber}` : ""}
              </p>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {[row.setName, row.sessionName, row.issueReason]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Badge
                variant={row.status === "failed" ? "destructive" : "secondary"}
              >
                {row.statusLabel}
              </Badge>
              <Button
                size="sm"
                variant="outline"
                nativeButton={false}
                render={
                  <Link
                    href={`/scanning?session=${encodeURIComponent(row.sessionId)}&item=${encodeURIComponent(row.id)}`}
                  />
                }
              >
                Review
                <ArrowRight className="ml-1 h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function CleanupIssueList({
  categories,
}: {
  categories: ActionCenterCleanupCategory[];
}) {
  if (categories.length === 0) {
    return <IssueGroupSummary message="No cleanup issues are open right now." />;
  }
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        Counts are by category. One item can appear in more than one category.
      </p>
      <div className="divide-y rounded-lg border">
      {categories.map((category) => (
        <div
          key={category.id}
          className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0">
            <p className="text-sm font-medium">
              {category.label}{" "}
              <span className="text-muted-foreground">
                ({category.count}{" "}
                {category.unit === "group" ? "groups" : "items"})
              </span>
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {category.description}
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={category.href} />}
          >
            Open
            <ArrowRight className="ml-1 h-3.5 w-3.5" />
          </Button>
        </div>
      ))}
      </div>
    </div>
  );
}

function ListingErrorList({ rows }: { rows: ListingErrorSummary[] }) {
  if (rows.length === 0) {
    return (
      <IssueGroupSummary message="No listing errors are open right now." />
    );
  }
  const visibleRows = rows.slice(0, 30);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Showing {visibleRows.length} of {rows.length} listing errors.
      </p>
      <div className="divide-y rounded-lg border">
        {visibleRows.map((row) => (
          <div
            key={row.id}
            className="flex flex-col gap-1 p-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">
                {row.title || row.sku || "Listing"}
              </p>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {[row.sku, row.status, row.lastError].filter(Boolean).join(" · ")}
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function IssueGroupSummary({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
      <p>{message}</p>
    </div>
  );
}
