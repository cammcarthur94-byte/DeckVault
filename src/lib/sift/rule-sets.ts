import type {
  SiftRuleDraft,
  SiftRuleRecord,
  SiftRuleSet,
  SiftRuleSetManifest,
  SiftRuleSetVersion,
} from "@/lib/sift/types";

export const SIFT_RULE_SETS_METADATA_KEY = "deckledger_sift_rule_sets";

export const DEFAULT_RULE_SET_ID = "default";
export const DEFAULT_RULE_SET_NAME = "Default Rule Set";
export const MAX_VERSIONS_PER_SET = 3;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function slugId(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeVersion(raw: unknown): SiftRuleSetVersion | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = slugId(rec.id);
  const createdAt =
    typeof rec.createdAt === "string" ? rec.createdAt : new Date().toISOString();
  if (!id || !Array.isArray(rec.rules)) return null;
  const rules: SiftRuleDraft[] = [];
  for (const item of rec.rules) {
    const r = asRecord(item);
    if (!r || typeof r.name !== "string" || !Array.isArray(r.conditions)) continue;
    if (!Array.isArray(r.actions)) continue;
    rules.push({
      name: r.name,
      description: typeof r.description === "string" ? r.description : null,
      is_active: r.is_active !== false,
      is_template: r.is_template === true,
      priority: typeof r.priority === "number" ? r.priority : 100,
      logic_operator: r.logic_operator === "OR" ? "OR" : "AND",
      conditions: r.conditions as SiftRuleDraft["conditions"],
      actions: r.actions as SiftRuleDraft["actions"],
    });
  }
  return {
    id,
    createdAt,
    label: typeof rec.label === "string" ? rec.label : "Saved version",
    rules,
  };
}

export function normalizeRuleSets(
  raw: unknown,
  existingRuleIds: string[]
): SiftRuleSetManifest {
  const rec = asRecord(raw);
  const rawSets = Array.isArray(rec?.sets) ? rec!.sets : [];
  const sets: SiftRuleSet[] = [];
  const usedIds = new Set<string>();

  for (const item of rawSets) {
    const s = asRecord(item);
    if (!s) continue;
    const id = slugId(s.id) || `set_${sets.length + 1}`;
    if (usedIds.has(id)) continue;
    usedIds.add(id);
    const name =
      typeof s.name === "string" && s.name.trim()
        ? s.name.trim().slice(0, 80)
        : "Rule Set";
    const ruleIds: string[] = Array.isArray(s.ruleIds)
      ? Array.from(
          new Set(
            s.ruleIds.filter(
              (x): x is string => typeof x === "string" && x.trim().length > 0
            )
          )
        )
      : [];
    const assignedWorkflows: string[] = Array.isArray(s.assignedWorkflows)
      ? s.assignedWorkflows.filter((x): x is string => typeof x === "string")
      : [];
    const versions = Array.isArray(s.versions)
      ? (s.versions
          .map(normalizeVersion)
          .filter((v): v is SiftRuleSetVersion => v !== null)
          .slice(0, MAX_VERSIONS_PER_SET))
      : [];
    sets.push({
      id,
      name,
      description: typeof s.description === "string" ? s.description : "",
      isEnabled: s.isEnabled !== false,
      isTemplate: s.isTemplate === true,
      assignedWorkflows,
      ruleIds,
      versions,
    });
  }

  // Every existing saved rule must belong to a set, so legacy rules are
  // preserved and never disappear after this upgrade.
  const assigned = new Set<string>();
  for (const set of sets) {
    set.ruleIds = set.ruleIds.filter((ruleId) => {
      if (assigned.has(ruleId)) return false;
      assigned.add(ruleId);
      return true;
    });
  }
  const existingSet = new Set(existingRuleIds);
  const orphaned = existingRuleIds.filter((id) => !assigned.has(id));
  if (orphaned.length > 0 || sets.length === 0) {
    let defaultSet = sets.find((s) => s.id === DEFAULT_RULE_SET_ID);
    if (!defaultSet) {
      defaultSet = sets[0];
    }
    if (!defaultSet) {
      defaultSet = {
        id: DEFAULT_RULE_SET_ID,
        name: DEFAULT_RULE_SET_NAME,
        description: "Rules that existed before rule sets were added.",
        isEnabled: true,
        isTemplate: false,
        assignedWorkflows: [],
        ruleIds: [],
        versions: [],
      };
      sets.unshift(defaultSet);
    }
    for (const id of orphaned) {
      if (existingSet.has(id) && !defaultSet.ruleIds.includes(id)) {
        defaultSet.ruleIds.push(id);
      }
    }
  }

  // Drop references to rules that no longer exist.
  for (const set of sets) {
    set.ruleIds = set.ruleIds.filter((id) => existingSet.has(id));
  }

  const requestedActive = slugId(rec?.activeSetId);
  const activeSetId = sets.some((s) => s.id === requestedActive)
    ? requestedActive
    : sets[0].id;

  return { activeSetId, sets };
}

export function extractRuleSetsFromMetadata(
  userMetadata: Record<string, unknown> | undefined,
  businessId: string
): unknown {
  const map = asRecord(userMetadata?.[SIFT_RULE_SETS_METADATA_KEY]);
  if (!map) return null;
  return map[businessId] ?? null;
}

export function buildRuleSetsMetadata(
  userMetadata: Record<string, unknown> | undefined,
  businessId: string,
  manifest: SiftRuleSetManifest
): Record<string, unknown> {
  const existing = asRecord(userMetadata?.[SIFT_RULE_SETS_METADATA_KEY]);
  return {
    ...(existing ?? {}),
    [businessId]: manifest,
  };
}

export function newRuleSetId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `set_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `set_${Math.random().toString(36).slice(2, 14)}`;
}

export function newLocalRuleId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `local_${crypto.randomUUID()}`;
  }
  return `local_${Math.random().toString(36).slice(2)}_${Date.now()}`;
}

export function nextPriority(index: number): number {
  return (index + 1) * 10;
}

export function snapshotRuleForVersion(rule: SiftRuleRecord): SiftRuleDraft {
  return {
    name: rule.name,
    description: rule.description,
    is_active: rule.is_active,
    is_template: rule.is_template,
    priority: rule.priority,
    logic_operator: rule.logic_operator,
    conditions: rule.conditions,
    actions: rule.actions,
  };
}

export function buildVersionSnapshot(
  rules: SiftRuleRecord[],
  label?: string
): SiftRuleSetVersion {
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? `ver_${crypto.randomUUID().slice(0, 10)}`
      : `ver_${Date.now().toString(36)}`;
  return {
    id,
    createdAt: new Date().toISOString(),
    label: label ?? `Saved ${new Date().toLocaleString()}`,
    rules: rules.map(snapshotRuleForVersion),
  };
}

export function rulesForSet(
  allRules: SiftRuleRecord[],
  set: Pick<SiftRuleSet, "ruleIds">
): SiftRuleRecord[] {
  const byId = new Map(allRules.map((r) => [r.id, r]));
  return set.ruleIds
    .map((id) => byId.get(id))
    .filter((r): r is SiftRuleRecord => Boolean(r))
    .map((r, index) => ({ ...r, priority: nextPriority(index) }));
}

export function orderSetRulesByPriority(
  rules: SiftRuleRecord[],
  set: Pick<SiftRuleSet, "ruleIds">
): SiftRuleRecord[] {
  const order = new Map(set.ruleIds.map((id, i) => [id, i]));
  return [...rules].sort(
    (a, b) =>
      (order.get(a.id) ?? 9999) - (order.get(b.id) ?? 9999) ||
      a.priority - b.priority
  );
}
