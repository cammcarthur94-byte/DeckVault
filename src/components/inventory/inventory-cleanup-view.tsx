"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Copy,
  MapPin,
  Store,
  Wrench,
} from "lucide-react";
import type {
  CleanupCategoryId,
  InventoryCleanupReport,
} from "@/lib/inventory/cleanup";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const CATEGORY_IDS: CleanupCategoryId[] = [
  "duplicates",
  "missing_details",
  "unassigned_locations",
  "marketplace_conflicts",
  "missing_costs",
];

function isCategoryId(value: string | null | undefined): value is CleanupCategoryId {
  return Boolean(value) && CATEGORY_IDS.includes(value as CleanupCategoryId);
}

function categoryIcon(id: CleanupCategoryId) {
  switch (id) {
    case "duplicates":
      return Copy;
    case "missing_details":
      return AlertTriangle;
    case "unassigned_locations":
      return MapPin;
    case "marketplace_conflicts":
      return Store;
    case "missing_costs":
      return Wrench;
  }
}

function formatMoney(value: number | null, currency?: string | null): string {
  if (value === null) return "—";
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: (currency || "USD").toUpperCase(),
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${(currency || "USD").toUpperCase()} ${value.toFixed(2)}`;
  }
}

interface InventoryCleanupViewProps {
  report: InventoryCleanupReport;
  initialCategory?: string | null;
}

export function InventoryCleanupView({
  report,
  initialCategory,
}: InventoryCleanupViewProps) {
  const initial: CleanupCategoryId = isCategoryId(initialCategory)
    ? initialCategory
    : "duplicates";
  const [activeCategory, setActiveCategory] =
    useState<CleanupCategoryId>(initial);

  const activeSummary = useMemo(
    () =>
      report.categories.find((category) => category.id === activeCategory) ??
      report.categories[0],
    [report.categories, activeCategory]
  );
  const rows = report.affected[activeCategory] ?? [];
  const totalIssues = report.categories.reduce(
    (sum, category) => sum + category.count,
    0
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-8 -ml-2"
          nativeButton={false}
          render={<Link href="/inventory" />}
        >
          <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
          Back to Inventory
        </Button>
        <p className="text-xs text-muted-foreground">
          {totalIssues === 0
            ? "No cleanup items found."
            : `${totalIssues.toLocaleString()} cleanup item${totalIssues === 1 ? "" : "s"} across ${report.categories.length} categories.`}{" "}
          Nothing is changed automatically.
        </p>
      </div>

      {totalIssues === 0 ? (
        <Card className="shadow-xs">
          <CardContent className="p-10 text-center">
            <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-600" />
            <p className="mt-2.5 text-sm font-semibold">Inventory is clean</p>
            <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
              No duplicate groups, missing details, unassigned locations,
              marketplace conflicts, or missing costs were found.
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="mt-4"
              nativeButton={false}
              render={<Link href="/inventory" />}
            >
              Return to Inventory
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <section
            aria-label="Cleanup categories"
            className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-5"
          >
            {report.categories.map((category) => {
              const Icon = categoryIcon(category.id);
              const active = category.id === activeCategory;
              return (
                <button
                  key={category.id}
                  type="button"
                  onClick={() => setActiveCategory(category.id)}
                  aria-pressed={active}
                  className={cn(
                    "rounded-lg border bg-card p-3 text-left shadow-xs transition-colors hover:border-primary/35 hover:bg-accent/40",
                    active && "border-primary/60 bg-primary/[0.04] ring-1 ring-primary/20"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-xs font-semibold">
                      <Icon
                        className={cn(
                          "h-3.5 w-3.5",
                          category.count > 0 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"
                        )}
                      />
                      {category.label}
                    </span>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums",
                        category.count > 0
                          ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                          : "bg-muted text-muted-foreground"
                      )}
                    >
                      {category.count.toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">
                    {category.description}
                  </p>
                </button>
              );
            })}
          </section>

          {activeSummary && (
            <Card className="shadow-xs">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
                <div>
                  <h2 className="text-sm font-semibold">{activeSummary.label}</h2>
                  <p className="text-xs text-muted-foreground">
                    {activeSummary.description}{" "}
                    {activeSummary.count.toLocaleString()} {activeSummary.unit}
                    {activeSummary.count === 1 ? "" : "s"}.
                  </p>
                </div>
                {activeCategory === "duplicates" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8"
                    nativeButton={false}
                    render={<Link href="/inventory/duplicates" />}
                  >
                    <Copy className="mr-1.5 h-3.5 w-3.5" />
                    Review Duplicates
                    <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                  </Button>
                )}
                {activeCategory === "marketplace_conflicts" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8"
                    nativeButton={false}
                    render={<Link href="/listings" />}
                  >
                    <Store className="mr-1.5 h-3.5 w-3.5" />
                    Open Listings
                    <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                  </Button>
                )}
              </CardHeader>
              <CardContent className="pt-0">
                {rows.length === 0 ? (
                  <div className="rounded-lg border border-dashed p-8 text-center text-xs text-muted-foreground">
                    Nothing to clean up in this category.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {rows.map((row) => (
                      <div key={row.itemId} className="rounded-lg border p-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold">{row.cardName}</p>
                            <p className="text-xs text-muted-foreground">
                              {[
                                row.setName,
                                row.cardNumber ? `#${row.cardNumber}` : null,
                              ]
                                .filter(Boolean)
                                .join(" · ") || "No set or collector number"}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                              <span className="font-mono">{row.sku}</span>
                              <span>Qty {row.quantity}</span>
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="h-3 w-3" />
                                {row.location}
                              </span>
                              <span>
                                Cost {formatMoney(row.acquisitionCost, row.currency)}
                              </span>
                            </div>
                          </div>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            nativeButton={false}
                            render={
                              <Link
                                href={`/inventory?q=${encodeURIComponent(row.sku)}`}
                              />
                            }
                          >
                            Open in Inventory
                          </Button>
                        </div>
                        <ul className="mt-2 space-y-1">
                          {row.reasons.map((reason) => (
                            <li
                              key={reason}
                              className="flex items-start gap-1.5 text-xs text-amber-800 dark:text-amber-300"
                            >
                              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                              <span>{reason}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
