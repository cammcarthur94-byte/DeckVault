"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  History,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import {
  STUDIO_PRICING_STRATEGY_LABELS,
  type StudioPricingStrategy,
} from "@/lib/listings/pricing";
import {
  LISTING_TEMPLATE_VARIABLES,
  isBuiltinTemplate,
  normalizeSavedTemplate,
  type GeneratedStudioListing,
  type SavedListingTemplate,
  type StudioImagePreference,
  type StudioListingType,
  type TemplateItemSpecific,
  type TemplateProductStatus,
} from "@/lib/listings/templates";
import { PageHeader } from "@/components/shared/page-header";
import { ConfirmationDialog } from "@/components/shared/confirmation-dialog";
import {
  ClearFiltersButton,
  SortableHeader,
  TableColumnsMenu,
  TablePagination,
  useSortableRows,
  useTablePrefs,
  type TableColumnDef,
} from "@/components/shared/data-table";
import { ListingSettingsNav } from "@/components/listings/listing-settings-nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface TemplateConnection {
  id: string;
  provider: string;
  label: string;
  status: string;
}

interface PreviewPayload {
  provider: string;
  connectionLabel: string | null;
  templateName: string;
  generated: GeneratedStudioListing;
  item: {
    id: string;
    sku: string;
    card_name: string;
    game_slug: string;
    set_name: string | null;
    card_number: string | null;
    rarity: string | null;
    finish: string | null;
    condition: string | null;
    language: string | null;
    quantity: number;
    imageUrl: string | null;
  };
}

const TEMPLATE_COLUMNS: TableColumnDef[] = [
  { id: "template", label: "Template", locked: true },
  { id: "marketplace", label: "Marketplace" },
  { id: "game", label: "Game" },
  { id: "scope", label: "Scope / Priority" },
  { id: "default", label: "Default" },
];

const MARKETPLACE_OPTIONS = [
  { value: "all", label: "All Marketplaces" },
  { value: "ebay", label: "eBay" },
  { value: "shopify", label: "Shopify" },
];

const CONDITION_OPTIONS = [
  { value: "all", label: "All Conditions" },
  { value: "near_mint", label: "Near Mint" },
  { value: "lightly_played", label: "Lightly Played" },
  { value: "moderately_played", label: "Moderately Played" },
  { value: "heavily_played", label: "Heavily Played" },
  { value: "damaged", label: "Damaged" },
];

const EMPTY_DRAFT: SavedListingTemplate = normalizeSavedTemplate({
  id: "new",
  name: "New Listing Template",
  gameSlug: "all",
  marketplace: "ebay",
  condition: "all",
  listingType: "fixed_price",
  titlePattern:
    "{card_name} {card_number} - {set_name} - {condition}{if_finish} - {finish}{endif}",
  descriptionTemplate:
    "Card: {card_name}\nSet: {set_name}\nNumber: {card_number}\nRarity: {rarity}\nCondition: {condition}\nFinish: {finish}\nLanguage: {language}\n\nAll cards are carefully packaged for shipping.\n\nPlease review the listing photos for the exact condition of the card.",
  pricingStrategy: "match_market",
  pricingAdjustment: 0,
  minPrice: 0.99,
  shippingNote: "Ships securely in a penny sleeve and rigid top loader.",
  returnPolicy: "30-day returns accepted if the item arrives not as described.",
  categoryHint: "CCG Individual Cards",
  imagePreference: "scanned_first",
  connectionId: "all",
  setName: "all",
  rarity: "all",
  finish: "all",
  priority: 100,
  descriptionFormat: "plain",
  itemSpecifics: [],
  conditionDescription: "",
  shippingPolicyId: "",
  returnPolicyId: "",
  paymentPolicyId: "",
  listingFormat: "fixed_price",
  productType: "",
  vendor: "",
  templateTags: [],
  collections: [],
  seoTitleTemplate: "",
  seoDescriptionTemplate: "",
  productStatus: "active",
  inventoryTracking: true,
  isDefault: false,
  isBuiltin: false,
});

type BuilderField = "titlePattern" | "descriptionTemplate" | "seoTitleTemplate" | "seoDescriptionTemplate";

function draftToApiPayload(draft: SavedListingTemplate) {
  return {
    name: draft.name.trim() || "Untitled Template",
    gameSlug: draft.gameSlug || "all",
    marketplace: draft.marketplace || "all",
    condition: draft.condition || "all",
    listingType: draft.listingType,
    titlePattern: draft.titlePattern,
    descriptionTemplate: draft.descriptionTemplate,
    pricingStrategy: draft.pricingStrategy,
    pricingAdjustment: Number(draft.pricingAdjustment) || 0,
    minPrice:
      draft.minPrice === null || Number.isNaN(Number(draft.minPrice))
        ? null
        : Number(draft.minPrice),
    shippingNote: draft.shippingNote,
    returnPolicy: draft.returnPolicy,
    categoryHint: draft.categoryHint,
    imagePreference: draft.imagePreference,
    connectionId: draft.connectionId || "all",
    setName: draft.setName || "all",
    rarity: draft.rarity || "all",
    finish: draft.finish || "all",
    priority: Number(draft.priority) || 100,
    descriptionFormat: draft.descriptionFormat || "plain",
    itemSpecifics: (draft.itemSpecifics ?? []).filter(
      (e) => e.name.trim() && e.value.trim()
    ),
    conditionDescription: draft.conditionDescription ?? "",
    shippingPolicyId: draft.shippingPolicyId ?? "",
    returnPolicyId: draft.returnPolicyId ?? "",
    paymentPolicyId: draft.paymentPolicyId ?? "",
    listingFormat: draft.listingFormat ?? draft.listingType,
    productType: draft.productType ?? "",
    vendor: draft.vendor ?? "",
    templateTags: draft.templateTags ?? [],
    collections: draft.collections ?? [],
    seoTitleTemplate: draft.seoTitleTemplate ?? "",
    seoDescriptionTemplate: draft.seoDescriptionTemplate ?? "",
    productStatus: draft.productStatus ?? "active",
    inventoryTracking: draft.inventoryTracking !== false,
    isDefault: Boolean(draft.isDefault),
  };
}

function parseList(value: string): string[] {
  return value
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

function scopeSummary(tpl: SavedListingTemplate): string[] {
  const parts: string[] = [];
  if (tpl.setName && tpl.setName !== "all") parts.push(`Set: ${tpl.setName}`);
  if (tpl.rarity && tpl.rarity !== "all") parts.push(`Rarity: ${tpl.rarity}`);
  if (tpl.finish && tpl.finish !== "all") parts.push(`Finish: ${tpl.finish}`);
  if (tpl.connectionId && tpl.connectionId !== "all") parts.push("Account scope");
  parts.push(`Priority ${tpl.priority ?? 100}`);
  return parts;
}

export function ListingTemplatesSettings() {
  const [loading, setLoading] = useState(true);
  const [templates, setTemplates] = useState<SavedListingTemplate[]>([]);
  const [connections, setConnections] = useState<TemplateConnection[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [templateSearch, setTemplateSearch] = useState("");
  const [templatePage, setTemplatePage] = useState(1);
  const templatePrefs = useTablePrefs("listing-templates", TEMPLATE_COLUMNS, {
    defaultPageSize: 25,
  });
  const [draft, setDraft] = useState<SavedListingTemplate>(EMPTY_DRAFT);
  const [activeField, setActiveField] = useState<BuilderField>("titlePattern");

  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [previewMessage, setPreviewMessage] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const previewSeq = useRef(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/listings/templates", { cache: "no-store" });
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setError(json.error || "Could not load templates.");
          return;
        }
        setTemplates(json.templates ?? []);
        setConnections(json.connections ?? []);
      } catch {
        if (!cancelled) setError("Network error while loading templates.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const isBuiltin = editingId ? isBuiltinTemplate(draft) : false;
  const providerConnections = useMemo(
    () =>
      connections.filter(
        (c) => c.provider === (draft.marketplace || "").toLowerCase()
      ),
    [connections, draft.marketplace]
  );

  // Live preview against a real inventory record. Debounced so typing stays fast.
  useEffect(() => {
    if (!editingId) {
      return;
    }
    const seq = ++previewSeq.current;
    const timer = setTimeout(async () => {
      setPreviewLoading(true);
      try {
        const res = await fetch("/api/listings/templates/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            template: draftToApiPayload(draft),
            ...(draft.marketplace !== "all" && draft.connectionId !== "all"
              ? { connectionId: draft.connectionId }
              : {}),
          }),
        });
        const json = await res.json();
        if (seq !== previewSeq.current) return;
        if (!res.ok) {
          setPreview(null);
          setPreviewError(json.error || "Could not render preview.");
          setPreviewMessage(null);
          return;
        }
        setPreview(json.preview ?? null);
        setPreviewMessage(json.message ?? null);
        setPreviewError(null);
      } catch {
        if (seq !== previewSeq.current) return;
        setPreview(null);
        setPreviewError("Network error while rendering preview.");
      } finally {
        if (seq === previewSeq.current) setPreviewLoading(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [draft, editingId]);

  function updateDraft(patch: Partial<SavedListingTemplate>) {
    setDraft((prev) => ({ ...prev, ...patch }));
    setNotice(null);
  }

  function openNew() {
    setEditingId("new");
    setDraft({ ...EMPTY_DRAFT });
    setPreview(null);
    setPreviewMessage(null);
    setPreviewError(null);
    setError(null);
    setNotice(null);
  }

  function openTemplate(tpl: SavedListingTemplate) {
    const normalized = normalizeSavedTemplate(tpl);
    setPreview(null);
    setPreviewMessage(null);
    setPreviewError(null);
    setEditingId(normalized.id);
    setDraft({
      ...normalized,
      itemSpecifics: (normalized.itemSpecifics ?? []).map((e) => ({ ...e })),
      templateTags: [...(normalized.templateTags ?? [])],
      collections: [...(normalized.collections ?? [])],
      versions: normalized.versions ?? [],
    });
    setError(null);
    setNotice(null);
  }

  function closeEditor() {
    setEditingId(null);
    setDraft({ ...EMPTY_DRAFT });
    setPreview(null);
    setPreviewMessage(null);
    setPreviewError(null);
  }

  function insertVariable(key: string) {
    const token = `{${key}}`;
    setDraft((prev) => {
      const current = prev[activeField] ?? "";
      const spacer = current && !current.endsWith(" ") && !current.endsWith("\n") ? " " : "";
      return { ...prev, [activeField]: `${current}${spacer}${token}` };
    });
    setNotice(null);
  }

  function insertSnippet(field: BuilderField, snippet: string) {
    setDraft((prev) => {
      const current = prev[field] ?? "";
      return {
        ...prev,
        [field]: current ? `${current}${current.endsWith("\n") ? "" : "\n"}${snippet}` : snippet,
      };
    });
    setNotice(null);
  }

  async function handleSave() {
    if (!draft.name.trim() || draft.name.trim().length < 2) {
      setError("Enter a template name with at least 2 characters.");
      return;
    }
    if (!draft.titlePattern.trim() || draft.titlePattern.trim().length < 3) {
      setError("Enter a product title template.");
      return;
    }
    if (draft.descriptionTemplate.length > 5000) {
      setError("Description template must be 5,000 characters or fewer.");
      return;
    }

    const key = editingId === "new" ? "create" : `save-${editingId}`;
    setBusyAction(key);
    setError(null);
    setNotice(null);
    try {
      const payload = draftToApiPayload(draft);
      const res = await fetch("/api/listings/templates", {
        method: editingId === "new" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          editingId === "new"
            ? payload
            : { id: editingId, action: "update", template: payload }
        ),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not save template.");
        return;
      }
      setTemplates(json.templates ?? []);
      if (json.template) {
        const saved = normalizeSavedTemplate(json.template);
        setEditingId(saved.id);
        setDraft(saved);
      }
      setNotice("Template saved. It is available in Create Listings and bulk publishing.");
    } catch {
      setError("Network error while saving template.");
    } finally {
      setBusyAction(null);
    }
  }

  async function runTemplateAction(
    id: string,
    action: "duplicate" | "set_default" | "restore_version",
    version?: number
  ) {
    setBusyAction(`${action}-${id}`);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/listings/templates", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action, ...(version ? { version } : {}) }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not update template.");
        return;
      }
      setTemplates(json.templates ?? []);
      if (json.template) {
        const next = normalizeSavedTemplate(json.template);
        if (action === "duplicate" || action === "restore_version") {
          setEditingId(next.id);
          setDraft(next);
        } else if (editingId === next.id) {
          setDraft(next);
        }
        if (action === "duplicate") {
          setNotice(`Created "${next.name}". Edit and save it to customize your copy.`);
        } else if (action === "set_default") {
          setNotice(`"${next.name}" is now the default for its marketplace and game scope.`);
        } else {
          setNotice(`Restored version ${version} of "${next.name}".`);
        }
      }
    } catch {
      setError("Network error while updating template.");
    } finally {
      setBusyAction(null);
    }
  }

  const [deleteTarget, setDeleteTarget] = useState<SavedListingTemplate | null>(null);

  async function handleDelete(tpl: SavedListingTemplate, confirmed = false) {
    if (!confirmed) {
      setDeleteTarget(tpl);
      return;
    }
    setBusyAction(`delete-${tpl.id}`);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/listings/templates?id=${encodeURIComponent(tpl.id)}`,
        { method: "DELETE" }
      );
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not delete template.");
        return;
      }
      setTemplates(json.templates ?? []);
      if (editingId === tpl.id) closeEditor();
      setNotice(`Deleted "${tpl.name}".`);
    } catch {
      setError("Network error while deleting template.");
    } finally {
      setBusyAction(null);
    }
  }

  const normalizedTemplates = useMemo(
    () => templates.map((tpl) => normalizeSavedTemplate(tpl)),
    [templates]
  );
  const filteredTemplates = useMemo(() => {
    const q = templateSearch.trim().toLowerCase();
    if (!q) return normalizedTemplates;
    return normalizedTemplates.filter((tpl) =>
      [
        tpl.name,
        tpl.marketplace,
        tpl.gameSlug,
        tpl.condition,
        tpl.setName,
        tpl.rarity,
        tpl.finish,
        tpl.connectionId,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [normalizedTemplates, templateSearch]);
  const templateAccessors = useMemo(
    () => ({
      template: (tpl: SavedListingTemplate) => tpl.name,
      marketplace: (tpl: SavedListingTemplate) => tpl.marketplace,
      game: (tpl: SavedListingTemplate) => tpl.gameSlug,
      scope: (tpl: SavedListingTemplate) =>
        `${tpl.connectionId} ${tpl.setName} ${tpl.priority}`,
      default: (tpl: SavedListingTemplate) => (tpl.isDefault ? 1 : 0),
    }),
    []
  );
  const {
    sortedRows: sortedTemplates,
    sortKey: templateSortKey,
    sortDirection: templateSortDir,
    toggleSort: toggleTemplateSort,
  } = useSortableRows<SavedListingTemplate>(filteredTemplates, templateAccessors);
  const templatePageCount = Math.max(
    1,
    Math.ceil(sortedTemplates.length / templatePrefs.pageSize)
  );
  const templateSafePage = Math.min(templatePage, templatePageCount);
  const pagedTemplates = sortedTemplates.slice(
    (templateSafePage - 1) * templatePrefs.pageSize,
    templateSafePage * templatePrefs.pageSize
  );
  const templateHiddenColClasses = TEMPLATE_COLUMNS.map((col, idx) => {
    if (templatePrefs.isVisible(col.id)) return "";
    const n = idx + 1;
    return `[&_th:nth-child(${n})]:hidden [&_td:nth-child(${n})]:hidden`;
  }).join(" ");
  const hasTemplateFilters = Boolean(templateSearch.trim());

  const generated = preview?.generated ?? null;
  const titleLength = generated?.title.length ?? 0;
  const titleLimit = generated?.titleLimit ?? (draft.marketplace === "ebay" ? 80 : 255);
  const availableVersions = [...(draft.versions ?? [])].reverse();

  return (
    <div className="space-y-4">
      <PageHeader
        title="Listing Templates"
        description="Build reusable marketplace templates with inventory variables, live preview, assignment rules, and version history."
        breadcrumbs={[
          { label: "Listings", href: "/listings" },
          { label: "Listing Settings" },
          { label: "Listing Templates" },
        ]}
      />
      <ListingSettingsNav />

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
      {notice && (
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription className="text-xs">{notice}</AlertDescription>
        </Alert>
      )}

      <Card className="shadow-xs">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-sm">Saved Templates</CardTitle>
            <CardDescription className="text-xs">
              Templates are auto-selected in Create Listings by marketplace, account, game, set, condition, rarity,
              finish, default status, and priority. Built-in templates are read-only.
            </CardDescription>
          </div>
          <Button type="button" size="sm" onClick={openNew}>
            <Plus className="h-4 w-4" /> New Template
          </Button>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading templates...
            </div>
          ) : (
            <div>
              <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative w-full sm:max-w-xs">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={templateSearch}
                    onChange={(e) => {
                      setTemplateSearch(e.target.value);
                      setTemplatePage(1);
                    }}
                    placeholder="Search templates…"
                    aria-label="Search listing templates"
                    className="h-8 pl-8 pr-7 text-xs"
                  />
                  {templateSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setTemplateSearch("");
                        setTemplatePage(1);
                      }}
                      aria-label="Clear template search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <ClearFiltersButton
                    show={hasTemplateFilters}
                    onClick={() => {
                      setTemplateSearch("");
                      setTemplatePage(1);
                    }}
                  />
                  <TableColumnsMenu columns={TEMPLATE_COLUMNS} prefs={templatePrefs} />
                </div>
              </div>
            <div
              className={`table-scroll max-h-[640px] overflow-y-auto rounded-xl border ${
                templatePrefs.density === "compact" ? "[&_tbody_td]:!py-1.5" : ""
              } ${templateHiddenColClasses}`}
            >
              <table className="w-full min-w-[720px] text-left text-xs">
                <thead className="sticky top-0 z-10 border-b bg-muted/95 text-[11px] text-muted-foreground backdrop-blur">
                  <tr>
                    <SortableHeader label="Template" columnKey="template" sortKey={templateSortKey} sortDirection={templateSortDir} onSort={toggleTemplateSort} />
                    <SortableHeader label="Marketplace" columnKey="marketplace" sortKey={templateSortKey} sortDirection={templateSortDir} onSort={toggleTemplateSort} />
                    <SortableHeader label="Game" columnKey="game" sortKey={templateSortKey} sortDirection={templateSortDir} onSort={toggleTemplateSort} />
                    <SortableHeader label="Scope / Priority" columnKey="scope" sortKey={templateSortKey} sortDirection={templateSortDir} onSort={toggleTemplateSort} />
                    <SortableHeader label="Default" columnKey="default" sortKey={templateSortKey} sortDirection={templateSortDir} onSort={toggleTemplateSort} />
                    <th className="bg-muted/40 px-3 py-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedTemplates.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-8 text-center text-xs text-muted-foreground">
                        {hasTemplateFilters
                          ? "No templates match this search. Clear the search to see all templates."
                          : "No templates yet. Create a template to get started."}
                      </td>
                    </tr>
                  ) : pagedTemplates.map((tpl) => {
                    const builtin = isBuiltinTemplate(tpl);
                    const isCurrent = editingId === tpl.id;
                    return (
                      <tr
                        key={tpl.id}
                        className={`border-t align-top transition-colors hover:bg-muted/30 ${isCurrent ? "bg-primary/5" : ""}`}
                      >
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium">{tpl.name}</span>
                            {builtin && (
                              <Badge variant="outline" className="text-[10px]">
                                Built-in
                              </Badge>
                            )}
                            {!builtin && (tpl.currentVersion ?? 1) > 1 && (
                              <Badge variant="outline" className="text-[10px]">
                                v{tpl.currentVersion}
                              </Badge>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            {tpl.listingType === "storefront"
                              ? "Storefront"
                              : tpl.listingType === "auction"
                                ? "Auction"
                                : "Fixed price"}
                            {tpl.descriptionFormat === "html" ? " · HTML description" : " · Plain description"}
                          </p>
                        </td>
                        <td className="px-3 py-2.5">
                          {tpl.marketplace === "all" ? "All" : tpl.marketplace === "ebay" ? "eBay" : tpl.marketplace === "shopify" ? "Shopify" : tpl.marketplace}
                        </td>
                        <td className="px-3 py-2.5">
                          {tpl.gameSlug === "all"
                            ? "All Games"
                            : SUPPORTED_GAMES.find((g) => g.slug === tpl.gameSlug)?.name ?? tpl.gameSlug}
                          {tpl.condition !== "all" && (
                            <p className="text-[11px] text-muted-foreground">
                              {CONDITION_OPTIONS.find((c) => c.value === tpl.condition)?.label ?? tpl.condition}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-muted-foreground">
                          {scopeSummary(tpl).join(" · ")}
                        </td>
                        <td className="px-3 py-2.5">
                          {tpl.isDefault ? (
                            <Badge variant="secondary" className="text-[10px]">
                              Yes
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground">No</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap justify-end gap-1">
                            <Button type="button" size="xs" variant="outline" onClick={() => openTemplate(tpl)}>
                              {builtin ? "View" : "Edit"}
                            </Button>
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={busyAction === `duplicate-${tpl.id}`}
                              onClick={() => void runTemplateAction(tpl.id, "duplicate")}
                            >
                              {busyAction === `duplicate-${tpl.id}` ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              Duplicate
                            </Button>
                            {!builtin && !tpl.isDefault && (
                              <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                disabled={busyAction === `set_default-${tpl.id}`}
                                onClick={() => void runTemplateAction(tpl.id, "set_default")}
                              >
                                {busyAction === `set_default-${tpl.id}` ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Star className="h-3 w-3" />
                                )}
                                Make Default
                              </Button>
                            )}
                            {!builtin && (
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                className="text-destructive hover:text-destructive"
                                disabled={busyAction === `delete-${tpl.id}`}
                                onClick={() => void handleDelete(tpl)}
                              >
                                {busyAction === `delete-${tpl.id}` ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Trash2 className="h-3 w-3" />
                                )}
                                Delete
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {sortedTemplates.length > 0 && (
              <TablePagination
                page={templateSafePage}
                pageCount={templatePageCount}
                pageSize={templatePrefs.pageSize}
                total={sortedTemplates.length}
                onPageChange={setTemplatePage}
                onPageSizeChange={(size) => {
                  templatePrefs.setPageSize(size);
                  setTemplatePage(1);
                }}
              />
            )}
            </div>
          )}
        </CardContent>
      </Card>

      {!editingId ? (
        <Card className="border-dashed shadow-xs">
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <p className="text-sm font-medium">Select a template to edit, or create a new one.</p>
            <p className="max-w-xl text-xs text-muted-foreground">
              The editor has three panels: assignment settings on the left, the title and description builder in the
              middle, and a live preview rendered from a real inventory card on the right.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button type="button" size="sm" onClick={openNew}>
                <Plus className="h-4 w-4" /> New Template
              </Button>
              {templates[0] && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => openTemplate(templates[0])}
                >
                  Open {templates[0].name}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[280px_minmax(0,1fr)_360px]">
          {/* LEFT: Template settings */}
          <Card className="shadow-xs">
            <CardHeader>
              <CardTitle className="text-sm">Template Settings</CardTitle>
              <CardDescription className="text-xs">
                {isBuiltin
                  ? "Built-in templates are read-only. Duplicate to customize."
                  : "Assignment scope decides when this template is selected automatically."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1">
                <Label className="text-xs">Template name</Label>
                <Input
                  value={draft.name}
                  disabled={isBuiltin}
                  onChange={(e) => updateDraft({ name: e.target.value })}
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Marketplace</Label>
                <select
                  value={draft.marketplace}
                  disabled={isBuiltin}
                  onChange={(e) => {
                    const marketplace = e.target.value;
                    updateDraft({
                      marketplace,
                      connectionId: "all",
                      ...(marketplace === "ebay" || marketplace === "shopify"
                        ? {}
                        : { descriptionFormat: "plain" }),
                    });
                  }}
                  className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                >
                  {MARKETPLACE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Connected account</Label>
                <select
                  value={draft.connectionId || "all"}
                  disabled={isBuiltin || draft.marketplace === "all"}
                  onChange={(e) => updateDraft({ connectionId: e.target.value })}
                  className="h-8 w-full rounded-md border bg-background px-2 text-xs disabled:opacity-60"
                >
                  <option value="all">All accounts</option>
                  {providerConnections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label} ({c.status})
                    </option>
                  ))}
                </select>
                {draft.marketplace === "all" ? (
                  <p className="text-[11px] text-muted-foreground">
                    Pick eBay or Shopify first to scope this template to a connected account.
                  </p>
                ) : providerConnections.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">
                    No connected {draft.marketplace === "ebay" ? "eBay" : "Shopify"} accounts found.
                  </p>
                ) : null}
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Game</Label>
                <select
                  value={draft.gameSlug}
                  disabled={isBuiltin}
                  onChange={(e) => updateDraft({ gameSlug: e.target.value })}
                  className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                >
                  <option value="all">All Games</option>
                  {SUPPORTED_GAMES.map((g) => (
                    <option key={g.slug} value={g.slug}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Condition</Label>
                <select
                  value={draft.condition}
                  disabled={isBuiltin}
                  onChange={(e) => updateDraft({ condition: e.target.value })}
                  className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                >
                  {CONDITION_OPTIONS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs">Set (optional)</Label>
                  <Input
                    value={draft.setName ?? "all"}
                    disabled={isBuiltin}
                    onChange={(e) => updateDraft({ setName: e.target.value })}
                    placeholder="all"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Rarity (optional)</Label>
                  <Input
                    value={draft.rarity ?? "all"}
                    disabled={isBuiltin}
                    onChange={(e) => updateDraft({ rarity: e.target.value })}
                    placeholder="all"
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs">Finish (optional)</Label>
                  <Input
                    value={draft.finish ?? "all"}
                    disabled={isBuiltin}
                    onChange={(e) => updateDraft({ finish: e.target.value })}
                    placeholder="all"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Priority (lower wins)</Label>
                  <Input
                    type="number"
                    min={1}
                    max={10000}
                    value={draft.priority ?? 100}
                    disabled={isBuiltin}
                    onChange={(e) => updateDraft({ priority: Number(e.target.value) || 100 })}
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <label className="flex items-start gap-2 rounded-md border bg-muted/20 p-2 text-xs">
                <input
                  type="checkbox"
                  checked={Boolean(draft.isDefault)}
                  disabled={isBuiltin}
                  onChange={(e) => updateDraft({ isDefault: e.target.checked })}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-medium">Default template</span>
                  <span className="block text-[11px] text-muted-foreground">
                    Clears the previous default for this marketplace + game scope.
                  </span>
                </span>
              </label>

              <div className="space-y-1">
                <Label className="text-xs">Listing format</Label>
                <select
                  value={draft.listingFormat ?? draft.listingType}
                  disabled={isBuiltin}
                  onChange={(e) => {
                    const value = e.target.value as StudioListingType;
                    updateDraft({ listingType: value, listingFormat: value });
                  }}
                  className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                >
                  <option value="fixed_price">Fixed Price / Buy It Now</option>
                  <option value="storefront">Storefront Product</option>
                  <option value="auction">Auction</option>
                </select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Image preference</Label>
                <select
                  value={draft.imagePreference}
                  disabled={isBuiltin}
                  onChange={(e) =>
                    updateDraft({ imagePreference: e.target.value as StudioImagePreference })
                  }
                  className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                >
                  <option value="scanned_first">Actual scanned photo first</option>
                  <option value="catalog_first">Catalog image first</option>
                  <option value="both">Both (scanned + catalog)</option>
                </select>
              </div>

              <div className="space-y-2 rounded-md border p-2">
                <p className="text-xs font-medium">Pricing fallback</p>
                <select
                  value={draft.pricingStrategy}
                  disabled={isBuiltin}
                  onChange={(e) =>
                    updateDraft({ pricingStrategy: e.target.value as StudioPricingStrategy })
                  }
                  className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                >
                  {(
                    Object.entries(STUDIO_PRICING_STRATEGY_LABELS) as Array<
                      [StudioPricingStrategy, string]
                    >
                  ).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[11px]">Adjustment</Label>
                    <Input
                      type="number"
                      step="0.01"
                      value={draft.pricingAdjustment}
                      disabled={isBuiltin || draft.pricingStrategy === "match_market"}
                      onChange={(e) =>
                        updateDraft({ pricingAdjustment: Number(e.target.value) || 0 })
                      }
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Minimum price</Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={draft.minPrice ?? ""}
                      disabled={isBuiltin}
                      onChange={(e) =>
                        updateDraft({
                          minPrice: e.target.value.trim() ? Number(e.target.value) : null,
                        })
                      }
                      className="h-8 text-xs"
                    />
                  </div>
                </div>
              </div>

              {!isBuiltin && (
                <div className="flex flex-wrap gap-2 border-t pt-3">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busyAction === (editingId === "new" ? "create" : `save-${editingId}`)}
                    onClick={() => void handleSave()}
                  >
                    {busyAction === (editingId === "new" ? "create" : `save-${editingId}`) ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    Save Template
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={closeEditor}>
                    Close
                  </Button>
                </div>
              )}
              {isBuiltin && (
                <div className="flex flex-wrap gap-2 border-t pt-3">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busyAction === `duplicate-${draft.id}`}
                    onClick={() => void runTemplateAction(draft.id, "duplicate")}
                  >
                    <Copy className="h-3.5 w-3.5" /> Duplicate to Edit
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={closeEditor}>
                    Close
                  </Button>
                </div>
              )}

              {!isBuiltin && availableVersions.length > 0 && (
                <div className="space-y-1.5 border-t pt-3">
                  <p className="flex items-center gap-1 text-xs font-medium">
                    <History className="h-3.5 w-3.5" /> Version History
                  </p>
                  {availableVersions.map((v) => (
                    <div
                      key={v.version}
                      className="flex items-center justify-between gap-2 rounded border px-2 py-1.5 text-[11px]"
                    >
                      <div>
                        <p className="font-medium">v{v.version}</p>
                        <p className="text-muted-foreground">
                          {v.savedAt ? new Date(v.savedAt).toLocaleString() : ""}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={busyAction === `restore_version-${draft.id}`}
                        onClick={() => void runTemplateAction(draft.id, "restore_version", v.version)}
                      >
                        {busyAction === `restore_version-${draft.id}` ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3 w-3" />
                        )}
                        Restore
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* CENTER: Template builder */}
          <Card className="shadow-xs">
            <CardHeader>
              <CardTitle className="text-sm">Template Builder</CardTitle>
              <CardDescription className="text-xs">
                Use variables like <code>{"{card_name}"}</code>, fallbacks like{" "}
                <code>{"{condition|Near Mint}"}</code>, and conditional sections like{" "}
                <code>{"{if_finish} - {finish}{endif}"}</code>. Missing values are omitted, never invented.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-md border bg-muted/20 p-2">
                <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                  Insert variable into:{" "}
                  {activeField === "titlePattern"
                    ? "Product title"
                    : activeField === "descriptionTemplate"
                      ? "Product description"
                      : activeField === "seoTitleTemplate"
                        ? "SEO title"
                        : "SEO description"}
                </p>
                <div className="flex flex-wrap gap-1">
                  {LISTING_TEMPLATE_VARIABLES.map((v) => (
                    <button
                      key={v.key}
                      type="button"
                      disabled={isBuiltin}
                      title={`${v.label} · example: ${v.example}`}
                      onClick={() => insertVariable(v.key)}
                      className="rounded border bg-background px-1.5 py-0.5 font-mono text-[10px] hover:bg-accent disabled:opacity-50"
                    >
                      {`{${v.key}}`}
                    </button>
                  ))}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  <button
                    type="button"
                    disabled={isBuiltin}
                    onClick={() =>
                      insertSnippet("titlePattern", "{if_finish} - {finish}{endif}")
                    }
                    className="rounded border bg-background px-1.5 py-0.5 text-[10px] hover:bg-accent disabled:opacity-50"
                  >
                    + conditional finish
                  </button>
                  <button
                    type="button"
                    disabled={isBuiltin}
                    onClick={() =>
                      insertSnippet("descriptionTemplate", "{if_finish}Finish: {finish}\n{endif}")
                    }
                    className="rounded border bg-background px-1.5 py-0.5 text-[10px] hover:bg-accent disabled:opacity-50"
                  >
                    + conditional finish line
                  </button>
                  <button
                    type="button"
                    disabled={isBuiltin}
                    onClick={() =>
                      insertSnippet("descriptionTemplate", "{if_rarity}Rarity: {rarity}\n{endif}")
                    }
                    className="rounded border bg-background px-1.5 py-0.5 text-[10px] hover:bg-accent disabled:opacity-50"
                  >
                    + conditional rarity line
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs">Product title</Label>
                  <span
                    className={`text-[11px] ${
                      titleLength > titleLimit ? "text-destructive" : "text-muted-foreground"
                    }`}
                  >
                    Generated: {titleLength}/{titleLimit} chars
                    {generated?.wasTruncated ? " (shortened)" : ""}
                  </span>
                </div>
                <Input
                  value={draft.titlePattern}
                  disabled={isBuiltin}
                  onFocus={() => setActiveField("titlePattern")}
                  onChange={(e) => updateDraft({ titlePattern: e.target.value })}
                  className="h-9 font-mono text-xs"
                />
                <p className="text-[11px] text-muted-foreground">
                  Title limit for {draft.marketplace === "shopify" ? "Shopify" : draft.marketplace === "all" ? "the selected marketplace" : "eBay"}:
                  {" "}
                  {draft.marketplace === "shopify" ? "255" : "80"} characters. Long titles are shortened automatically.
                </p>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-xs">Description format</Label>
                  <select
                    value={draft.descriptionFormat ?? "plain"}
                    disabled={isBuiltin || draft.marketplace === "all"}
                    onChange={(e) =>
                      updateDraft({
                        descriptionFormat: e.target.value === "html" ? "html" : "plain",
                      })
                    }
                    className="h-8 w-full rounded-md border bg-background px-2 text-xs disabled:opacity-60"
                  >
                    <option value="plain">Plain text</option>
                    <option value="html">HTML (eBay & Shopify supported)</option>
                  </select>
                  {draft.marketplace === "all" && (
                    <p className="text-[11px] text-muted-foreground">
                      Choose eBay or Shopify to enable HTML descriptions for their APIs.
                    </p>
                  )}
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Description character count</Label>
                  <div className="flex h-8 items-center rounded-md border bg-muted/20 px-2 text-xs text-muted-foreground">
                    {generated ? generated.description.length : draft.descriptionTemplate.length} / 5000
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Product description</Label>
                <textarea
                  rows={10}
                  value={draft.descriptionTemplate}
                  disabled={isBuiltin}
                  onFocus={() => setActiveField("descriptionTemplate")}
                  onChange={(e) => updateDraft({ descriptionTemplate: e.target.value })}
                  className="w-full rounded-md border bg-background px-2.5 py-2 font-mono text-xs"
                />
                <p className="text-[11px] text-muted-foreground">
                  Fallback syntax: <code>{"{card_number|N/A}"}</code> uses the fallback only when the field is missing.
                  Extra spaces left by omitted values are removed automatically.
                </p>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-xs">Shipping note</Label>
                  <Input
                    value={draft.shippingNote}
                    disabled={isBuiltin}
                    onChange={(e) => updateDraft({ shippingNote: e.target.value })}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Return policy note</Label>
                  <Input
                    value={draft.returnPolicy}
                    disabled={isBuiltin}
                    onChange={(e) => updateDraft({ returnPolicy: e.target.value })}
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              {/* eBay-specific fields */}
              {draft.marketplace === "ebay" && (
                <div className="space-y-3 rounded-md border p-3">
                  <div>
                    <p className="text-xs font-semibold">eBay Fields</p>
                    <p className="text-[11px] text-muted-foreground">
                      Only fields supported by the eBay Inventory API are shown. Leave policy IDs blank to inherit the
                      selling profile/default connection policies.
                    </p>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label className="text-xs">Category ID or hint</Label>
                      <Input
                        value={draft.categoryHint}
                        disabled={isBuiltin}
                        onChange={(e) => updateDraft({ categoryHint: e.target.value })}
                        placeholder="e.g. 183454 or CCG Individual Cards"
                        className="h-8 text-xs"
                      />
                      <p className="text-[10px] text-muted-foreground">
                        Numeric IDs override the profile category; text hints fall back to the profile category.
                      </p>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Condition description</Label>
                      <Input
                        value={draft.conditionDescription ?? ""}
                        disabled={isBuiltin}
                        onChange={(e) => updateDraft({ conditionDescription: e.target.value })}
                        placeholder="e.g. Near Mint, no visible whitening"
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label className="text-xs">Shipping policy ID</Label>
                      <Input
                        value={draft.shippingPolicyId ?? ""}
                        disabled={isBuiltin}
                        onChange={(e) => updateDraft({ shippingPolicyId: e.target.value })}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Return policy ID</Label>
                      <Input
                        value={draft.returnPolicyId ?? ""}
                        disabled={isBuiltin}
                        onChange={(e) => updateDraft({ returnPolicyId: e.target.value })}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Payment policy ID</Label>
                      <Input
                        value={draft.paymentPolicyId ?? ""}
                        disabled={isBuiltin}
                        onChange={(e) => updateDraft({ paymentPolicyId: e.target.value })}
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">Item specifics (aspects)</Label>
                      {!isBuiltin && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() =>
                            updateDraft({
                              itemSpecifics: [
                                ...(draft.itemSpecifics ?? []),
                                { name: "", value: "" } satisfies TemplateItemSpecific,
                              ],
                            })
                          }
                        >
                          <Plus className="h-3 w-3" /> Add row
                        </Button>
                      )}
                    </div>
                    {(draft.itemSpecifics ?? []).length === 0 && (
                      <p className="text-[11px] text-muted-foreground">
                        No extra item specifics. Core card aspects (Game, Card Name, Set, Card Number, Rarity, Finish,
                        Language, Condition) are added automatically.
                      </p>
                    )}
                    {(draft.itemSpecifics ?? []).map((entry, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <Input
                          value={entry.name}
                          disabled={isBuiltin}
                          placeholder="Aspect name (e.g. Graded)"
                          onChange={(e) => {
                            const next = [...(draft.itemSpecifics ?? [])];
                            next[idx] = { ...next[idx], name: e.target.value };
                            updateDraft({ itemSpecifics: next });
                          }}
                          className="h-8 text-xs"
                        />
                        <Input
                          value={entry.value}
                          disabled={isBuiltin}
                          placeholder="Value (e.g. {graded|No})"
                          onChange={(e) => {
                            const next = [...(draft.itemSpecifics ?? [])];
                            next[idx] = { ...next[idx], value: e.target.value };
                            updateDraft({ itemSpecifics: next });
                          }}
                          className="h-8 text-xs"
                        />
                        {!isBuiltin && (
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            className="text-destructive hover:text-destructive"
                            onClick={() => {
                              const next = [...(draft.itemSpecifics ?? [])];
                              next.splice(idx, 1);
                              updateDraft({ itemSpecifics: next });
                            }}
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Shopify-specific fields */}
              {draft.marketplace === "shopify" && (
                <div className="space-y-3 rounded-md border p-3">
                  <div>
                    <p className="text-xs font-semibold">Shopify Fields</p>
                    <p className="text-[11px] text-muted-foreground">
                      Only fields supported by the Shopify Admin API are shown. Collections are stored in DeckLedger
                      metadata and tags, since the current Shopify integration does not manage collection mutations.
                    </p>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label className="text-xs">Product type</Label>
                      <Input
                        value={draft.productType ?? ""}
                        disabled={isBuiltin}
                        onChange={(e) => updateDraft({ productType: e.target.value })}
                        placeholder="e.g. {game} Singles"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Vendor</Label>
                      <Input
                        value={draft.vendor ?? ""}
                        disabled={isBuiltin}
                        onChange={(e) => updateDraft({ vendor: e.target.value })}
                        placeholder="e.g. Lighthouse TCG"
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label className="text-xs">Tags (comma separated)</Label>
                      <Input
                        value={(draft.templateTags ?? []).join(", ")}
                        disabled={isBuiltin}
                        onChange={(e) => updateDraft({ templateTags: parseList(e.target.value) })}
                        placeholder="pokemon, single, {rarity}"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Collections (metadata/tags)</Label>
                      <Input
                        value={(draft.collections ?? []).join(", ")}
                        disabled={isBuiltin}
                        onChange={(e) => updateDraft({ collections: parseList(e.target.value) })}
                        placeholder="Pokemon Singles"
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label className="text-xs">SEO title template</Label>
                      <Input
                        value={draft.seoTitleTemplate ?? ""}
                        disabled={isBuiltin}
                        onFocus={() => setActiveField("seoTitleTemplate")}
                        onChange={(e) => updateDraft({ seoTitleTemplate: e.target.value })}
                        placeholder="Leave blank to use generated title"
                        className="h-8 font-mono text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Product status</Label>
                      <select
                        value={draft.productStatus ?? "active"}
                        disabled={isBuiltin}
                        onChange={(e) =>
                          updateDraft({ productStatus: e.target.value as TemplateProductStatus })
                        }
                        className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                      >
                        <option value="active">Active (published)</option>
                        <option value="draft">Draft</option>
                      </select>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">SEO description template</Label>
                    <textarea
                      rows={2}
                      value={draft.seoDescriptionTemplate ?? ""}
                      disabled={isBuiltin}
                      onFocus={() => setActiveField("seoDescriptionTemplate")}
                      onChange={(e) => updateDraft({ seoDescriptionTemplate: e.target.value })}
                      placeholder="Leave blank to use generated description"
                      className="w-full rounded-md border bg-background px-2.5 py-1.5 font-mono text-xs"
                    />
                    <p className="text-[10px] text-muted-foreground">
                      SEO title is trimmed to 70 characters; SEO description to 160 characters.
                    </p>
                  </div>
                  <label className="flex items-start gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={draft.inventoryTracking !== false}
                      disabled={isBuiltin}
                      onChange={(e) => updateDraft({ inventoryTracking: e.target.checked })}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="font-medium">Track inventory in Shopify</span>
                      <span className="block text-[10px] text-muted-foreground">
                        DeckLedger always keeps Shopify quantity synchronized from available inventory to prevent
                        overselling.
                      </span>
                    </span>
                  </label>
                </div>
              )}

              {draft.marketplace === "all" && (
                <div className="rounded-md border border-dashed p-3 text-[11px] text-muted-foreground">
                  Marketplace-specific fields are hidden because this template applies to all marketplaces. Set the
                  marketplace to eBay or Shopify to configure categories, item specifics, policies, product type, tags,
                  and SEO fields.
                </div>
              )}
            </CardContent>
          </Card>

          {/* RIGHT: Live preview */}
          <Card className="shadow-xs">
            <CardHeader>
              <CardTitle className="flex items-center justify-between gap-2 text-sm">
                <span>Live Preview</span>
                {previewLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
              </CardTitle>
              <CardDescription className="text-xs">
                Rendered from a real in-stock inventory record matching this template scope.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {previewError && (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertDescription className="text-xs">{previewError}</AlertDescription>
                </Alert>
              )}
              {!previewError && !preview && (
                <div className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                  {previewLoading
                    ? "Loading a real inventory card..."
                    : previewMessage ||
                      "No preview yet. Adjust the template scope or add in-stock inventory."}
                </div>
              )}
              {preview && generated && (
                <>
                  <div className="overflow-hidden rounded-md border bg-muted/20">
                    {preview.item.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={preview.item.imageUrl}
                        alt={preview.item.card_name}
                        className="mx-auto max-h-56 w-auto object-contain"
                      />
                    ) : (
                      <div className="flex h-40 items-center justify-center text-xs text-muted-foreground">
                        No card image on this inventory record
                      </div>
                    )}
                    <div className="border-t bg-background/80 p-2 text-[11px]">
                      <p className="font-medium">
                        {preview.item.card_name}
                        {preview.item.card_number ? ` · ${preview.item.card_number}` : ""}
                      </p>
                      <p className="text-muted-foreground">
                        {[preview.item.set_name, preview.item.condition, preview.item.finish]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      <p className="text-muted-foreground">
                        SKU {preview.item.sku} · Qty {preview.item.quantity} · Preview for{" "}
                        {preview.provider.toUpperCase()}
                        {preview.connectionLabel ? ` (${preview.connectionLabel})` : ""}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-medium text-muted-foreground">Generated title</p>
                      <Badge variant="outline" className="text-[10px]">
                        {generated.title.length}/{generated.titleLimit}
                      </Badge>
                    </div>
                    <p className="rounded-md border bg-background p-2 text-xs font-medium">
                      {generated.title}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <p className="text-[11px] font-medium text-muted-foreground">Generated description</p>
                    <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-md border bg-background p-2 font-sans text-[11px]">
                      {generated.description || "(empty)"}
                    </pre>
                    {generated.descriptionFormat === "html" && (
                      <p className="text-[10px] text-muted-foreground">
                        HTML description will be sent ({generated.descriptionHtml.length} chars).
                      </p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <p className="text-[11px] font-medium text-muted-foreground">
                      Marketplace details ({preview.provider.toUpperCase()})
                    </p>
                    <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-2 gap-y-1 rounded-md border bg-background p-2 text-[11px]">
                      {preview.provider === "shopify" ? (
                        <>
                          <dt className="text-muted-foreground">Product type</dt>
                          <dd>{generated.productType}</dd>
                          <dt className="text-muted-foreground">Vendor</dt>
                          <dd>{generated.vendor}</dd>
                          <dt className="text-muted-foreground">Status</dt>
                          <dd>{generated.productStatus}</dd>
                          <dt className="text-muted-foreground">Tags</dt>
                          <dd>{generated.tags.join(", ") || "—"}</dd>
                          <dt className="text-muted-foreground">Collections</dt>
                          <dd>{generated.collections.join(", ") || "—"}</dd>
                          <dt className="text-muted-foreground">SEO title</dt>
                          <dd>{generated.seoTitle}</dd>
                          <dt className="text-muted-foreground">SEO description</dt>
                          <dd>{generated.seoDescription}</dd>
                          <dt className="text-muted-foreground">Inventory tracking</dt>
                          <dd>{generated.inventoryTracking ? "Tracked (DeckLedger synced)" : "Off"}</dd>
                        </>
                      ) : (
                        <>
                          <dt className="text-muted-foreground">Category</dt>
                          <dd>
                            {generated.categoryHint}
                            {/^\d+$/.test(generated.categoryHint) ? " (API category ID)" : " (profile fallback)"}
                          </dd>
                          <dt className="text-muted-foreground">Listing format</dt>
                          <dd>{generated.listingFormat}</dd>
                          <dt className="text-muted-foreground">Condition notes</dt>
                          <dd>{generated.conditionDescription || "—"}</dd>
                          <dt className="text-muted-foreground">Item specifics</dt>
                          <dd>
                            {generated.itemSpecifics.length > 0
                              ? generated.itemSpecifics.map((s) => `${s.name}: ${s.value}`).join("; ")
                              : "Core aspects auto-added"}
                          </dd>
                          <dt className="text-muted-foreground">Policies</dt>
                          <dd>
                            {[
                              generated.shippingPolicyId ? "Shipping override" : null,
                              generated.returnPolicyId ? "Return override" : null,
                              generated.paymentPolicyId ? "Payment override" : null,
                            ]
                              .filter(Boolean)
                              .join(", ") || "Inherit profile policies"}
                          </dd>
                        </>
                      )}
                    </dl>
                  </div>

                  {generated.validationIssues.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[11px] font-medium text-muted-foreground">Validation</p>
                      {generated.validationIssues.map((issue, idx) => (
                        <div
                          key={idx}
                          className={`flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-[11px] ${
                            issue.severity === "error"
                              ? "border-destructive/40 bg-destructive/10 text-destructive"
                              : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                          }`}
                        >
                          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                          <span>{issue.message}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {generated.validationIssues.length === 0 && (
                    <div className="flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1.5 text-[11px] text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" /> No validation issues for this card.
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}
      <ConfirmationDialog
        open={deleteTarget !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDeleteTarget(null);
        }}
        title="Delete template?"
        description={
          deleteTarget
            ? `Delete template "${deleteTarget.name}"? This cannot be undone.`
            : "This cannot be undone."
        }
        confirmLabel="Delete template"
        destructive
        busy={deleteTarget !== null && busyAction === `delete-${deleteTarget.id}`}
        onConfirm={() => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (target) void handleDelete(target, true);
        }}
      />
    </div>
  );
}
