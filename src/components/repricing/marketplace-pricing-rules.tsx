"use client";

import Link from "next/link";
import { Pencil, Plus } from "lucide-react";
import {
  repricingStrategySummary,
  type MarketplacePricingSummary,
} from "@/lib/repricing/marketplace-pricing";
import {
  REPRICING_STRATEGY_LABELS,
  type RepricingRuleRecord,
} from "@/lib/repricing/engine";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export interface RuleBuilderPrefill {
  marketplace?: string;
  connection_id?: string;
}

function formatCurrency(value: number | null): string {
  if (value === null) return "—";
  return `$${value.toFixed(2)}`;
}

function formatPct(value: number | null): string {
  if (value === null) return "—";
  return `${value.toFixed(1)}%`;
}

function connectionStatusLabel(status: string): string {
  switch (status) {
    case "connected":
      return "Connected";
    case "csv_only":
      return "CSV export";
    case "error":
      return "Needs attention";
    default:
      return status.replace(/_/g, " ");
  }
}

function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "negative" | "muted";
}) {
  return (
    <div className="rounded-md border bg-muted/20 px-2.5 py-2">
      <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p
        className={`mt-0.5 text-sm font-semibold tabular-nums ${
          tone === "negative"
            ? "text-destructive"
            : tone === "muted"
              ? "text-muted-foreground"
              : ""
        }`}
      >
        {value}
      </p>
      {hint && <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function MarketplacePricingRules({
  summaries,
  busy,
  onOpenRule,
}: {
  summaries: MarketplacePricingSummary[];
  busy: boolean;
  onOpenRule: (
    rule: RepricingRuleRecord | null,
    prefill: RuleBuilderPrefill | null
  ) => void;
}) {
  return (
    <Card className="shadow-xs">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Marketplace pricing rules ({summaries.length})</CardTitle>
        <CardDescription className="text-[11px]">
          Estimated fees, cost basis, and profit use the average Estimated Market price of
          in-stock inventory for the reference. Estimated fees use each marketplace&apos;s fee
          schedule. Set a price floor and strategy for each connected marketplace.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {summaries.length === 0 ? (
          <div className="rounded-md border border-dashed px-3 py-8 text-center text-xs text-muted-foreground">
            No marketplace connections yet.{" "}
            <Link href="/marketplaces" className="font-medium underline">
              Connect a marketplace
            </Link>{" "}
            to set pricing rules.
          </div>
        ) : (
          <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
            {summaries.map((summary) => {
              const rule = summary.rule;
              const feeHint =
                summary.feeStatus === "estimated"
                  ? [summary.feeRateSummary, summary.feeTierLabel].filter(Boolean).join(" · ")
                  : summary.feeUnavailableReason ||
                    "No verified fee schedule is available for this marketplace.";
              return (
                <div
                  key={summary.connectionId}
                  className="flex flex-col gap-2.5 rounded-lg border p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{summary.providerName}</p>
                      <p className="truncate text-[11px] text-muted-foreground">{summary.label}</p>
                    </div>
                    <Badge
                      variant={summary.status === "connected" ? "default" : "secondary"}
                      className="shrink-0 text-[10px]"
                    >
                      {connectionStatusLabel(summary.status)}
                    </Badge>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <Stat
                      label="Estimated market ref"
                      value={formatCurrency(summary.referencePrice)}
                      hint={
                        summary.pricedItems > 0
                          ? `Avg of ${summary.pricedItems} in-stock item${summary.pricedItems === 1 ? "" : "s"}`
                          : "No estimated market prices yet"
                      }
                      tone={summary.referencePrice === null ? "muted" : undefined}
                    />
                    <Stat
                      label="Cost basis"
                      value={formatCurrency(summary.costBasis)}
                      hint={
                        summary.costedItems > 0
                          ? `Avg cost of ${summary.costedItems} in-stock item${summary.costedItems === 1 ? "" : "s"}`
                          : "Add acquisition costs to see profit margins"
                      }
                      tone={summary.costBasis === null ? "muted" : undefined}
                    />
                    <Stat
                      label="Estimated fees"
                      value={
                        summary.feeStatus === "estimated" && summary.estimatedFees !== null
                          ? `${formatCurrency(summary.estimatedFees)} (${formatPct(summary.effectiveFeeRatePct)})`
                          : "Unavailable"
                      }
                      hint={
                        summary.feeStatus === "estimated" && summary.referencePrice !== null
                          ? `At ${formatCurrency(summary.referencePrice)} ref · ${feeHint}`
                          : summary.feeStatus === "estimated"
                            ? feeHint
                            : feeHint
                      }
                      tone={summary.feeStatus === "estimated" ? undefined : "muted"}
                    />
                    <Stat
                      label="Est. profit at ref"
                      value={
                        summary.estimatedProfit !== null
                          ? `${formatCurrency(summary.estimatedProfit)} (${formatPct(summary.estimatedMarginPct)})`
                          : "—"
                      }
                      hint={
                        summary.estimatedProfit !== null
                          ? "After estimated fees and cost basis"
                          : "Needs cost basis, market ref, and fee estimate"
                      }
                      tone={
                        summary.estimatedProfit === null
                          ? "muted"
                          : summary.estimatedProfit < 0
                            ? "negative"
                            : undefined
                      }
                    />
                  </div>

                  <div className="rounded-md border px-2.5 py-2 text-[11px]">
                    {rule ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate font-medium">{rule.name}</p>
                          <Badge
                            variant={rule.mode === "automatic" ? "default" : "secondary"}
                            className="shrink-0 text-[10px]"
                          >
                            {rule.mode === "automatic" ? "Automatic" : "Manual approval"}
                          </Badge>
                        </div>
                        <p className="mt-0.5 text-muted-foreground">
                          {REPRICING_STRATEGY_LABELS[rule.strategy] ?? rule.strategy} ·{" "}
                          {repricingStrategySummary(rule)}
                        </p>
                        <p className="mt-0.5 text-muted-foreground">
                          Price floor:{" "}
                          <span className="font-medium text-foreground">
                            {rule.min_price !== null && rule.min_price !== undefined
                              ? formatCurrency(Number(rule.min_price))
                              : "Not set"}
                          </span>
                          {!rule.connection_id && !rule.marketplace ? " · Applies to all marketplaces" : ""}
                        </p>
                      </>
                    ) : (
                      <p className="text-muted-foreground">
                        No pricing rule set for this marketplace. Add one to set a price floor
                        and pricing strategy.
                      </p>
                    )}
                  </div>

                  <div className="mt-auto flex gap-2">
                    {rule ? (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          className="flex-1"
                          disabled={busy}
                          onClick={() => onOpenRule(rule, null)}
                        >
                          <Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit rule
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() =>
                            onOpenRule(null, {
                              marketplace: summary.provider,
                              connection_id: summary.connectionId,
                            })
                          }
                        >
                          <Plus className="mr-1 h-3.5 w-3.5" /> New
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        className="flex-1"
                        disabled={busy}
                        onClick={() =>
                          onOpenRule(null, {
                            marketplace: summary.provider,
                            connection_id: summary.connectionId,
                          })
                        }
                      >
                        <Plus className="mr-1.5 h-3.5 w-3.5" /> Set pricing rule
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
