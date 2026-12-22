"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Stethoscope,
  Wrench,
  XCircle,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  formatFullDateTime,
  MarketplaceHealthBadge,
} from "@/components/marketplaces/connection-status-badge";
import type {
  ConnectionDiagnosticsReport,
  DiagnosticFixAction,
} from "@/lib/marketplaces/diagnostics";
import type {
  ListingReconciliationReport,
  ReconciliationFinding,
} from "@/lib/marketplaces/listing-reconciliation";
import { cn } from "@/lib/utils";

interface ConnectionDiagnosticsDialogProps {
  connectionId: string | null;
  connectionName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRepaired?: () => void;
}

export function ConnectionDiagnosticsDialog({
  connectionId,
  connectionName,
  open,
  onOpenChange,
  onRepaired,
}: ConnectionDiagnosticsDialogProps) {
  const [report, setReport] = useState<ConnectionDiagnosticsReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [runningAction, setRunningAction] = useState<DiagnosticFixAction | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [reconciliation, setReconciliation] =
    useState<ListingReconciliationReport | null>(null);

  const loadDiagnostics = useCallback(async () => {
    if (!connectionId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/marketplaces/${connectionId}/diagnostics`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Could not run marketplace diagnostics.");
      }
      setReport(json.diagnostics as ConnectionDiagnosticsReport);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not run marketplace diagnostics."
      );
    } finally {
      setLoading(false);
    }
  }, [connectionId]);

  useEffect(() => {
    if (!open || !connectionId) return;
    let active = true;
    fetch(`/api/marketplaces/${connectionId}/diagnostics`)
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            json.error || "Could not run marketplace diagnostics."
          );
        }
        return json.diagnostics as ConnectionDiagnosticsReport;
      })
      .then((diag) => {
        if (!active) return;
        setReport(diag);
        setError(null);
        setActionNotice(null);
        setReconciliation(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : "Could not run marketplace diagnostics."
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, connectionId]);

  async function handleRunFix(action: DiagnosticFixAction, label: string) {
    if (!connectionId) return;
    setRunningAction(action);
    setError(null);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/marketplaces/${connectionId}/diagnostics`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || `Failed to run ${label}.`);
      }
      if (json.diagnostics) {
        setReport(json.diagnostics as ConnectionDiagnosticsReport);
      }
      if (action === "scan_listing_reconciliation" && json.result) {
        const rec = json.result as ListingReconciliationReport;
        setReconciliation(rec);
        if (rec.ok) {
          const totalIssues = Object.entries(rec.summary)
            .filter(([key]) =>
              !["internalListings", "externalListings"].includes(key)
            )
            .reduce((sum, [, value]) => sum + Number(value ?? 0), 0);
          setActionNotice(
            totalIssues === 0
              ? `Listing reconciliation finished: ${rec.summary.internalListings} internal and ${rec.summary.externalListings} external listings match with no issues.`
              : `Listing reconciliation finished: ${totalIssues} item(s) need review across ${rec.summary.internalListings} internal and ${rec.summary.externalListings} external listings.`
          );
        } else {
          setActionNotice(null);
        }
      } else if (action === "reconcile_db_duplicates" && json.result) {
        const res = json.result as {
          reconciledGroups?: number;
          archivedRows?: number;
          manualReviewCount?: number;
        };
        setActionNotice(
          `Reconciled ${res.archivedRows ?? 0} duplicate local row(s) across ${res.reconciledGroups ?? 0} group(s). ${
            res.manualReviewCount ? `${res.manualReviewCount} ambiguous group(s) need manual review.` : "No live marketplace listings were deleted."
          }`
        );
      } else {
        setActionNotice(`${label} finished and diagnostics were re-verified.`);
      }
      onRepaired?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to run ${label}.`);
    } finally {
      setRunningAction(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <DialogTitle className="flex items-center gap-2 text-base">
              <Stethoscope className="h-4 w-4 text-primary" />
              Marketplace Connection Diagnostics
            </DialogTitle>
            {report && (
              <MarketplaceHealthBadge healthStatus={report.healthStatus} />
            )}
          </div>
          <DialogDescription className="text-xs">
            Health checks for <span className="font-medium text-foreground">{connectionName}</span>.
            {report?.lastSuccessfulSync
              ? ` Last successful sync: ${formatFullDateTime(report.lastSuccessfulSync)}.`
              : ""}
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </div>
        )}

        {actionNotice && (
          <div
            role="status"
            className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300"
          >
            {actionNotice}
          </div>
        )}

        {loading || (!report && !error) ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Running connection diagnostics...
          </div>
        ) : report ? (
          <div className="space-y-4">
            {/* Summary counters */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-lg border bg-muted/30 px-3 py-2">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  Active / Open
                </p>
                <p className="text-sm font-semibold tabular-nums">
                  {report.counts.totalListings}
                </p>
              </div>
              <div className="rounded-lg border bg-muted/30 px-3 py-2">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  Missing Mappings
                </p>
                <p
                  className={cn(
                    "text-sm font-semibold tabular-nums",
                    report.counts.missingMappings > 0 && "text-destructive"
                  )}
                >
                  {report.counts.missingMappings}
                </p>
              </div>
              <div className="rounded-lg border bg-muted/30 px-3 py-2">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  Qty Mismatches
                </p>
                <p
                  className={cn(
                    "text-sm font-semibold tabular-nums",
                    report.counts.quantityMismatches > 0 && "text-amber-600 dark:text-amber-400"
                  )}
                >
                  {report.counts.quantityMismatches}
                </p>
              </div>
              <div className="rounded-lg border bg-muted/30 px-3 py-2">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  Duplicates
                </p>
                <p
                  className={cn(
                    "text-sm font-semibold tabular-nums",
                    report.counts.dbPointerDuplicates +
                      report.counts.distinctExternalDuplicates >
                      0 && "text-destructive"
                  )}
                >
                  {report.counts.dbPointerDuplicates +
                    report.counts.distinctExternalDuplicates}
                </p>
              </div>
            </div>

            {/* Individual Health Checks */}
            <div className="space-y-2">
              <p className="text-xs font-semibold">Health Checks</p>
              <div className="divide-y rounded-lg border">
                {report.checks.map((check) => (
                  <div
                    key={check.id}
                    className="flex flex-wrap items-start justify-between gap-2.5 p-3"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                      {check.status === "pass" ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      ) : check.status === "warning" ? (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                      ) : (
                        <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                      )}
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-xs font-semibold">{check.label}</p>
                        <p className="text-xs text-muted-foreground">
                          {check.summary}
                        </p>
                        {check.detail && (
                          <p className="text-[11px] text-muted-foreground/90">
                            {check.detail}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {check.fixAction && (
                        <Button
                          type="button"
                          size="xs"
                          variant={check.status === "fail" ? "default" : "outline"}
                          disabled={runningAction !== null}
                          onClick={() =>
                            void handleRunFix(
                              check.fixAction!,
                              check.fixLabel || "Fix Issue"
                            )
                          }
                        >
                          {runningAction === check.fixAction ? (
                            <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                          ) : (
                            <Wrench className="mr-1 h-3 w-3" />
                          )}
                          {check.fixLabel || "Fix Issue"}
                        </Button>
                      )}
                      {check.externalUrl && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          nativeButton={false}
                          render={
                            <a
                              href={check.externalUrl}
                              target="_blank"
                              rel="noreferrer"
                            />
                          }
                        >
                          eBay Hub
                          <ExternalLink className="ml-1 h-3 w-3" />
                        </Button>
                      )}
                      {!check.fixAction && check.href && check.status !== "pass" && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          nativeButton={false}
                          render={<Link href={check.href} />}
                        >
                          {check.fixLabel || "Review"}
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Listing Reconciliation Tool (read-only live comparison) */}
            {reconciliation && (
              <div className="space-y-2 rounded-lg border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold">
                    Listing Reconciliation — {reconciliation.accountLabel}
                  </p>
                  {!reconciliation.ok && (
                    <Badge variant="secondary" className="h-5 text-[10px]">
                      External check unavailable
                    </Badge>
                  )}
                </div>
                {reconciliation.error && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Live marketplace listings could not be loaded: {reconciliation.error}. Local internal checks still ran.
                  </p>
                )}
                <div className="grid grid-cols-2 gap-1.5 text-[11px] sm:grid-cols-4">
                  {[
                    ["Duplicate references", reconciliation.summary.duplicateInternalReferences],
                    ["Missing external", reconciliation.summary.missingExternalListings],
                    ["Mapping errors", reconciliation.summary.incorrectInventoryMappings],
                    ["Unlinked products", reconciliation.summary.unlinkedMarketplaceProducts],
                    ["Quantity mismatches", reconciliation.summary.quantityMismatches],
                    ["Manual review", reconciliation.summary.manualReview],
                  ].map(([label, count]) => (
                    <div
                      key={String(label)}
                      className={cn(
                        "rounded border px-2 py-1",
                        Number(count) > 0
                          ? "border-amber-500/40 bg-amber-500/5"
                          : "bg-muted/20"
                      )}
                    >
                      <p className="text-muted-foreground">{label}</p>
                      <p className="font-semibold tabular-nums">
                        {Number(count)}
                      </p>
                    </div>
                  ))}
                </div>
                {(
                  [
                    ["Duplicate internal references", reconciliation.duplicateInternalReferences],
                    ["Missing external listings", reconciliation.missingExternalListings],
                    ["Incorrect inventory mappings", reconciliation.incorrectInventoryMappings],
                    ["Unlinked marketplace products", reconciliation.unlinkedMarketplaceProducts],
                    ["Quantity mismatches", reconciliation.quantityMismatches],
                    ["Requires manual review", reconciliation.manualReview],
                  ] as Array<[string, ReconciliationFinding[]]>
                )
                  .filter(([, items]) => items.length > 0)
                  .map(([groupLabel, items]) => (
                    <div key={groupLabel} className="space-y-1">
                      <p className="text-[11px] font-medium">
                        {groupLabel} ({items.length})
                      </p>
                      <ul className="space-y-1">
                        {items.slice(0, 12).map((item) => (
                          <li
                            key={item.id}
                            className="rounded bg-muted/30 px-2 py-1 text-[11px]"
                          >
                            <span className="font-medium">{item.title}:</span>{" "}
                            <span className="text-muted-foreground">
                              {item.detail}
                            </span>
                          </li>
                        ))}
                        {items.length > 12 && (
                          <li className="text-[11px] text-muted-foreground">
                            +{items.length - 12} more item(s)
                          </li>
                        )}
                      </ul>
                    </div>
                  ))}
              </div>
            )}

            {/* Consolidated Actionable Issues */}
            {report.issues.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold">
                  Actionable Issues ({report.issues.length})
                </p>
                <div className="space-y-2">
                  {report.issues.map((issue) => (
                    <div
                      key={issue.id}
                      className="rounded-lg border border-destructive/30 bg-destructive/[0.03] p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">{issue.title}</span>
                        <Badge variant="secondary" className="h-5 text-[10px]">
                          {issue.affectedCount} affected
                        </Badge>
                      </div>
                      <p className="mt-1 text-muted-foreground">
                        {issue.recommendedResolution}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : null}

        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading || runningAction !== null}
            onClick={() => void loadDiagnostics()}
          >
            {loading ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            )}
            Re-run Diagnostics
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
