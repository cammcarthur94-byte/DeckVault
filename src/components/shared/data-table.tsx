"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Rows3,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type SortDirection = "asc" | "desc";
export type TableDensity = "comfortable" | "compact";

export interface TableColumnDef {
  id: string;
  label: string;
  locked?: boolean;
}

export interface TablePrefs {
  hiddenColumns: string[];
  density: TableDensity;
  pageSize: number;
  toggleColumn: (id: string) => void;
  setDensity: (density: TableDensity) => void;
  setPageSize: (size: number) => void;
  resetPrefs: () => void;
  isVisible: (id: string) => boolean;
}

interface TablePrefsOptions {
  defaultHidden?: string[];
  defaultDensity?: TableDensity;
  defaultPageSize?: number;
}

/**
 * Persists column visibility, row density, and page size per table in localStorage.
 */
export function useTablePrefs(
  storageKey: string,
  columns: TableColumnDef[],
  options: TablePrefsOptions = {}
): TablePrefs {
  const defaultHidden = options.defaultHidden ?? [];
  const defaultDensity = options.defaultDensity ?? "comfortable";
  const defaultPageSize = options.defaultPageSize ?? 25;

  const [hiddenColumns, setHiddenColumns] = useState<string[]>(defaultHidden);
  const [density, setDensityState] = useState<TableDensity>(defaultDensity);
  const [pageSize, setPageSizeState] = useState<number>(defaultPageSize);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const raw = window.localStorage.getItem(`deckledger-table:${storageKey}`);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<{
            hiddenColumns: string[];
            density: TableDensity;
            pageSize: number;
          }>;
          if (Array.isArray(parsed.hiddenColumns)) {
            setHiddenColumns(parsed.hiddenColumns);
          }
          if (parsed.density === "compact" || parsed.density === "comfortable") {
            setDensityState(parsed.density);
          }
          if (typeof parsed.pageSize === "number" && parsed.pageSize > 0) {
            setPageSizeState(parsed.pageSize);
          }
        }
      } catch {
        // Ignore unavailable or malformed storage.
      }
      setLoaded(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [storageKey]);

  useEffect(() => {
    if (!loaded) return;
    try {
      window.localStorage.setItem(
        `deckledger-table:${storageKey}`,
        JSON.stringify({ hiddenColumns, density, pageSize })
      );
    } catch {
      // Ignore unavailable storage.
    }
  }, [loaded, storageKey, hiddenColumns, density, pageSize]);

  const lockedIds = new Set(columns.filter((c) => c.locked).map((c) => c.id));
  const validIds = new Set(columns.map((c) => c.id));

  return {
    hiddenColumns: hiddenColumns.filter((id) => validIds.has(id) && !lockedIds.has(id)),
    density,
    pageSize,
    toggleColumn: (id) => {
      if (lockedIds.has(id)) return;
      setHiddenColumns((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
      );
    },
    setDensity: setDensityState,
    setPageSize: setPageSizeState,
    resetPrefs: () => {
      setHiddenColumns(defaultHidden);
      setDensityState(defaultDensity);
      setPageSizeState(defaultPageSize);
    },
    isVisible: (id) => !hiddenColumns.includes(id) && validIds.has(id),
  };
}

export function useSortableRows<T>(
  rows: T[],
  accessors: Record<string, (row: T) => string | number | null | undefined>,
  initial?: { key: string; direction?: SortDirection }
) {
  const [sortKey, setSortKey] = useState<string | null>(initial?.key ?? null);
  const [sortDirection, setSortDirection] = useState<SortDirection>(
    initial?.direction ?? "asc"
  );

  const toggleSort = (key: string) => {
    if (!accessors[key]) return;
    if (sortKey === key) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDirection("asc");
    }
  };

  const sortedRows = useMemo(() => {
    if (!sortKey || !accessors[sortKey]) return rows;
    const get = accessors[sortKey];
    const factor = sortDirection === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = get(a);
      const bv = get(b);
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === "number" && typeof bv === "number") {
        return (av - bv) * factor;
      }
      return String(av).localeCompare(String(bv), undefined, {
        numeric: true,
        sensitivity: "base",
      }) * factor;
    });
  }, [rows, sortKey, sortDirection, accessors]);

  return {
    sortedRows,
    sortKey,
    sortDirection,
    toggleSort,
    directionFor: (key: string): SortDirection | null =>
      sortKey === key ? sortDirection : null,
  };
}

export function SortableHeader({
  label,
  columnKey,
  sortKey,
  sortDirection,
  onSort,
  align = "left",
  className,
}: {
  label: string;
  columnKey: string;
  sortKey: string | null;
  sortDirection: SortDirection;
  onSort: (key: string) => void;
  align?: "left" | "right" | "center";
  className?: string;
}) {
  const active = sortKey === columnKey;
  const Icon = !active ? ArrowUpDown : sortDirection === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={
        active ? (sortDirection === "asc" ? "ascending" : "descending") : "none"
      }
      className={cn(
        "bg-muted/40 px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground",
        align === "right" && "text-right",
        align === "center" && "text-center",
        className
      )}
    >
      <button
        type="button"
        onClick={() => onSort(columnKey)}
        className={cn(
          "group inline-flex items-center gap-1 rounded-md transition-colors duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          align === "right" && "flex-row-reverse",
          active && "text-foreground"
        )}
      >
        <span>{label}</span>
        <Icon
          className={cn(
            "h-3 w-3 shrink-0 transition-opacity duration-150",
            active ? "opacity-100" : "opacity-40 group-hover:opacity-80"
          )}
        />
      </button>
    </th>
  );
}

export function TableColumnsMenu({
  columns,
  prefs,
}: {
  columns: TableColumnDef[];
  prefs: TablePrefs;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5 text-xs" />
        }
      >
        <Columns3 className="h-3.5 w-3.5" />
        Columns
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel>Visible columns</DropdownMenuLabel>
        {columns.map((col) => (
          <DropdownMenuCheckboxItem
            key={col.id}
            checked={prefs.isVisible(col.id)}
            disabled={col.locked}
            onCheckedChange={() => prefs.toggleColumn(col.id)}
          >
            {col.label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Row density</DropdownMenuLabel>
        <DropdownMenuItem
          onClick={() => prefs.setDensity("comfortable")}
          className="justify-between"
        >
          <span className="inline-flex items-center gap-1.5">
            <Rows3 className="h-3.5 w-3.5" /> Comfortable
          </span>
          {prefs.density === "comfortable" && <Check className="h-3.5 w-3.5" />}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => prefs.setDensity("compact")}
          className="justify-between"
        >
          <span className="inline-flex items-center gap-1.5">
            <Rows3 className="h-3.5 w-3.5" /> Compact
          </span>
          {prefs.density === "compact" && <Check className="h-3.5 w-3.5" />}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => prefs.resetPrefs()}>
          Reset table prefs
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TablePagination({
  page,
  pageCount,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 25, 50, 100],
}: {
  page: number;
  pageCount: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
}) {
  if (total <= 0) return null;
  const first = Math.min(total, (page - 1) * pageSize + 1);
  const last = Math.min(total, page * pageSize);
  return (
    <div className="flex flex-col gap-2 border-t px-3 py-2.5 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-2">
        <span className="tabular-nums">
          Showing {first}–{last} of {total}
        </span>
        {onPageSizeChange && (
          <label className="inline-flex items-center gap-1.5">
            <span>Rows</span>
            <select
              value={pageSize}
              onChange={(e) => {
                onPageChange(1);
                onPageSizeChange(Number(e.target.value));
              }}
              className="h-7 rounded-lg border border-input bg-transparent px-2 text-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50"
              aria-label="Rows per page"
            >
              {pageSizeOptions.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 px-2 text-xs"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft className="h-3.5 w-3.5" /> Prev
        </Button>
        <span className="px-1.5 tabular-nums">
          Page {page} of {Math.max(1, pageCount)}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 px-2 text-xs"
          disabled={page >= pageCount}
          onClick={() => onPageChange(page + 1)}
        >
          Next <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

export function ClearFiltersButton({
  onClick,
  show,
}: {
  onClick: () => void;
  show: boolean;
}) {
  if (!show) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-8 text-xs text-muted-foreground"
      onClick={onClick}
    >
      Clear filters
    </Button>
  );
}
