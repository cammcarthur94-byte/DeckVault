"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, BarChart3, TrendingUp } from "lucide-react";
import type { DashboardPerformance } from "@/lib/dashboard/overview";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface PerformanceSectionProps {
  performance: DashboardPerformance;
  currency: string;
  rangeLabel: string;
  loading?: boolean;
}

function formatMoney(value: number | null, currency: string): string {
  if (value === null) return "—";
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

export function PerformanceSection({
  performance,
  currency,
  rangeLabel,
  loading = false,
}: PerformanceSectionProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const series = performance.series;
  // Without sales a revenue chart adds no insight. Show a compact message
  // instead and keep the listing count visible.
  const showChart = performance.hasSales && series.length > 0;
  const maxVal = Math.max(1, ...series.map((p) => p.revenue));

  const width = 560;
  const height = 132;
  const padX = 12;
  const padTop = 12;
  const padBottom = 20;
  const plotW = width - padX * 2;
  const plotH = height - padTop - padBottom;

  const points = showChart
    ? series.map((p, idx) => {
        const x =
          series.length <= 1
            ? padX + plotW / 2
            : padX + (idx / (series.length - 1)) * plotW;
        const y = padTop + plotH - (p.revenue / maxVal) * plotH;
        return { x, y, point: p };
      })
    : [];

  const linePath = points
    .map((pt, idx) => `${idx === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(" ");
  const areaPath =
    points.length > 0
      ? `${linePath} L${points[points.length - 1].x.toFixed(1)},${(padTop + plotH).toFixed(1)} L${points[0].x.toFixed(1)},${(padTop + plotH).toFixed(1)} Z`
      : "";
  const pointsWithRevenue = points.filter((pt) => pt.point.revenue > 0);
  const hovered =
    hoveredIdx !== null && points[hoveredIdx] ? points[hoveredIdx] : null;

  const firstLabel = series[0]?.label ?? "";
  const midLabel = series[Math.floor(series.length / 2)]?.label ?? "";
  const lastLabel = series[series.length - 1]?.label ?? "";

  return (
    <Card className="shadow-xs gap-3 py-3">
      <CardHeader className="flex flex-row items-center justify-between gap-2 px-3 pb-0">
        <div className="min-w-0">
          <CardTitle className="text-sm font-semibold">
            Business Performance
          </CardTitle>
          <CardDescription className="text-xs">
            {rangeLabel} ·{" "}
            {performance.hasSales
              ? `Revenue in ${currency}`
              : "Sales and listing activity"}
          </CardDescription>
        </div>
        <Link
          href="/reports"
          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-primary hover:underline"
        >
          Full Analytics
          <ArrowRight className="h-3 w-3" />
        </Link>
      </CardHeader>

      <CardContent className="space-y-2.5 px-3 pt-0">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-md border bg-muted/20 px-2.5 py-1.5">
            <p className="text-[10px] text-muted-foreground">Revenue</p>
            <p className="text-sm font-semibold tabular-nums">
              {formatMoney(performance.revenue, currency)}
            </p>
          </div>
          <div className="rounded-md border bg-muted/20 px-2.5 py-1.5">
            <p className="text-[10px] text-muted-foreground">
              Orders Completed
            </p>
            <p className="text-sm font-semibold tabular-nums">
              {performance.completedOrders.toLocaleString()}
            </p>
          </div>
          <div className="rounded-md border bg-muted/20 px-2.5 py-1.5">
            <p className="text-[10px] text-muted-foreground">Cards Listed</p>
            <p className="text-sm font-semibold tabular-nums">
              {performance.cardsListed.toLocaleString()}
            </p>
          </div>
          <div className="rounded-md border bg-muted/20 px-2.5 py-1.5">
            <p className="text-[10px] text-muted-foreground">Avg. Sale Price</p>
            <p className="text-sm font-semibold tabular-nums">
              {formatMoney(performance.averageSellingPrice, currency)}
            </p>
          </div>
        </div>

        {loading ? (
          <div className="h-[120px] w-full animate-pulse rounded-lg bg-muted/50" />
        ) : !showChart ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed bg-muted/15 px-3 py-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted">
                <BarChart3 className="h-3.5 w-3.5 text-muted-foreground" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-medium">
                  No sales in {rangeLabel.toLowerCase()}
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {performance.cardsListed > 0
                    ? `${performance.cardsListed} active listing${performance.cardsListed === 1 ? "" : "s"} published in this period. Revenue appears after orders sync.`
                    : "Revenue and order trends appear after orders sync or are recorded."}
                </p>
              </div>
            </div>
            <Button
              size="xs"
              variant="outline"
              nativeButton={false}
              render={<Link href="/orders" />}
            >
              View Orders
            </Button>
          </div>
        ) : (
          <div className="relative rounded-lg border bg-background/60 p-2">
            <div className="mb-1 flex items-center justify-between px-1 text-[11px]">
              <span className="inline-flex items-center gap-1 font-medium text-muted-foreground">
                <TrendingUp className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                Daily Revenue
              </span>
              {hovered ? (
                <span className="font-medium text-foreground tabular-nums">
                  {hovered.point.label}:{" "}
                  {`${formatMoney(hovered.point.revenue, currency)} (${hovered.point.orders} order${hovered.point.orders === 1 ? "" : "s"})`}
                </span>
              ) : (
                <span className="text-[10px] text-muted-foreground">
                  Hover chart to inspect daily totals
                </span>
              )}
            </div>

            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="h-[124px] w-full overflow-visible"
              role="img"
              aria-label={`Revenue trend over ${rangeLabel}`}
              onMouseLeave={() => setHoveredIdx(null)}
            >
              <defs>
                <linearGradient id="dashPerfFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10b981" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#10b981" stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {[0, 0.5, 1].map((ratio) => {
                const y = padTop + plotH * ratio;
                return (
                  <line
                    key={ratio}
                    x1={padX}
                    x2={width - padX}
                    y1={y}
                    y2={y}
                    className="stroke-border/60"
                    strokeDasharray={ratio === 1 ? undefined : "3 3"}
                    strokeWidth="1"
                  />
                );
              })}

              {areaPath && <path d={areaPath} fill="url(#dashPerfFill)" />}
              {linePath && (
                <path
                  d={linePath}
                  fill="none"
                  stroke="#10b981"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {points.map((pt, idx) => (
                <g key={pt.point.dateKey}>
                  <rect
                    x={pt.x - Math.max(4, plotW / Math.max(points.length, 1) / 2)}
                    y={padTop}
                    width={Math.max(8, plotW / Math.max(points.length, 1))}
                    height={plotH}
                    fill="transparent"
                    onMouseEnter={() => setHoveredIdx(idx)}
                  />
                  {(hoveredIdx === idx || (pt.point.revenue > 0 && pointsWithRevenue.length <= 14)) && (
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={hoveredIdx === idx ? 4 : 2.5}
                      className={cn("fill-emerald-500 stroke-background")}
                      strokeWidth="1.5"
                    />
                  )}
                </g>
              ))}

              <text x={padX} y={height - 4} className="fill-muted-foreground text-[10px]">
                {firstLabel}
              </text>
              {series.length > 2 && (
                <text
                  x={width / 2}
                  y={height - 4}
                  textAnchor="middle"
                  className="fill-muted-foreground text-[10px]"
                >
                  {midLabel}
                </text>
              )}
              {series.length > 1 && (
                <text
                  x={width - padX}
                  y={height - 4}
                  textAnchor="end"
                  className="fill-muted-foreground text-[10px]"
                >
                  {lastLabel}
                </text>
              )}
            </svg>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
