"use client";

import { useId, useMemo, useState } from "react";
import {
  BarChart3,
  BarChartHorizontal,
  Check,
  Download,
  LayoutGrid,
  LineChart,
  Pencil,
  PieChart,
  RotateCcw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { RevenueTrendPoint } from "@/lib/analytics/reports";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export function formatChartMoney(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

function compactMoney(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(value);
  } catch {
    return `${currency} ${Math.round(value)}`;
  }
}

export type BreakdownChartType = "donut" | "column" | "bar" | "treemap";
export type TrendChartType = "area" | "line" | "column";
export type ChartMetric = "value" | "units";
export type ChartSort = "desc" | "asc" | "alpha";
export type PaletteKey = "multi" | "ocean" | "emerald" | "violet" | "sunset";

export interface ChartConfig {
  title: string;
  chartType: BreakdownChartType;
  metric: ChartMetric;
  sort: ChartSort;
  maxItems: number;
  palette: PaletteKey;
}

export interface BarDatum {
  key: string;
  label: string;
  value: number;
  units?: number;
  hint?: string;
}

const PALETTES: Record<PaletteKey, readonly string[]> = {
  multi: [
    "#3b82f6", // blue
    "#10b981", // emerald
    "#8b5cf6", // violet
    "#f59e0b", // amber
    "#ec4899", // pink
    "#06b6d4", // cyan
    "#f97316", // orange
    "#6366f1", // indigo
  ],
  ocean: [
    "#0284c7",
    "#0ea5e9",
    "#38bdf8",
    "#06b6d4",
    "#2563eb",
    "#60a5fa",
    "#0369a1",
    "#7dd3fc",
  ],
  emerald: [
    "#059669",
    "#10b981",
    "#34d399",
    "#14b8a6",
    "#22c55e",
    "#4ade80",
    "#047857",
    "#6ee7b7",
  ],
  violet: [
    "#7c3aed",
    "#8b5cf6",
    "#a78bfa",
    "#6366f1",
    "#c084fc",
    "#a855f7",
    "#4f46e5",
    "#d8b4fe",
  ],
  sunset: [
    "#ea580c",
    "#f97316",
    "#f59e0b",
    "#ec4899",
    "#e11d48",
    "#fb7185",
    "#fbbf24",
    "#fb923c",
  ],
};

function getColor(palette: PaletteKey, idx: number): string {
  const arr = PALETTES[palette] ?? PALETTES.multi;
  return arr[idx % arr.length];
}

function metricAmount(d: BarDatum, metric: ChartMetric): number {
  return metric === "units" ? (d.units ?? 0) : d.value;
}

function formatMetricAmount(
  amount: number,
  metric: ChartMetric,
  currency: string
): string {
  return metric === "units"
    ? `${amount.toLocaleString()} unit${amount === 1 ? "" : "s"}`
    : formatChartMoney(amount, currency);
}

function compactMetricAmount(
  amount: number,
  metric: ChartMetric,
  currency: string
): string {
  if (metric === "units") {
    return amount >= 1000 ? `${(amount / 1000).toFixed(1)}k` : `${amount}`;
  }
  return compactMoney(amount, currency);
}

// ============================================================================
// 1. REVENUE TREND CHART (Area / Line / Vertical Columns + Revenue vs Orders)
// ============================================================================
export function RevenueTrendChart({
  data,
  currency,
  chartType = "area",
  metric = "revenue",
}: {
  data: RevenueTrendPoint[];
  currency: string;
  chartType?: TrendChartType;
  metric?: "revenue" | "orders";
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const gradientId = `revenueAreaGrad-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const width = 680;
  const height = 235;
  const pad = { top: 18, right: 20, bottom: 34, left: 60 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const { points, ticks, roundedMax } = useMemo(() => {
    const vals = data.map((d) => (metric === "orders" ? d.orders : d.revenue));
    const max = Math.max(1, ...vals);
    const rMax = Math.ceil(max / 4) * 4;
    const step = data.length > 1 ? plotW / (data.length - 1) : 0;
    const barSlot = data.length > 0 ? plotW / data.length : plotW;
    const pts = data.map((d, i) => {
      const val = metric === "orders" ? d.orders : d.revenue;
      const x =
        chartType === "column"
          ? pad.left + barSlot * i + barSlot / 2
          : data.length === 1
            ? pad.left + plotW / 2
            : pad.left + i * step;
      const y = pad.top + plotH - (val / rMax) * plotH;
      return { x, y, val, ...d, index: i, barSlot };
    });
    const tickValues = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
      value: rMax * ratio,
      y: pad.top + plotH - ratio * plotH,
    }));
    return { points: pts, ticks: tickValues, roundedMax: rMax };
  }, [data, plotW, plotH, pad.left, pad.top, chartType, metric]);

  if (data.length === 0) return null;

  const linePath = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`)
    .join(" ");
  const areaPath = `${linePath} L ${points[points.length - 1].x} ${pad.top + plotH} L ${points[0].x} ${pad.top + plotH} Z`;
  const active = activeIndex !== null ? points[activeIndex] : null;
  const xStep = data.length > 1 ? plotW / (data.length - 1) : plotW;

  function handlePointer(clientX: number, rect: DOMRect) {
    const relative = ((clientX - rect.left) / rect.width) * width;
    if (chartType === "column") {
      const barSlot = plotW / Math.max(1, data.length);
      const idx = Math.max(
        0,
        Math.min(data.length - 1, Math.floor((relative - pad.left) / barSlot))
      );
      setActiveIndex(idx);
      return;
    }
    const idx =
      data.length === 1
        ? 0
        : Math.max(
            0,
            Math.min(data.length - 1, Math.round((relative - pad.left) / xStep))
          );
    setActiveIndex(idx);
  }

  const activeLeftPct = active ? (active.x / width) * 100 : 0;
  const activeTopPct = active ? (active.y / height) * 100 : 0;
  const accentColor = metric === "orders" ? "#10b981" : "#3b82f6";

  return (
    <div className="relative w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full touch-pan-y select-none"
        role="img"
        aria-label={`${metric === "orders" ? "Orders" : "Revenue"} trend chart across ${data.length} month(s)`}
        onPointerMove={(e) =>
          handlePointer(e.clientX, e.currentTarget.getBoundingClientRect())
        }
        onPointerLeave={() => setActiveIndex(null)}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={accentColor} stopOpacity="0.28" />
            <stop offset="100%" stopColor={accentColor} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {ticks.map((tick) => (
          <g key={tick.value}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={tick.y}
              y2={tick.y}
              stroke="currentColor"
              className="text-border"
              strokeDasharray="3 3"
            />
            <text
              x={pad.left - 8}
              y={tick.y + 3}
              textAnchor="end"
              className="fill-muted-foreground text-[10px]"
            >
              {metric === "orders"
                ? Math.round(tick.value).toLocaleString()
                : compactMoney(tick.value, currency)}
            </text>
          </g>
        ))}

        {chartType === "column" ? (
          points.map((p) => {
            const barW = Math.min(44, Math.max(10, p.barSlot * 0.56));
            const barH = Math.max(2, (p.val / roundedMax) * plotH);
            const isAct = activeIndex === p.index;
            return (
              <g key={p.key}>
                <rect
                  x={p.x - barW / 2}
                  y={pad.top + plotH - barH}
                  width={barW}
                  height={barH}
                  rx={4}
                  fill={accentColor}
                  fillOpacity={isAct ? 1 : 0.82}
                  className="transition-all duration-150"
                />
                <text
                  x={p.x}
                  y={height - 10}
                  textAnchor="middle"
                  className="fill-muted-foreground text-[10px]"
                >
                  {data.length > 8 && p.index % 2 === 1 ? "" : p.label}
                </text>
              </g>
            );
          })
        ) : (
          <>
            {points.length > 1 ? (
              <>
                {chartType === "area" && (
                  <path d={areaPath} fill={`url(#${gradientId})`} />
                )}
                <path
                  d={linePath}
                  fill="none"
                  stroke={accentColor}
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </>
            ) : (
              <line
                x1={points[0].x}
                x2={points[0].x}
                y1={pad.top}
                y2={pad.top + plotH}
                stroke={accentColor}
                strokeOpacity="0.35"
                strokeWidth="2"
              />
            )}
            {points.map((p) => (
              <g key={p.key}>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={activeIndex === p.index ? 5.5 : 3.5}
                  fill="hsl(var(--background))"
                  stroke={accentColor}
                  strokeWidth="2.5"
                  className="transition-all duration-100"
                />
                <text
                  x={p.x}
                  y={height - 10}
                  textAnchor="middle"
                  className="fill-muted-foreground text-[10px]"
                >
                  {data.length > 8 && p.index % 2 === 1 ? "" : p.label}
                </text>
              </g>
            ))}
          </>
        )}

        {active && chartType !== "column" && (
          <line
            x1={active.x}
            x2={active.x}
            y1={pad.top}
            y2={pad.top + plotH}
            stroke="hsl(var(--foreground))"
            strokeOpacity="0.25"
            strokeDasharray="3 3"
          />
        )}
      </svg>
      {active && (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md border bg-popover px-2.5 py-1.5 text-[11px] text-popover-foreground shadow-md"
          style={{
            left: `${Math.min(86, Math.max(14, activeLeftPct))}%`,
            top: `${Math.max(14, activeTopPct - 2)}%`,
          }}
        >
          <p className="font-semibold">{active.label}</p>
          <p className="tabular-nums font-medium">
            {formatChartMoney(active.revenue, currency)}
          </p>
          <p className="text-muted-foreground">
            {active.orders} order{active.orders === 1 ? "" : "s"}
          </p>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 2. INTERACTIVE DONUT CHART (Interactive slices + Center KPI + Clickable Legend)
// ============================================================================
export function DonutChart({
  data,
  currency,
  metric = "value",
  palette = "multi",
  selectedKey,
  onSelectKey,
}: {
  data: BarDatum[];
  currency: string;
  metric?: ChartMetric;
  palette?: PaletteKey;
  selectedKey?: string | null;
  onSelectKey?: (datum: BarDatum) => void;
}) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const total = useMemo(
    () => data.reduce((sum, d) => sum + Math.max(0, metricAmount(d, metric)), 0),
    [data, metric]
  );

  const radius = 64;
  const strokeWidth = 22;
  const circumference = 2 * Math.PI * radius;

  const slices = useMemo(() => {
    const safeTotal = total > 0 ? total : 1;
    const result: Array<{
      datum: BarDatum;
      amount: number;
      pct: number;
      length: number;
      startOffset: number;
      color: string;
    }> = [];
    for (let idx = 0; idx < data.length; idx += 1) {
      const d = data[idx];
      const amount = Math.max(0, metricAmount(d, metric));
      const pct =
        total > 0 ? (amount / safeTotal) * 100 : 100 / Math.max(1, data.length);
      const length = (pct / 100) * circumference;
      const prev = result[result.length - 1];
      const startOffset = prev ? prev.startOffset + prev.length : 0;
      result.push({
        datum: d,
        amount,
        pct,
        length,
        startOffset,
        color: getColor(palette, idx),
      });
    }
    return result;
  }, [data, metric, total, circumference, palette]);

  const activeSlice =
    slices.find((s) => s.datum.key === (hoveredKey ?? selectedKey)) ?? null;

  if (data.length === 0) return null;

  return (
    <div className="grid gap-4 sm:grid-cols-12 items-center">
      <div className="sm:col-span-5 flex items-center justify-center">
        <div className="relative h-44 w-44">
          <svg viewBox="0 0 180 180" className="h-full w-full -rotate-90">
            <circle
              cx="90"
              cy="90"
              r={radius}
              fill="none"
              stroke="hsl(var(--muted))"
              strokeWidth={strokeWidth}
            />
            {slices.map((s) => {
              const isHighlighted =
                hoveredKey === s.datum.key || selectedKey === s.datum.key;
              const isDimmed =
                Boolean(hoveredKey || selectedKey) && !isHighlighted;
              return (
                <circle
                  key={s.datum.key}
                  cx="90"
                  cy="90"
                  r={radius}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={isHighlighted ? strokeWidth + 5 : strokeWidth}
                  strokeDasharray={`${Math.max(0, s.length - (slices.length > 1 ? 1.5 : 0))} ${circumference}`}
                  strokeDashoffset={-s.startOffset}
                  strokeLinecap="butt"
                  className="cursor-pointer transition-all duration-200"
                  style={{ opacity: isDimmed ? 0.35 : 1 }}
                  onMouseEnter={() => setHoveredKey(s.datum.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={() => onSelectKey?.(s.datum)}
                />
              );
            })}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-4">
            <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground truncate max-w-[100px]">
              {activeSlice ? activeSlice.datum.label : "Total"}
            </span>
            <span className="text-sm font-bold tabular-nums leading-tight mt-0.5">
              {activeSlice
                ? compactMetricAmount(activeSlice.amount, metric, currency)
                : compactMetricAmount(total, metric, currency)}
            </span>
            <span className="text-[10px] text-muted-foreground tabular-nums">
              {activeSlice
                ? `${activeSlice.pct.toFixed(1)}%`
                : `${data.length} segment${data.length === 1 ? "" : "s"}`}
            </span>
          </div>
        </div>
      </div>

      <div className="sm:col-span-7 space-y-1.5 max-h-48 overflow-y-auto pr-1">
        {slices.map((s) => {
          const isHighlighted =
            hoveredKey === s.datum.key || selectedKey === s.datum.key;
          return (
            <button
              key={s.datum.key}
              type="button"
              onMouseEnter={() => setHoveredKey(s.datum.key)}
              onMouseLeave={() => setHoveredKey(null)}
              onClick={() => onSelectKey?.(s.datum)}
              className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                isHighlighted ? "bg-muted" : "hover:bg-muted/50"
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <span
                  className="h-2.5 w-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: s.color }}
                />
                <span className="truncate font-medium">{s.datum.label}</span>
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                <span className="font-medium text-foreground">
                  {formatMetricAmount(s.amount, metric, currency)}
                </span>
                <span className="ml-1.5 text-[10px]">
                  ({s.pct.toFixed(0)}%)
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ============================================================================
// 3. VERTICAL COLUMN CHART (Gridlines + Hover Tooltips + Clickable Columns)
// ============================================================================
export function VerticalColumnChart({
  data,
  currency,
  metric = "value",
  palette = "multi",
  selectedKey,
  onSelectKey,
}: {
  data: BarDatum[];
  currency: string;
  metric?: ChartMetric;
  palette?: PaletteKey;
  selectedKey?: string | null;
  onSelectKey?: (datum: BarDatum) => void;
}) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const width = 520;
  const height = 220;
  const pad = { top: 22, right: 14, bottom: 42, left: 54 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const { bars, ticks } = useMemo(() => {
    const vals = data.map((d) => Math.max(0, metricAmount(d, metric)));
    const max = Math.max(1, ...vals);
    const rMax = metric === "units" ? Math.ceil(max / 4) * 4 : Math.ceil(max / 4) * 4;
    const slotW = plotW / Math.max(1, data.length);
    const barW = Math.min(46, Math.max(16, slotW * 0.56));
    const items = data.map((d, idx) => {
      const amount = Math.max(0, metricAmount(d, metric));
      const barH = Math.max(3, (amount / rMax) * plotH);
      const x = pad.left + slotW * idx + (slotW - barW) / 2;
      const y = pad.top + plotH - barH;
      return {
        datum: d,
        amount,
        x,
        y,
        cx: x + barW / 2,
        barW,
        barH,
        color: getColor(palette, idx),
      };
    });
    const tks = [0, 0.25, 0.5, 0.75, 1].map((r) => ({
      value: rMax * r,
      y: pad.top + plotH - r * plotH,
    }));
    return { bars: items, ticks: tks };
  }, [data, metric, palette, plotW, plotH, pad.left, pad.top]);

  const activeBar = bars.find((b) => b.datum.key === hoveredKey) ?? null;

  if (data.length === 0) return null;

  return (
    <div className="relative w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full select-none"
        role="img"
        aria-label="Vertical column chart"
      >
        {ticks.map((t) => (
          <g key={t.value}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={t.y}
              y2={t.y}
              stroke="currentColor"
              className="text-border"
              strokeDasharray="3 3"
            />
            <text
              x={pad.left - 8}
              y={t.y + 3}
              textAnchor="end"
              className="fill-muted-foreground text-[10px]"
            >
              {compactMetricAmount(t.value, metric, currency)}
            </text>
          </g>
        ))}

        {bars.map((b) => {
          const isHighlighted =
            hoveredKey === b.datum.key || selectedKey === b.datum.key;
          const isDimmed =
            Boolean(hoveredKey || selectedKey) && !isHighlighted;
          const shortLabel =
            b.datum.label.length > 13
              ? `${b.datum.label.slice(0, 12)}…`
              : b.datum.label;
          return (
            <g
              key={b.datum.key}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredKey(b.datum.key)}
              onMouseLeave={() => setHoveredKey(null)}
              onClick={() => onSelectKey?.(b.datum)}
            >
              <rect
                x={b.x}
                y={b.y}
                width={b.barW}
                height={b.barH}
                rx={5}
                fill={b.color}
                style={{ opacity: isDimmed ? 0.35 : 1 }}
                className="transition-all duration-150"
              />
              <text
                x={b.cx}
                y={b.y - 5}
                textAnchor="middle"
                className="fill-foreground text-[9.5px] font-medium tabular-nums"
              >
                {compactMetricAmount(b.amount, metric, currency)}
              </text>
              <text
                x={b.cx}
                y={height - 14}
                textAnchor="middle"
                className="fill-muted-foreground text-[9.5px]"
              >
                {shortLabel}
              </text>
            </g>
          );
        })}
      </svg>

      {activeBar && (
        <div
          className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full rounded-md border bg-popover px-2.5 py-1.5 text-[11px] text-popover-foreground shadow-md"
          style={{
            left: `${Math.min(82, Math.max(18, (activeBar.cx / width) * 100))}%`,
            top: `${Math.max(16, (activeBar.y / height) * 100)}%`,
          }}
        >
          <p className="font-semibold">{activeBar.datum.label}</p>
          <p className="tabular-nums">
            {formatChartMoney(activeBar.datum.value, currency)}
            {activeBar.datum.units !== undefined &&
              ` · ${activeBar.datum.units.toLocaleString()}u`}
          </p>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 4. PROPORTIONAL TREEMAP / BENTO BLOCKS (Great for Locations & Categories)
// ============================================================================
export function ProportionalTreemap({
  data,
  currency,
  metric = "value",
  palette = "multi",
  selectedKey,
  onSelectKey,
}: {
  data: BarDatum[];
  currency: string;
  metric?: ChartMetric;
  palette?: PaletteKey;
  selectedKey?: string | null;
  onSelectKey?: (datum: BarDatum) => void;
}) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const total = useMemo(
    () => data.reduce((sum, d) => sum + Math.max(0, metricAmount(d, metric)), 0),
    [data, metric]
  );

  if (data.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2 min-h-[168px] content-stretch">
      {data.map((d, idx) => {
        const amount = Math.max(0, metricAmount(d, metric));
        const pct = total > 0 ? (amount / total) * 100 : 100 / data.length;
        const flexGrow = Math.max(14, Math.round(pct));
        const color = getColor(palette, idx);
        const isHighlighted = hoveredKey === d.key || selectedKey === d.key;
        const isDimmed = Boolean(hoveredKey || selectedKey) && !isHighlighted;
        return (
          <button
            key={d.key}
            type="button"
            onMouseEnter={() => setHoveredKey(d.key)}
            onMouseLeave={() => setHoveredKey(null)}
            onClick={() => onSelectKey?.(d)}
            style={{
              flexGrow,
              flexBasis: data.length === 1 ? "100%" : `${Math.max(28, Math.min(100, pct))}%`,
              backgroundColor: color,
              opacity: isDimmed ? 0.45 : 1,
            }}
            className={`group relative flex min-h-[76px] flex-col justify-between rounded-lg p-3 text-left text-white shadow-xs transition-all duration-150 hover:scale-[1.01] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              isHighlighted ? "ring-2 ring-foreground/40" : ""
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <span className="text-xs font-semibold leading-snug line-clamp-2 drop-shadow-xs">
                {d.label}
              </span>
              <span className="rounded bg-black/25 px-1.5 py-0.5 text-[10px] font-medium tabular-nums shrink-0">
                {pct.toFixed(0)}%
              </span>
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-2 text-[11px]">
              <span className="font-bold tabular-nums drop-shadow-xs">
                {formatMetricAmount(amount, metric, currency)}
              </span>
              {d.units !== undefined && metric === "value" && (
                <span className="text-white/85 tabular-nums text-[10px]">
                  {d.units.toLocaleString()}u
                </span>
              )}
              {metric === "units" && (
                <span className="text-white/85 tabular-nums text-[10px]">
                  {formatChartMoney(d.value, currency)}
                </span>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}

// ============================================================================
// 5. HORIZONTAL BAR CHART (Enhanced with color palette, % share & click)
// ============================================================================
export function HorizontalBarChart({
  data,
  currency,
  colorClass,
  palette = "emerald",
  metric = "value",
  maxItems = 8,
  selectedKey,
  onSelectKey,
}: {
  data: BarDatum[];
  currency: string;
  colorClass?: string;
  palette?: PaletteKey;
  metric?: ChartMetric;
  maxItems?: number;
  selectedKey?: string | null;
  onSelectKey?: (datum: BarDatum) => void;
}) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const rows = data.slice(0, maxItems);
  const amounts = rows.map((r) => Math.max(0, metricAmount(r, metric)));
  const maxAmount = Math.max(0, ...amounts);
  const totalAmount = amounts.reduce((s, v) => s + v, 0);
  if (rows.length === 0) return null;

  return (
    <div className="space-y-2.5">
      {rows.map((row, idx) => {
        const amount = Math.max(0, metricAmount(row, metric));
        const widthPct =
          maxAmount > 0 ? Math.max(3, Math.round((amount / maxAmount) * 100)) : 3;
        const sharePct = totalAmount > 0 ? (amount / totalAmount) * 100 : 0;
        const isActive = activeKey === row.key || selectedKey === row.key;
        const fillHex = getColor(palette, idx);

        return (
          <div
            key={row.key}
            role="button"
            className={`group relative space-y-1 rounded-md px-1.5 py-1 -mx-1.5 cursor-pointer outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${
              isActive ? "bg-muted/70" : "hover:bg-muted/40"
            }`}
            tabIndex={0}
            onMouseEnter={() => setActiveKey(row.key)}
            onMouseLeave={() => setActiveKey(null)}
            onFocus={() => setActiveKey(row.key)}
            onBlur={() => setActiveKey(null)}
            onClick={() => onSelectKey?.(row)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelectKey?.(row);
              }
            }}
            aria-label={`${row.label}: ${formatChartMoney(row.value, currency)}${row.units !== undefined ? `, ${row.units} units` : ""}`}
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-medium">{row.label}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                <span className="font-medium text-foreground">
                  {formatMetricAmount(amount, metric, currency)}
                </span>
                {metric === "value" && row.units !== undefined && (
                  <span className="ml-1.5 text-[10px]">
                    · {row.units.toLocaleString()}u
                  </span>
                )}
                <span className="ml-1.5 text-[10px] opacity-75">
                  ({sharePct.toFixed(0)}%)
                </span>
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full rounded-full transition-all duration-200 ${colorClass ?? ""}`}
                style={{
                  width: `${widthPct}%`,
                  ...(colorClass ? {} : { backgroundColor: fillHex }),
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ============================================================================
// 6. INTERACTIVE EDITABLE CHART CARD WRAPPER
// ============================================================================
export function InteractiveChartCard({
  storageKey,
  defaultConfig,
  description,
  icon,
  data,
  currency,
  emptyState,
  activeFilterKey,
  onSelectDatum,
  filterHint,
}: {
  storageKey: string;
  defaultConfig: ChartConfig;
  description: string;
  icon?: React.ReactNode;
  data: BarDatum[];
  currency: string;
  emptyState: React.ReactNode;
  activeFilterKey?: string | null;
  onSelectDatum?: (datum: BarDatum) => void;
  filterHint?: string;
}) {
  const [config, setConfig] = useState<ChartConfig>(() => {
    if (typeof window === "undefined") return defaultConfig;
    try {
      const saved = window.localStorage.getItem(`deckledger.chart.${storageKey}`);
      if (!saved) return defaultConfig;
      return { ...defaultConfig, ...(JSON.parse(saved) as Partial<ChartConfig>) };
    } catch {
      return defaultConfig;
    }
  });

  const [editingOpen, setEditingOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(config.title);
  const [pinnedKey, setPinnedKey] = useState<string | null>(null);

  function updateConfig(patch: Partial<ChartConfig>) {
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(
          `deckledger.chart.${storageKey}`,
          JSON.stringify(next)
        );
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }

  function resetConfig() {
    setConfig(defaultConfig);
    setTitleDraft(defaultConfig.title);
    setPinnedKey(null);
    try {
      window.localStorage.removeItem(`deckledger.chart.${storageKey}`);
    } catch {
      // ignore
    }
  }

  const processedData = useMemo(() => {
    const copy = [...data];
    copy.sort((a, b) => {
      if (config.sort === "alpha") return a.label.localeCompare(b.label);
      const va = metricAmount(a, config.metric);
      const vb = metricAmount(b, config.metric);
      return config.sort === "asc" ? va - vb : vb - va;
    });
    return copy.slice(0, config.maxItems);
  }, [data, config.sort, config.metric, config.maxItems]);

  const totalMetric = useMemo(
    () =>
      processedData.reduce(
        (sum, d) => sum + Math.max(0, metricAmount(d, config.metric)),
        0
      ),
    [processedData, config.metric]
  );

  const selectedKey = activeFilterKey ?? pinnedKey;
  const pinnedDatum = processedData.find((d) => d.key === selectedKey) ?? null;

  function handleSelect(datum: BarDatum) {
    if (onSelectDatum) {
      onSelectDatum(datum);
    } else {
      setPinnedKey((prev) => (prev === datum.key ? null : datum.key));
    }
  }

  function exportCsv() {
    const header = "Label,Value,Currency,Units\n";
    const rows = processedData
      .map(
        (d) =>
          `"${d.label.replace(/"/g, '""')}",${d.value.toFixed(2)},${currency},${d.units ?? 0}`
      )
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${storageKey}-${config.metric}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const chartTypeButtons: Array<{
    type: BreakdownChartType;
    label: string;
    Icon: typeof PieChart;
  }> = [
    { type: "donut", label: "Donut", Icon: PieChart },
    { type: "column", label: "Column", Icon: BarChart3 },
    { type: "treemap", label: "Treemap", Icon: LayoutGrid },
    { type: "bar", label: "Bars", Icon: BarChartHorizontal },
  ];

  return (
    <Card className="shadow-xs flex flex-col">
      <CardHeader className="pb-2 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            {editingTitle ? (
              <form
                className="flex items-center gap-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  updateConfig({ title: titleDraft.trim() || defaultConfig.title });
                  setEditingTitle(false);
                }}
              >
                <Input
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  className="h-7 text-xs font-semibold"
                  autoFocus
                />
                <Button type="submit" size="icon-xs" variant="default" title="Save title">
                  <Check className="h-3 w-3" />
                </Button>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  onClick={() => {
                    setTitleDraft(config.title);
                    setEditingTitle(false);
                  }}
                >
                  <X className="h-3 w-3" />
                </Button>
              </form>
            ) : (
              <div className="flex items-center gap-1.5 group/title">
                {icon}
                <CardTitle className="text-sm font-semibold truncate">
                  {config.title}
                </CardTitle>
                <button
                  type="button"
                  onClick={() => {
                    setTitleDraft(config.title);
                    setEditingTitle(true);
                  }}
                  className="opacity-0 group-hover/title:opacity-100 focus:opacity-100 text-muted-foreground hover:text-foreground transition-opacity"
                  title="Rename chart"
                >
                  <Pencil className="h-3 w-3" />
                </button>
              </div>
            )}
            <CardDescription className="text-xs mt-0.5">
              {description}
            </CardDescription>
          </div>

          {/* Quick chart-type switcher & customize button */}
          <div className="flex items-center gap-1 shrink-0">
            <div className="inline-flex items-center rounded-md border bg-muted/40 p-0.5">
              {chartTypeButtons.map(({ type, label, Icon }) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => updateConfig({ chartType: type })}
                  title={`Switch to ${label} chart`}
                  className={`rounded p-1 transition-colors ${
                    config.chartType === type
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              ))}
            </div>
            <Button
              type="button"
              size="icon-xs"
              variant={editingOpen ? "secondary" : "ghost"}
              onClick={() => setEditingOpen((v) => !v)}
              title="Customize chart metric, sort, palette & limit"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {/* Inline Edit / Customize Bar */}
        {editingOpen && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-2.5 py-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              {/* Metric toggle */}
              <div className="inline-flex items-center rounded border bg-background p-0.5">
                <button
                  type="button"
                  onClick={() => updateConfig({ metric: "value" })}
                  className={`rounded px-2 py-0.5 font-medium transition-colors ${
                    config.metric === "value"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Value ({currency})
                </button>
                <button
                  type="button"
                  onClick={() => updateConfig({ metric: "units" })}
                  className={`rounded px-2 py-0.5 font-medium transition-colors ${
                    config.metric === "units"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Units
                </button>
              </div>

              {/* Sort toggle */}
              <select
                aria-label="Sort order"
                value={config.sort}
                onChange={(e) =>
                  updateConfig({ sort: e.target.value as ChartSort })
                }
                className="h-6 rounded border bg-background px-1.5 text-[11px]"
              >
                <option value="desc">Highest first</option>
                <option value="asc">Lowest first</option>
                <option value="alpha">A → Z</option>
              </select>

              {/* Top-N limit */}
              <select
                aria-label="Max items"
                value={config.maxItems}
                onChange={(e) =>
                  updateConfig({ maxItems: Number(e.target.value) })
                }
                className="h-6 rounded border bg-background px-1.5 text-[11px]"
              >
                <option value={5}>Top 5</option>
                <option value={8}>Top 8</option>
                <option value={25}>All</option>
              </select>

              {/* Color palette */}
              <div className="flex items-center gap-1" title="Color theme">
                {(Object.keys(PALETTES) as PaletteKey[]).map((pk) => (
                  <button
                    key={pk}
                    type="button"
                    onClick={() => updateConfig({ palette: pk })}
                    title={`${pk} palette`}
                    className={`h-4 w-4 rounded-full border transition-transform ${
                      config.palette === pk
                        ? "scale-110 ring-2 ring-ring ring-offset-1"
                        : "opacity-75 hover:opacity-100"
                    }`}
                    style={{ backgroundColor: PALETTES[pk][0] }}
                  />
                ))}
              </div>
            </div>

            <div className="flex items-center gap-1">
              {processedData.length > 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={exportCsv}
                  title="Export chart data to CSV"
                >
                  <Download className="mr-1 h-3 w-3" />
                  CSV
                </Button>
              )}
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={resetConfig}
                title="Reset chart customization"
              >
                <RotateCcw className="mr-1 h-3 w-3" />
                Reset
              </Button>
            </div>
          </div>
        )}
      </CardHeader>

      <CardContent className="pt-1 flex-1 flex flex-col justify-between gap-2">
        {processedData.length > 0 ? (
          <>
            {config.chartType === "donut" && (
              <DonutChart
                data={processedData}
                currency={currency}
                metric={config.metric}
                palette={config.palette}
                selectedKey={selectedKey}
                onSelectKey={handleSelect}
              />
            )}
            {config.chartType === "column" && (
              <VerticalColumnChart
                data={processedData}
                currency={currency}
                metric={config.metric}
                palette={config.palette}
                selectedKey={selectedKey}
                onSelectKey={handleSelect}
              />
            )}
            {config.chartType === "treemap" && (
              <ProportionalTreemap
                data={processedData}
                currency={currency}
                metric={config.metric}
                palette={config.palette}
                selectedKey={selectedKey}
                onSelectKey={handleSelect}
              />
            )}
            {config.chartType === "bar" && (
              <HorizontalBarChart
                data={processedData}
                currency={currency}
                metric={config.metric}
                palette={config.palette}
                maxItems={config.maxItems}
                selectedKey={selectedKey}
                onSelectKey={handleSelect}
              />
            )}

            {/* Selected slice/bar inspection pill */}
            {pinnedDatum ? (
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-2.5 py-1.5 text-[11px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{pinnedDatum.label}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {formatChartMoney(pinnedDatum.value, currency)}
                  </span>
                  {pinnedDatum.units !== undefined && (
                    <span className="tabular-nums text-muted-foreground">
                      · {pinnedDatum.units.toLocaleString()} unit
                      {pinnedDatum.units === 1 ? "" : "s"}
                    </span>
                  )}
                  {pinnedDatum.units && pinnedDatum.units > 0 && (
                    <span className="tabular-nums text-muted-foreground">
                      · Avg{" "}
                      {formatChartMoney(
                        pinnedDatum.value / pinnedDatum.units,
                        currency
                      )}
                      /u
                    </span>
                  )}
                  {totalMetric > 0 && (
                    <span className="rounded bg-background px-1.5 py-0.5 text-[10px] font-medium tabular-nums border">
                      {(
                        (Math.max(0, metricAmount(pinnedDatum, config.metric)) /
                          totalMetric) *
                        100
                      ).toFixed(1)}
                      % share
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleSelect(pinnedDatum)}
                  className="text-[10px] text-muted-foreground hover:text-foreground underline"
                >
                  Clear
                </button>
              </div>
            ) : filterHint ? (
              <p className="text-[10px] text-muted-foreground">{filterHint}</p>
            ) : null}
          </>
        ) : (
          emptyState
        )}
      </CardContent>
    </Card>
  );
}

export { LineChart };
