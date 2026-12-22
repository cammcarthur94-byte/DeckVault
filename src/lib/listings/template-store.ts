/**
 * Pure persistence helpers for saved listing templates stored in auth user
 * metadata. Kept free of Supabase imports so versions, defaults, and duplicate
 * behavior can be tested directly.
 */

import {
  isBuiltinTemplate,
  normalizeSavedTemplate,
  type SavedListingTemplate,
  type TemplateVersion,
} from "@/lib/listings/templates";

export const TEMPLATES_METADATA_KEY = "deckledger_listing_templates";
export const MAX_SAVED_TEMPLATES = 60;
export const MAX_TEMPLATE_VERSIONS = 10;

function scopeKey(tpl: Pick<SavedListingTemplate, "marketplace" | "gameSlug">): string {
  return `${(tpl.marketplace || "all").toLowerCase()}|${(tpl.gameSlug || "all").toLowerCase()}`;
}

function snapshotOf(tpl: SavedListingTemplate): Omit<SavedListingTemplate, "versions" | "currentVersion"> {
  const snapshot: Partial<SavedListingTemplate> = { ...tpl };
  delete snapshot.versions;
  delete snapshot.currentVersion;
  return snapshot as Omit<SavedListingTemplate, "versions" | "currentVersion">;
}

function makeVersion(tpl: SavedListingTemplate, savedAt: string): TemplateVersion {
  return {
    version: Math.max(1, Number(tpl.currentVersion ?? 1) || 1),
    savedAt,
    snapshot: snapshotOf(tpl),
  };
}

function withBoundedVersions(versions: TemplateVersion[]): TemplateVersion[] {
  return versions.slice(-MAX_TEMPLATE_VERSIONS);
}

export function extractBusinessTemplatesFromMeta(
  userMetadata: Record<string, unknown> | undefined,
  businessId: string
): SavedListingTemplate[] {
  const all = userMetadata?.[TEMPLATES_METADATA_KEY];
  if (!all || typeof all !== "object") return [];
  const list = (all as Record<string, unknown>)[businessId];
  if (!Array.isArray(list)) return [];
  return list
    .filter(
      (t): t is Partial<SavedListingTemplate> & { id: string; name: string } =>
        Boolean(t && typeof t === "object" && typeof (t as SavedListingTemplate).id === "string")
    )
    .map((t) => normalizeSavedTemplate(t))
    .filter((t) => !isBuiltinTemplate(t));
}

export function clearOtherDefaults(
  templates: SavedListingTemplate[],
  target: Pick<SavedListingTemplate, "id" | "marketplace" | "gameSlug">
): SavedListingTemplate[] {
  const key = scopeKey(target);
  return templates.map((tpl) => {
    if (tpl.id === target.id) return tpl;
    if (isBuiltinTemplate(tpl)) return tpl;
    if (scopeKey(tpl) !== key) return tpl;
    return { ...tpl, isDefault: false };
  });
}

export function createTemplateRecord(
  input: Partial<SavedListingTemplate> & { id: string; name: string },
  nowIso: string
): SavedListingTemplate {
  const normalized = normalizeSavedTemplate({
    ...input,
    id: input.id,
    name: input.name,
    isBuiltin: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    currentVersion: 1,
    versions: [],
  });
  return normalized;
}

export function insertTemplateRecord(
  existing: SavedListingTemplate[],
  input: Partial<SavedListingTemplate> & { id: string; name: string },
  nowIso: string
): { templates: SavedListingTemplate[]; template: SavedListingTemplate } {
  const template = createTemplateRecord(input, nowIso);
  let next = [template, ...existing.filter((t) => t.id !== template.id)];
  if (template.isDefault) {
    next = clearOtherDefaults(next, template);
  }
  return {
    template,
    templates: next.slice(0, MAX_SAVED_TEMPLATES),
  };
}

export function updateTemplateRecord(
  existing: SavedListingTemplate[],
  id: string,
  patch: Partial<SavedListingTemplate>,
  nowIso: string
): { templates: SavedListingTemplate[]; template: SavedListingTemplate | null; error?: string } {
  const current = existing.find((t) => t.id === id);
  if (!current) return { templates: existing, template: null, error: "Template not found." };
  if (isBuiltinTemplate(current)) {
    return {
      templates: existing,
      template: null,
      error: "Built-in templates are read-only. Duplicate this template to customize it.",
    };
  }

  const versions = withBoundedVersions([
    ...(current.versions ?? []),
    makeVersion(current, nowIso),
  ]);
  const nextVersion = Math.max(1, Number(current.currentVersion ?? 1) || 1) + 1;

  const updated = normalizeSavedTemplate({
    ...current,
    ...patch,
    id: current.id,
    isBuiltin: false,
    createdAt: current.createdAt,
    updatedAt: nowIso,
    currentVersion: nextVersion,
    versions,
  });

  let next = existing.map((t) => (t.id === id ? updated : t));
  if (updated.isDefault) {
    next = clearOtherDefaults(next, updated);
  }
  return { templates: next, template: updated };
}

export function duplicateTemplateRecord(
  existing: SavedListingTemplate[],
  sourceId: string,
  newId: string,
  nowIso: string,
  builtinTemplates: readonly SavedListingTemplate[] = []
): { templates: SavedListingTemplate[]; template: SavedListingTemplate | null; error?: string } {
  const source =
    existing.find((t) => t.id === sourceId) ??
    builtinTemplates.find((t) => t.id === sourceId);
  if (!source) return { templates: existing, template: null, error: "Template not found." };
  const baseName = source.name.length > 70 ? source.name.slice(0, 70).trim() : source.name;
  const copy = createTemplateRecord(
    {
      ...snapshotOf(normalizeSavedTemplate(source)),
      id: newId,
      name: `${baseName} (Copy)`,
      isDefault: false,
      isBuiltin: false,
      createdAt: nowIso,
      updatedAt: nowIso,
      currentVersion: 1,
      versions: [],
    },
    nowIso
  );
  return {
    template: copy,
    templates: [copy, ...existing].slice(0, MAX_SAVED_TEMPLATES),
  };
}

export function setDefaultTemplateRecord(
  existing: SavedListingTemplate[],
  id: string,
  nowIso: string
): { templates: SavedListingTemplate[]; template: SavedListingTemplate | null; error?: string } {
  const current = existing.find((t) => t.id === id);
  if (!current) return { templates: existing, template: null, error: "Template not found." };
  if (isBuiltinTemplate(current)) {
    return {
      templates: existing,
      template: null,
      error: "Duplicate a built-in template to make it your default.",
    };
  }
  const updated = { ...current, isDefault: true, updatedAt: nowIso };
  let next = existing.map((t) => (t.id === id ? updated : t));
  next = clearOtherDefaults(next, updated);
  return { templates: next, template: updated };
}

export function restoreTemplateVersionRecord(
  existing: SavedListingTemplate[],
  id: string,
  version: number,
  nowIso: string
): { templates: SavedListingTemplate[]; template: SavedListingTemplate | null; error?: string } {
  const current = existing.find((t) => t.id === id);
  if (!current) return { templates: existing, template: null, error: "Template not found." };
  if (isBuiltinTemplate(current)) {
    return {
      templates: existing,
      template: null,
      error: "Built-in templates are read-only.",
    };
  }
  const target = (current.versions ?? []).find((v) => Number(v.version) === Number(version));
  if (!target) {
    return { templates: existing, template: null, error: "Template version not found." };
  }

  const versions = withBoundedVersions([
    ...(current.versions ?? []),
    makeVersion(current, nowIso),
  ]);
  const restored = normalizeSavedTemplate({
    ...current,
    ...target.snapshot,
    id: current.id,
    isBuiltin: false,
    isDefault: current.isDefault,
    createdAt: current.createdAt,
    updatedAt: nowIso,
    currentVersion: Math.max(1, Number(current.currentVersion ?? 1) || 1) + 1,
    versions,
  });

  let next = existing.map((t) => (t.id === id ? restored : t));
  if (restored.isDefault) {
    next = clearOtherDefaults(next, restored);
  }
  return { templates: next, template: restored };
}
