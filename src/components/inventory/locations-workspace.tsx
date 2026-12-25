"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Boxes,
  FolderTree,
  Loader2,
  Pencil,
  Plus,
  Search,
  Sparkles,
} from "lucide-react";
import type {
  InventoryLocationRecord,
  LocationType,
} from "@/lib/inventory/helpers";
import { PageHeader } from "@/components/shared/page-header";
import { TableEmptyRow } from "@/components/shared/table-empty-row";
import {
  ClearFiltersButton,
  SortableHeader,
  TableColumnsMenu,
  TablePagination,
  useSortableRows,
  useTablePrefs,
  type TableColumnDef,
} from "@/components/shared/data-table";
import { CardPreview } from "@/components/shared/card-preview";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";

interface LocationsWorkspaceProps {
  initialLocations: InventoryLocationRecord[];
  businessName: string;
}

interface LocationContentItem {
  id: string;
  sku: string;
  card_name: string;
  game_slug: string;
  set_name: string | null;
  condition: string;
  quantity: number;
  image_url?: string | null;
  card_catalog?: { image_url: string | null } | null;
}

const LOCATION_COLUMNS: TableColumnDef[] = [
  { id: "location", label: "Location", locked: true },
  { id: "code", label: "Code" },
  { id: "type", label: "Type" },
  { id: "stock", label: "SKUs / Units" },
  { id: "status", label: "Status" },
  { id: "actions", label: "Actions", locked: true },
];

const LOCATION_TYPES: Array<{ value: LocationType; label: string }> = [
  { value: "warehouse", label: "Warehouse" },
  { value: "shelf", label: "Shelf" },
  { value: "box", label: "Box" },
  { value: "row", label: "Row" },
  { value: "position", label: "Position" },
  { value: "binder", label: "Binder" },
  { value: "custom", label: "Custom" },
];

export function LocationsWorkspace({
  initialLocations,
  businessName,
}: LocationsWorkspaceProps) {
  const [locations, setLocations] =
    useState<InventoryLocationRecord[]>(initialLocations);
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // Single create dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newCode, setNewCode] = useState("");
  const [newType, setNewType] = useState<LocationType>("warehouse");
  const [newParentId, setNewParentId] = useState<string>("none");
  const [saving, setSaving] = useState(false);

  // Auto-generate batch dialog
  const [autoOpen, setAutoOpen] = useState(false);
  const [autoPrefix, setAutoPrefix] = useState("Box");
  const [autoStart, setAutoStart] = useState("1");
  const [autoCount, setAutoCount] = useState("10");
  const [autoPad, setAutoPad] = useState("2");
  const [autoType, setAutoType] = useState<LocationType>("box");
  const [autoParentId, setAutoParentId] = useState<string>("none");

  // Rename dialog
  const [renameTarget, setRenameTarget] =
    useState<InventoryLocationRecord | null>(null);
  const [renameValue, setRenameValue] = useState("");

  // Contents dialog
  const [contentsLoc, setContentsLoc] =
    useState<InventoryLocationRecord | null>(null);
  const [contentsItems, setContentsItems] = useState<LocationContentItem[]>([]);
  const [loadingContents, setLoadingContents] = useState(false);

  async function refreshLocations(includeArch = showArchived) {
    const res = await fetch(
      `/api/locations?includeArchived=${includeArch ? "true" : "false"}`
    );
    if (res.ok) {
      const json = await res.json();
      setLocations(json.locations ?? []);
    }
  }

  async function handleCreateSingle(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/locations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "single",
          name: newName,
          code: newCode.trim() || undefined,
          locationType: newType,
          parentId: newParentId === "none" ? null : newParentId,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not create location.");
        return;
      }
      setNewName("");
      setNewCode("");
      setCreateOpen(false);
      setInfo(`Created location "${json.location.path}".`);
      await refreshLocations();
    } finally {
      setSaving(false);
    }
  }

  async function handleAutoGenerate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/locations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "auto_generate",
          prefix: autoPrefix,
          startNumber: Number(autoStart) || 1,
          count: Number(autoCount) || 1,
          padWidth: Number(autoPad) || 2,
          locationType: autoType,
          parentId: autoParentId === "none" ? null : autoParentId,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not auto-generate locations.");
        return;
      }
      setAutoOpen(false);
      setInfo(`Auto-generated ${json.createdCount} location(s).`);
      await refreshLocations();
    } finally {
      setSaving(false);
    }
  }

  async function handleRename(e: React.FormEvent) {
    e.preventDefault();
    if (!renameTarget) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/locations/${renameTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: renameValue }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Rename failed.");
        return;
      }
      setRenameTarget(null);
      await refreshLocations();
    } finally {
      setSaving(false);
    }
  }

  async function handleArchiveToggle(loc: InventoryLocationRecord) {
    setError(null);
    setInfo(null);
    const res = await fetch(`/api/locations/${loc.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_archived: !loc.is_archived }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || "Could not update archive status.");
      return;
    }
    setInfo(
      loc.is_archived
        ? `Reopened "${loc.path}".`
        : `Archived "${loc.path}".`
    );
    await refreshLocations();
  }

  async function handleViewContents(loc: InventoryLocationRecord) {
    setContentsLoc(loc);
    setLoadingContents(true);
    try {
      const res = await fetch(`/api/locations/${loc.id}`);
      if (res.ok) {
        const json = await res.json();
        setContentsItems(json.items ?? []);
      }
    } finally {
      setLoadingContents(false);
    }
  }

  const activeParents = locations.filter((l) => !l.is_archived);
  const q = search.trim().toLowerCase();
  const visible = locations.filter((loc) => {
    if (!showArchived && loc.is_archived) return false;
    if (!q) return true;
    return (
      loc.name.toLowerCase().includes(q) ||
      loc.code.toLowerCase().includes(q) ||
      loc.path.toLowerCase().includes(q)
    );
  });

  const prefs = useTablePrefs("locations", LOCATION_COLUMNS, { defaultPageSize: 25 });
  const accessors = useMemo(
    () => ({
      location: (loc: InventoryLocationRecord) => loc.path || loc.name,
      code: (loc: InventoryLocationRecord) => loc.code,
      type: (loc: InventoryLocationRecord) => loc.location_type,
      stock: (loc: InventoryLocationRecord) => loc.total_quantity ?? 0,
      status: (loc: InventoryLocationRecord) => (loc.is_archived ? 1 : 0),
    }),
    []
  );
  const { sortedRows, sortKey, sortDirection, toggleSort } = useSortableRows(
    visible,
    accessors,
    { key: "location", direction: "asc" }
  );
  const [tablePage, setTablePage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(sortedRows.length / prefs.pageSize));
  const safePage = Math.min(tablePage, pageCount);
  const pagedRows = sortedRows.slice(
    (safePage - 1) * prefs.pageSize,
    safePage * prefs.pageSize
  );
  const cellPad = prefs.density === "compact" ? "py-1.5" : "py-2.5";

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inventory Locations"
        description={`${businessName} · Organize stock by warehouse, shelf, box, row, and position.`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-9"
              onClick={() => setAutoOpen(true)}
            >
              <Sparkles className="mr-1.5 h-3.5 w-3.5" />
              Auto-Generate Batch
            </Button>
            <Button size="sm" className="h-9" onClick={() => setCreateOpen(true)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              New Location
            </Button>
          </div>
        }
      />

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
      {info && (
        <Alert>
          <FolderTree className="h-4 w-4" />
          <AlertDescription className="text-xs">{info}</AlertDescription>
        </Alert>
      )}

      <Card className="shadow-xs">
        <CardContent className="space-y-2.5 p-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                className="h-9 pl-8 text-xs"
                placeholder="Search by path, name, or code..."
                aria-label="Search locations"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setTablePage(1);
                }}
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant={showArchived ? "secondary" : "outline"}
              className="h-8 text-xs"
              onClick={async () => {
                const next = !showArchived;
                setTablePage(1);
                setShowArchived(next);
                await refreshLocations(next);
              }}
            >
              {showArchived ? "Showing Archived" : "Show Archived"}
            </Button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-muted-foreground">
              Showing {visible.length.toLocaleString()} of{" "}
              {locations.length.toLocaleString()} location
              {locations.length === 1 ? "" : "s"}
              {q ? " matching your search" : ""}.
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <ClearFiltersButton
                show={Boolean(q) || showArchived}
                onClick={() => {
                  setSearch("");
                  setTablePage(1);
                  if (showArchived) {
                    setShowArchived(false);
                    void refreshLocations(false);
                  }
                }}
              />
              <TableColumnsMenu columns={LOCATION_COLUMNS} prefs={prefs} />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="overflow-hidden">
        <CardContent className="p-0">
          <div className="table-scroll max-h-[70vh] overflow-y-auto">
            <table className="w-full min-w-[720px] text-xs">
              <thead className="sticky top-0 z-10 border-y bg-muted/90 text-[11px] text-muted-foreground backdrop-blur">
                <tr>
                  <SortableHeader
                    label="Location"
                    columnKey="location"
                    sortKey={sortKey}
                    sortDirection={sortDirection}
                    onSort={toggleSort}
                  />
                  {prefs.isVisible("code") && (
                    <SortableHeader
                      label="Code"
                      columnKey="code"
                      sortKey={sortKey}
                      sortDirection={sortDirection}
                      onSort={toggleSort}
                    />
                  )}
                  {prefs.isVisible("type") && (
                    <SortableHeader
                      label="Type"
                      columnKey="type"
                      sortKey={sortKey}
                      sortDirection={sortDirection}
                      onSort={toggleSort}
                    />
                  )}
                  {prefs.isVisible("stock") && (
                    <SortableHeader
                      label="SKUs / Units"
                      columnKey="stock"
                      sortKey={sortKey}
                      sortDirection={sortDirection}
                      onSort={toggleSort}
                      align="right"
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
                  <th className="bg-muted/40 px-3 py-2 text-right text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {pagedRows.length === 0 ? (
                  <TableEmptyRow
                    colSpan={
                      2 +
                      ["code", "type", "stock", "status"].filter((id) =>
                        prefs.isVisible(id)
                      ).length
                    }
                    title="No locations found"
                    description={
                      q
                        ? "Try a different search term or clear the search."
                        : "Create your first Warehouse, Shelf, or Box above."
                    }
                    action={
                      q || showArchived ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() => {
                            setSearch("");
                            if (showArchived) {
                              setShowArchived(false);
                              void refreshLocations(false);
                            }
                          }}
                        >
                          Clear filters
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  pagedRows.map((loc) => (
                    <tr
                      key={loc.id}
                      className="table-row-hover hover:bg-muted/30"
                    >
                      <td className={`px-3 ${cellPad} font-medium`}>
                        <span className="inline-flex flex-wrap items-center gap-1.5 break-words">
                          {loc.path}
                          {loc.is_auto_generated && (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                              Auto
                            </span>
                          )}
                        </span>
                      </td>
                      {prefs.isVisible("code") && (
                        <td
                          className={`px-3 ${cellPad} font-mono text-[11px] text-muted-foreground`}
                        >
                          {loc.code}
                        </td>
                      )}
                      {prefs.isVisible("type") && (
                        <td className={`px-3 ${cellPad}`}>
                          <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium capitalize text-muted-foreground">
                            {loc.location_type}
                          </span>
                        </td>
                      )}
                      {prefs.isVisible("stock") && (
                        <td
                          className={`whitespace-nowrap px-3 ${cellPad} text-right tabular-nums`}
                        >
                          <span className="font-medium text-foreground">
                            {loc.item_count ?? 0}
                          </span>{" "}
                          SKU{(loc.item_count ?? 0) === 1 ? "" : "s"}
                          <span className="text-muted-foreground">
                            {" "}
                            · {(loc.total_quantity ?? 0).toLocaleString()} unit
                            {(loc.total_quantity ?? 0) === 1 ? "" : "s"}
                          </span>
                        </td>
                      )}
                      {prefs.isVisible("status") && (
                        <td className={`px-3 ${cellPad}`}>
                          <StatusBadge
                            status={loc.is_archived ? "archived" : "active"}
                            className="text-[10px]"
                          />
                        </td>
                      )}
                      <td className={`px-3 ${cellPad} text-right`}>
                        <div className="inline-flex items-center gap-1">
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => handleViewContents(loc)}
                          >
                            <Boxes className="mr-1 h-3 w-3" />
                            Contents
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            onClick={() => {
                              setRenameTarget(loc);
                              setRenameValue(loc.name);
                            }}
                            aria-label="Rename location"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            onClick={() => handleArchiveToggle(loc)}
                            aria-label={
                              loc.is_archived
                                ? "Reopen location"
                                : "Archive location"
                            }
                          >
                            {loc.is_archived ? (
                              <ArchiveRestore className="h-3.5 w-3.5" />
                            ) : (
                              <Archive className="h-3.5 w-3.5 text-muted-foreground" />
                            )}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={safePage}
            pageCount={pageCount}
            pageSize={prefs.pageSize}
            total={sortedRows.length}
            onPageChange={setTablePage}
            onPageSizeChange={(size) => {
              prefs.setPageSize(size);
              setTablePage(1);
            }}
          />
        </CardContent>
      </Card>

      {/* Create Single Location Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create Storage Location</DialogTitle>
            <DialogDescription>
              Nest shelves, boxes, rows, or positions under any active parent.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateSingle} className="space-y-3.5">
            <div className="space-y-1.5">
              <Label className="text-xs">Parent Location (optional)</Label>
              <Select
                value={newParentId}
                onValueChange={(v) => {
                  if (v) setNewParentId(v);
                }}
              >
                <SelectTrigger className="w-full h-8 text-xs">
                  <SelectValue placeholder="Top-level" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Top-level (No Parent)</SelectItem>
                  {activeParents.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.path} ({p.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <Label className="text-xs">Name</Label>
                <Input
                  required
                  className="h-8 text-xs"
                  placeholder="e.g. Shelf A"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Code (optional)</Label>
                <Input
                  className="h-8 text-xs font-mono"
                  placeholder="e.g. A"
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Location Type</Label>
              <Select
                value={newType}
                onValueChange={(v) => {
                  if (v) setNewType(v as LocationType);
                }}
              >
                <SelectTrigger className="w-full h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LOCATION_TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !newName.trim()}>
                {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                Create Location
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Auto-Generate Batch Dialog */}
      <Dialog open={autoOpen} onOpenChange={setAutoOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Auto-Generate Storage Locations</DialogTitle>
            <DialogDescription>
              Create up to 100 sequentially numbered boxes, rows, or positions
              with a consistent naming convention.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAutoGenerate} className="space-y-3.5">
            <div className="space-y-1.5">
              <Label className="text-xs">Parent Location</Label>
              <Select
                value={autoParentId}
                onValueChange={(v) => {
                  if (v) setAutoParentId(v);
                }}
              >
                <SelectTrigger className="w-full h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Top-level (No Parent)</SelectItem>
                  {activeParents.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.path} ({p.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <Label className="text-xs">Prefix</Label>
                <Input
                  required
                  className="h-8 text-xs"
                  value={autoPrefix}
                  onChange={(e) => setAutoPrefix(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Type</Label>
                <Select
                  value={autoType}
                  onValueChange={(v) => {
                    if (v) setAutoType(v as LocationType);
                  }}
                >
                  <SelectTrigger className="w-full h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LOCATION_TYPES.map((t) => (
                      <SelectItem key={t.value} value={t.value}>
                        {t.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <div className="space-y-1.5">
                <Label className="text-xs">Start #</Label>
                <Input
                  type="number"
                  min={0}
                  className="h-8 text-xs"
                  value={autoStart}
                  onChange={(e) => setAutoStart(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Count</Label>
                <Input
                  type="number"
                  min={1}
                  max={100}
                  className="h-8 text-xs"
                  value={autoCount}
                  onChange={(e) => setAutoCount(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Zero Pad</Label>
                <Input
                  type="number"
                  min={1}
                  max={5}
                  className="h-8 text-xs"
                  value={autoPad}
                  onChange={(e) => setAutoPad(e.target.value)}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAutoOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                Generate Locations
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Rename Dialog */}
      <Dialog
        open={renameTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Rename Location</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleRename} className="space-y-3">
            <Input
              required
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRenameTarget(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !renameValue.trim()}>
                Save Name
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Location Contents Dialog */}
      <Dialog
        open={contentsLoc !== null}
        onOpenChange={(open) => {
          if (!open) setContentsLoc(null);
        }}
      >
        <DialogContent className="sm:max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{contentsLoc?.path}</DialogTitle>
            <DialogDescription>
              Code: <code className="font-mono">{contentsLoc?.code}</code> ·
              Current stored inventory
            </DialogDescription>
          </DialogHeader>
          {loadingContents ? (
            <div className="py-8 flex justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : contentsItems.length === 0 ? (
            <div className="flex flex-col items-center gap-1 py-8 text-center">
              <Boxes className="h-5 w-5 text-muted-foreground" />
              <p className="text-sm font-semibold">This location is empty</p>
              <p className="text-xs text-muted-foreground">
                It can be safely archived until stock is assigned.
              </p>
            </div>
          ) : (
            <div className="table-scroll">
            <table className="w-full min-w-[560px] text-xs">
              <thead className="border-y bg-muted/40 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-2 py-2 text-left font-medium">SKU</th>
                  <th className="px-2 py-2 text-left font-medium">Card</th>
                  <th className="px-2 py-2 text-left font-medium">Condition</th>
                  <th className="px-2 py-2 text-right font-medium">Qty</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {contentsItems.map((it) => (
                  <tr key={it.id} className="table-row-hover hover:bg-muted/30">
                    <td className="px-2 py-2 font-mono text-[11px] text-muted-foreground">
                      {it.sku}
                    </td>
                    <td className="px-2 py-2">
                      <CardPreview
                        imageUrl={it.image_url || it.card_catalog?.image_url}
                        primaryLabel="Card Image"
                        title={it.card_name}
                        subtitle={`${it.game_slug} · ${it.set_name || "—"}`}
                        wrapTitle
                        hidePlaceholder
                      />
                    </td>
                    <td className="px-2 py-2 capitalize">
                      {it.condition.replace("_", " ")}
                    </td>
                    <td className="px-2 py-2 text-right font-medium tabular-nums">
                      {it.quantity}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
