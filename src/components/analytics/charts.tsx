"use client";

import { useMemo, useState } from "react";
import type { RevenueTrendPoint } from "@/lib/analytics/reports";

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

export function RevenueTrendChart({
  data,
  currency,
}: {
  data: RevenueTrendPoint[];
  currency: string;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const width = 680;
  const height = 230;
  const pad = { top: 16, right: 18, bottom: 34, left: 58 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const { points, ticks } = useMemo(() => {
    const max = Math.max(1, ...data.map((d) => d.revenue));
    const roundedMax = Math.ceil(max / 4) * 4;
    const step = data.length > 1 ? plotW / (data.length - 1) : 0;
    const pts = data.map((d, i) => {
      const x = data.length === 1 ? pad.left + plotW / 2 : pad.left + i * step;
      const y = pad.top + plotH - (d.revenue / roundedMax) * plotH;
      return { x, y, ...d, index: i };
    });
    const tickValues = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
      value: roundedMax * ratio,
      y: pad.top + plotH - ratio * plotH,
    }));
    return { points: pts, ticks: tickValues, step };
  }, [data, plotW, plotH, pad.left, pad.top]);

  if (data.length === 0) return null;

  const linePath = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`)
    .join(" ");
  const areaPath = `${linePath} L ${points[points.length - 1].x} ${pad.top + plotH} L ${points[0].x} ${pad.top + plotH} Z`;
  const active = activeIndex !== null ? points[activeIndex] : null;
  const xStep = data.length > 1 ? plotW / (data.length - 1) : plotW;

  function handlePointer(clientX: number, rect: DOMRect) {
    const relative = ((clientX - rect.left) / rect.width) * width;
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

  return (
    <div className="relative w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full touch-pan-y select-none"
        role="img"
        aria-label={`Revenue trend chart across ${data.length} month(s)`}
        onPointerMove={(e) => handlePointer(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerLeave={() => setActiveIndex(null)}
      >
        <defs>
          <linearGradient id="revenueArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity="0.22" />
            <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity="0" />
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
              {compactMoney(tick.value, currency)}
            </text>
          </g>
        ))}
        {points.length > 1 ? (
          <>
            <path d={areaPath} fill="url(#revenueArea)" />
            <path
              d={linePath}
              fill="none"
              stroke="hsl(var(--primary))"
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
            stroke="hsl(var(--primary) / 0.3)"
            strokeWidth="2"
          />
        )}
        {points.map((p) => (
          <g key={p.key}>
            <circle
              cx={p.x}
              cy={p.y}
              r={activeIndex === p.index ? 5 : 3}
              fill="hsl(var(--background))"
              stroke="hsl(var(--primary))"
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
        {active && (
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
            top: `${Math.max(12, activeTopPct - 2)}%`,
          }}
        >
          <p className="font-semibold">{active.label}</p>
          <p className="tabular-nums">{formatChartMoney(active.revenue, currency)}</p>
          <p className="text-muted-foreground">
            {active.orders} order{active.orders === 1 ? "" : "s"}
          </p>
        </div>
      )}
    </div>
  );
}

export interface BarDatum {
  key: string;
  label: string;
  value: number;
  units?: number;
  hint?: string;
}

export function HorizontalBarChart({
  data,
  currency,
  colorClass = "bg-primary",
  maxItems = 8,
}: {
  data: BarDatum[];
  currency: string;
  colorClass?: string;
  maxItems?: number;
}) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const rows = data.slice(0, maxItems);
  const maxValue = Math.max(0, ...rows.map((r) => r.value));
  const maxUnits = Math.max(1, ...rows.map((r) => r.units ?? 0));
  if (rows.length === 0) return null;

  return (
    <div className="space-y-2.5">
      {rows.map((row) => {
        const widthPct =
          maxValue > 0
            ? Math.max(2, Math.round((row.value / maxValue) * 100))
            : Math.max(2, Math.round(((row.units ?? 0) / maxUnits) * 100));
        const isActive = activeKey === row.key;
        return (
          <div
            key={row.key}
            className="group relative space-y-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            tabIndex={0}
            onMouseEnter={() => setActiveKey(row.key)}
            onMouseLeave={() => setActiveKey(null)}
            onFocus={() => setActiveKey(row.key)}
            onBlur={() => setActiveKey(null)}
            aria-label={`${row.label}: ${formatChartMoney(row.value, currency)}${row.units !== undefined ? `, ${row.units} units` : ""}`}
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-medium">{row.label}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {formatChartMoney(row.value, currency)}
                {row.units !== undefined && (
                  <span className="ml-1.5 text-[10px]">
                    · {row.units.toLocaleString()}u
                  </span>
                )}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full rounded-full transition-all duration-200 ${colorClass} ${isActive ? "opacity-100" : "opacity-85"}`}
                style={{ width: `${widthPct}%` }}
              />
            </div>
            {isActive && (
              <div className="pointer-events-none absolute right-0 -top-1 z-20 translate-y-[-100%] whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-[10px] text-popover-foreground shadow-md">
                <span className="font-semibold">{row.label}</span>
                {" · "}
                {formatChartMoney(row.value, currency)}
                {row.units !== undefined && ` · ${row.units.toLocaleString()} units`}
                {row.hint ? ` · ${row.hint}` : ""}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
