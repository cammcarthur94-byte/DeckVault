"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  RotateCcw,
  ScanLine,
  Search,
  X,
} from "lucide-react";
import type { ScanIssueRow } from "@/lib/scanning/issues";
import { formatScanTimestamp } from "@/lib/scanning/format";
import { PageHeader } from "@/components/shared/page-header";
import {
  ClearFiltersButton,
  SortableHeader,
  TableColumnsMenu,
  TablePagination,
  useSortableRows,
  useTablePrefs,
  type TableColumnDef,
} from "@/components/shared/data-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface ScanIssuesWorkspaceProps {
  rows: ScanIssueRow[];
  businessName: string;
}

const STATUS_ITEMS: Record<string, string> = {
  all: "All issues",
  needs_review: "Needs review",
  failed: "Failed",
};

function statusClass(status: ScanIssueRow["status"]): string {
  return status === "failed"
    ? "bg-destructive/15 text-destructive"
    : "bg-amber-500/15 text-amber-800 dark:text-amber-200";
}

const COLUMNS: TableColumnDef[] = [
  { id: "card", label: "Card", locked: true },
  { id: "issue", label: "Issue" },
  { id: "status", label: "Status" },
  { id: "session", label: "Session" },
  { id: "confidence", label: "Confidence" },
  { id: "scanned", label: "Scanned" },
];

const SORT_ACCESSORS: Record<
  string,
  (row: ScanIssueRow) => string | number | null | undefined
> = {
  card: (row) => row.cardName,
  issue: (row) => row.issueReason,
  status: (row) => row.statusLabel,
  session: (row) => row.sessionName,
  confidence: (row) => row.confidencePercent,
  scanned: (row) => new Date(row.createdAt).getTime(),
};

export function ScanIssuesWorkspace({
  rows,
  businessName,
}: ScanIssuesWorkspaceProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const prefs = useTablePrefs("scan-issues", COLUMNS, { defaultPageSize: 25 });
  const { density } = prefs;

  const counts = useMemo(
    () => ({
      needsReview: rows.filter((row) => row.status === "needs_review").length,
      failed: rows.filter((row) => row.status === "failed").length,
    }),
    [rows]
  );

  const hasFilters = search.trim() !== "" || statusFilter !== "all";

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (statusFilter !== "all" && row.status !== statusFilter) return false;
      if (!q) return true;
      return `${row.cardName} ${row.setName ?? ""} ${row.setNumber ?? ""} ${
        row.rarity ?? ""
      } ${row.issueReason} ${row.sessionName}`
        .toLowerCase()
        .includes(q);
    });
  }, [rows, search, statusFilter]);

  const { sortedRows, sortKey, sortDirection, toggleSort } =
    useSortableRows(filtered, SORT_ACCESSORS, { key: "scanned", direction: "desc" });
  const totalPages = Math.max(1, Math.ceil(sortedRows.length / prefs.pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = sortedRows.slice(
    (safePage - 1) * prefs.pageSize,
    safePage * prefs.pageSize
  );
  const padY = density === "compact" ? "py-1.5" : "py-2.5";
  const cellPad = `px-3 ${padY}`;

  function resetFilters() {
    setSearch("");
    setStatusFilter("all");
    setPage(1);
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Scan Issues"
        description={`${businessName} · Scanned cards that need review or failed. Open a card to fix it.`}
      />

      <Card className="shadow-xs">
        <CardContent className="space-y-3 p-3">
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative w-full lg:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search card, issue, or session..."
                aria-label="Search scan issues"
                className="h-9 pl-8 pr-7 text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setPage(1);
                  }}
                  aria-label="Clear scan issues search"
                  className="absolute right-2.5 top-2.5 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-200">
                Needs review {counts.needsReview}
              </span>
              <span className="rounded-full bg-destructive/15 px-2 py-0.5 text-[11px] font-medium text-destructive">
                Failed {counts.failed}
              </span>
              <Select
                items={STATUS_ITEMS}
                value={statusFilter}
                onValueChange={(v) => {
                  if (v) {
                    setStatusFilter(v);
                    setPage(1);
                  }
                }}
              >
                <SelectTrigger
                  className="h-9 w-[150px] text-xs"
                  aria-label="Filter by scan issue status"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(STATUS_ITEMS).map(([key, label]) => (
                    <SelectItem key={key} value={key}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <ClearFiltersButton onClick={resetFilters} show={hasFilters} />
              <TableColumnsMenu columns={COLUMNS} prefs={prefs} />
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Showing {filtered.length.toLocaleString()} of{" "}
            {rows.length.toLocaleString()} scanned card
            {rows.length === 1 ? "" : "s"} with an issue
            {hasFilters ? " matching your filters" : ""}.
          </p>
        </CardContent>
      </Card>

      {rows.length === 0 ? (
        <Card className="border-dashed shadow-none">
          <CardContent className="flex flex-col items-center gap-3 px-4 py-12 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold">No scanned cards need attention</p>
              <p className="max-w-md text-xs text-muted-foreground">
                Scanned cards that need review or that failed will appear here.
              </p>
            </div>
            <Button
              size="sm"
              className="h-8 text-xs"
              nativeButton={false}
              render={<Link href="/scanning" />}
            >
              <ScanLine className="mr-1.5 h-3.5 w-3.5" />
              Go to Scanning
            </Button>
          </CardContent>
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="border-dashed shadow-none">
          <CardContent className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <p className="text-sm font-semibold">No cards match these filters</p>
            <p className="text-xs text-muted-foreground">
              Clear the search or reset the filters to see all cards with issues.
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              onClick={resetFilters}
            >
              <RotateCcw className="mr-1 h-3 w-3" />
              Reset Filters
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card className="shadow-xs">
          <CardContent className="p-0">
            <div className="table-scroll max-h-[70vh] overflow-y-auto">
              <table className="w-full min-w-[820px] text-xs">
                <thead className="sticky top-0 z-20 border-b bg-muted/95 text-[11px] text-muted-foreground backdrop-blur">
                  <tr>
                    <SortableHeader
                      label="Card"
                      columnKey="card"
                      sortKey={sortKey}
                      sortDirection={sortDirection}
                      onSort={toggleSort}
                    />
                    {prefs.isVisible("issue") && (
                      <SortableHeader
                        label="Issue"
                        columnKey="issue"
                        sortKey={sortKey}
                        sortDirection={sortDirection}
                        onSort={toggleSort}
                      />
                    )}
                    {prefs.isVisible("status") && (
                      <SortableHeader
                        label="Status"
                        columnKey="status"
                        sortKey={sortKey}
                        sortDirection={sortDirection}
                        onSort={toggleSort}
                      />
                    )}
                    {prefs.isVisible("session") && (
                      <SortableHeader
                        label="Session"
                        columnKey="session"
                        sortKey={sortKey}
                        sortDirection={sortDirection}
                        onSort={toggleSort}
                      />
                    )}
                    {prefs.isVisible("confidence") && (
                      <SortableHeader
                        label="Confidence"
                        columnKey="confidence"
                        sortKey={sortKey}
                        sortDirection={sortDirection}
                        onSort={toggleSort}
                        align="right"
                      />
                    )}
                    {prefs.isVisible("scanned") && (
                      <SortableHeader
                        label="Scanned"
                        columnKey="scanned"
                        sortKey={sortKey}
                        sortDirection={sortDirection}
                        onSort={toggleSort}
                      />
                    )}
                    <th className="bg-muted/40 px-3 py-2 text-right font-medium">
                      <span className="sr-only">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {pagedRows.map((row) => {
                    const cardMeta = [
                      row.setName,
                      row.setNumber,
                      row.rarity,
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <tr
                        key={row.id}
                        className={`table-row-hover align-top hover:bg-muted/30 ${density === "compact" ? "text-[11px]" : ""}`}
                      >
                        <td className={cellPad}>
                          <p className="font-medium break-words">{row.cardName}</p>
                          <p className="text-[10px] text-muted-foreground break-words">
                            {cardMeta || "No set or rarity"}
                          </p>
                        </td>
                        {prefs.isVisible("issue") && (
                          <td className={`max-w-[260px] ${cellPad}`}>
                            <p
                              className="line-clamp-2 text-[11px] text-muted-foreground"
                              title={row.issueReason}
                            >
                              {row.issueReason}
                            </p>
                          </td>
                        )}
                        {prefs.isVisible("status") && (
                          <td className={cellPad}>
                            <span
                              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-medium ${statusClass(row.status)}`}
                            >
                              <AlertTriangle className="h-3 w-3" />
                              {row.statusLabel}
                            </span>
                          </td>
                        )}
                        {prefs.isVisible("session") && (
                          <td className={`max-w-[180px] ${cellPad}`}>
                            <p className="break-words" title={row.sessionName}>
                              {row.sessionName}
                            </p>
                          </td>
                        )}
                        {prefs.isVisible("confidence") && (
                          <td
                            className={`${cellPad} text-right tabular-nums text-muted-foreground`}
                          >
                            {row.confidencePercent !== null
                              ? `${row.confidencePercent}%`
                              : "—"}
                          </td>
                        )}
                        {prefs.isVisible("scanned") && (
                          <td
                            className={`whitespace-nowrap ${cellPad} text-muted-foreground`}
                          >
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {formatScanTimestamp(row.createdAt)}
                            </span>
                          </td>
                        )}
                        <td className={`${cellPad} text-right`}>
                          <Button
                            size="xs"
                            variant="outline"
                            nativeButton={false}
                            render={
                              <Link
                                href={`/scanning?session=${encodeURIComponent(
                                  row.sessionId
                                )}&item=${encodeURIComponent(row.id)}`}
                              />
                            }
                          >
                            Review
                            <ArrowRight className="ml-1 h-3 w-3" />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={safePage}
              pageCount={totalPages}
              pageSize={prefs.pageSize}
              total={sortedRows.length}
              onPageChange={setPage}
              onPageSizeChange={prefs.setPageSize}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
