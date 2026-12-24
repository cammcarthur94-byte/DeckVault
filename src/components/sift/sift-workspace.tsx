"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  FlaskConical,
  Layers,
  Loader2,
  Play,
  Plus,
  Save,
  Settings2,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import type {
  SiftActionType,
  SiftCatalogOptions,
  SiftConflict,
  SiftEvaluationResult,
  SiftRuleDraft,
  SiftRuleRecord,
  SiftRuleSet,
  SiftRuleSetManifest,
  SiftSummary,
  SiftTargetCard,
} from "@/lib/sift/types";
import { SIFT_ACTION_LABELS, SIFT_WORKFLOW_OPTIONS } from "@/lib/sift/types";
import {
  SIFT_RULE_SET_TEMPLATES,
  SIFT_RULE_TEMPLATES,
  type SiftRuleSetTemplate,
  type SiftRuleTemplate,
} from "@/lib/sift/templates";
import {
  MAX_VERSIONS_PER_SET,
  buildVersionSnapshot,
  newLocalRuleId,
  newRuleSetId,
  nextPriority,
  rulesForSet,
} from "@/lib/sift/rule-sets";
import {
  createDefaultRuleDraft,
  normalizeRuleForSave,
  validateRuleDraft,
  withSequentialPriorities,
} from "@/lib/sift/builder";
import { RuleCard } from "@/components/sift/rule-card";
import { RuleSimulator } from "@/components/sift/rule-simulator";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";

interface SessionSummaryOption {
  id: string;
  name: string;
  total_items: number;
}

interface SiftWorkspaceProps {
  initialRules: SiftRuleRecord[];
  initialRuleSets: SiftRuleSetManifest;
  initialConflicts?: SiftConflict[];
  sessions: SessionSummaryOption[];
  catalogOptions: SiftCatalogOptions;
  businessName: string;
}

interface EnrichedEvalRow {
  card: SiftTargetCard;
  evaluation: SiftEvaluationResult;
}

function draftFromSet(
  allRules: SiftRuleRecord[],
  set: SiftRuleSet
): SiftRuleRecord[] {
  return rulesForSet(allRules, set);
}

function comparableRules(rules: SiftRuleDraft[]): string {
  return JSON.stringify(
    rules.map((r, index) => ({
      id: r.id && !r.id.startsWith("local_") ? r.id : "new",
      name: r.name,
      description: r.description,
      is_active: r.is_active,
      is_template: r.is_template,
      priority: r.priority ?? nextPriority(index),
      logic_operator: r.logic_operator,
      conditions: r.conditions,
      actions: r.actions,
    }))
  );
}

function uniqueSetName(
  base: string,
  sets: SiftRuleSet[],
  ignoreId?: string
): string {
  let name = base.trim() || "Rule Set";
  let counter = 2;
  while (sets.some((s) => s.name === name && s.id !== ignoreId)) {
    name = `${base.trim() || "Rule Set"} ${counter}`;
    counter += 1;
  }
  return name;
}

export function SiftWorkspace({
  initialRules,
  initialRuleSets,
  sessions,
  catalogOptions,
  businessName,
}: SiftWorkspaceProps) {
  const initialSet =
    initialRuleSets.sets.find((s) => s.id === initialRuleSets.activeSetId) ??
    initialRuleSets.sets[0];
  const initialDraft = draftFromSet(initialRules, initialSet);

  const [allRules, setAllRules] = useState<SiftRuleRecord[]>(initialRules);
  const [manifest, setManifest] = useState<SiftRuleSetManifest>(initialRuleSets);
  const [selectedSetId, setSelectedSetId] = useState(initialRuleSets.activeSetId);
  const [draft, setDraft] = useState<SiftRuleRecord[]>(initialDraft);
  const [savedSnapshot, setSavedSnapshot] = useState(() =>
    comparableRules(initialDraft)
  );
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [testSignal, setTestSignal] = useState(0);

  const [showSetSettings, setShowSetSettings] = useState(false);
  const [setDetailsState, setSetDetailsState] = useState({
    setId: initialSet.id,
    name: initialSet.name,
    description: initialSet.description,
  });
  const [confirmDeleteSet, setConfirmDeleteSet] = useState(false);
  const [confirmVersionId, setConfirmVersionId] = useState<string | null>(null);

  const [manualSessionId, setManualSessionId] = useState(sessions[0]?.id ?? "");
  const [manualRows, setManualRows] = useState<EnrichedEvalRow[]>([]);
  const [manualSummary, setManualSummary] = useState<SiftSummary | null>(null);
  const [manualBusy, setManualBusy] = useState(false);

  const selectedSet =
    manifest.sets.find((s) => s.id === selectedSetId) ?? manifest.sets[0];
  const tabSelectedSetId = selectedSet.id;

  const dirty = comparableRules(draft) !== savedSnapshot;
  const ruleErrors = draft.map((rule) => ({
    id: rule.id,
    errors: validateRuleDraft(rule),
  }));
  const hasErrors = ruleErrors.some((r) => r.errors.length > 0);
  const activeRulesCount = draft.filter((r) => r.is_active).length;

  const setItems = useMemo(
    () =>
      Object.fromEntries(
        manifest.sets.map((s) => [
          s.id,
          `${s.name}${s.isEnabled ? "" : " (disabled)"}`,
        ])
      ),
    [manifest.sets]
  );

  const manualSessionItems = useMemo(
    () =>
      Object.fromEntries(
        sessions.map((s) => [s.id, `${s.name} (${s.total_items} scans)`])
      ),
    [sessions]
  );

  // Show typed values while this set is selected; otherwise mirror the
  // selected set's saved values.
  const setNameInput =
    setDetailsState.setId === tabSelectedSetId
      ? setDetailsState.name
      : selectedSet.name;
  const setDescInput =
    setDetailsState.setId === tabSelectedSetId
      ? setDetailsState.description
      : selectedSet.description;

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  function updateDraft(next: SiftRuleDraft[]) {
    setDraft(withSequentialPriorities(next) as SiftRuleRecord[]);
    setNotice(null);
  }

  function updateRule(id: string, next: SiftRuleDraft) {
    updateDraft(draft.map((rule) => (rule.id === id ? (next as SiftRuleRecord) : rule)));
  }

  function confirmDiscard(): boolean {
    if (!dirty) return true;
    return window.confirm("Discard unsaved rule changes?");
  }

  async function saveManifest(
    nextManifest: SiftRuleSetManifest
  ): Promise<boolean> {
    try {
      const res = await fetch("/api/sift/rule-sets", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ manifest: nextManifest }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        setError(json?.error || "Could not save rule set settings.");
        return false;
      }
      setManifest((json.manifest as SiftRuleSetManifest) ?? nextManifest);
      return true;
    } catch {
      setError("Network error while saving rule set settings.");
      return false;
    }
  }

  async function handleSelectSet(id: string) {
    if (id === selectedSetId) return;
    if (!confirmDiscard()) return;
    const nextSet = manifest.sets.find((s) => s.id === id);
    if (!nextSet) return;
    const nextDraft = draftFromSet(allRules, nextSet);
    setSelectedSetId(id);
    setDraft(nextDraft);
    setSavedSnapshot(comparableRules(nextDraft));
    setExpandedIds(new Set());
    setShowSetSettings(false);
    setError(null);
    setNotice(null);
    const nextManifest = { ...manifest, activeSetId: id };
    setManifest(nextManifest);
    void saveManifest(nextManifest);
  }

  function handleAddRule() {
    const rule = createDefaultRuleDraft();
    updateDraft([...draft, rule as SiftRuleRecord]);
    setExpandedIds((prev) => new Set(prev).add(rule.id!));
  }

  function handleDuplicateRule(id: string) {
    const index = draft.findIndex((r) => r.id === id);
    if (index < 0) return;
    const source = draft[index];
    const copy: SiftRuleRecord = {
      ...source,
      id: newLocalRuleId(),
      name: `${source.name} (copy)`.slice(0, 120),
    };
    const next = [...draft];
    next.splice(index + 1, 0, copy);
    updateDraft(next);
    setExpandedIds((prev) => new Set(prev).add(copy.id));
  }

  function handleDeleteRule(id: string) {
    updateDraft(draft.filter((rule) => rule.id !== id));
    setExpandedIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  function handleMoveRule(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= draft.length) return;
    const next = [...draft];
    [next[index], next[target]] = [next[target], next[index]];
    updateDraft(next);
  }

  function handleDropOnRule(targetId: string) {
    if (!draggingId || draggingId === targetId) {
      setDraggingId(null);
      return;
    }
    const fromIndex = draft.findIndex((r) => r.id === draggingId);
    const toIndex = draft.findIndex((r) => r.id === targetId);
    if (fromIndex < 0 || toIndex < 0) {
      setDraggingId(null);
      return;
    }
    const next = [...draft];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    setDraggingId(null);
    updateDraft(next);
  }

  async function handleSaveChanges() {
    setError(null);
    setNotice(null);
    const invalidIds = ruleErrors.filter((r) => r.errors.length > 0).map((r) => r.id);
    if (invalidIds.length > 0) {
      setExpandedIds((prev) => new Set([...prev, ...invalidIds]));
      setError("Fix the highlighted rule errors before saving.");
      return;
    }
    setBusy(true);
    setBusyLabel("Saving rules...");
    try {
      const currentSet = selectedSet;
      const deletedIds = currentSet.ruleIds.filter(
        (id) => !draft.some((r) => r.id === id)
      );
      const payloadRules = draft.map((rule, index) => ({
        ...normalizeRuleForSave(rule),
        id: rule.id && !rule.id.startsWith("local_") ? rule.id : undefined,
        priority: nextPriority(index),
      }));
      const res = await fetch("/api/sift/rules/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rules: payloadRules, deletedIds }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        setError(json?.error || "Could not save rules.");
        return;
      }
      const savedRules = ((json.rules as SiftRuleRecord[] | undefined) ?? []).map(
        (rule, index) => ({ ...rule, priority: nextPriority(index) })
      );
      const previousRules = rulesForSet(allRules, currentSet);
      const versions =
        previousRules.length > 0
          ? [
              buildVersionSnapshot(
                previousRules,
                `Before save · ${new Date().toLocaleString()}`
              ),
              ...currentSet.versions,
            ].slice(0, MAX_VERSIONS_PER_SET)
          : currentSet.versions;
      const nextSet: SiftRuleSet = {
        ...currentSet,
        ruleIds: savedRules.map((r) => r.id),
        versions,
      };
      const nextManifest: SiftRuleSetManifest = {
        ...manifest,
        activeSetId: selectedSetId,
        sets: manifest.sets.map((s) => (s.id === selectedSetId ? nextSet : s)),
      };
      const oldSetIds = new Set(currentSet.ruleIds);
      setAllRules((prev) => [
        ...prev.filter(
          (r) => !oldSetIds.has(r.id) && !deletedIds.includes(r.id)
        ),
        ...savedRules,
      ]);
      setManifest(nextManifest);
      setDraft(savedRules);
      setSavedSnapshot(comparableRules(savedRules));
      setExpandedIds(new Set());
      const manifestOk = await saveManifest(nextManifest);
      setNotice(
        manifestOk
          ? `Saved ${savedRules.length} rule${savedRules.length === 1 ? "" : "s"} to "${currentSet.name}".`
          : "Rules saved. Rule set settings could not be synced; save again to retry."
      );
    } catch {
      setError("Network error while saving rules.");
    } finally {
      setBusy(false);
      setBusyLabel(null);
    }
  }

  async function updateSelectedSet(
    patch: Partial<SiftRuleSet>,
    successMessage?: string
  ): Promise<boolean> {
    const nextSet = { ...selectedSet, ...patch };
    const nextManifest: SiftRuleSetManifest = {
      ...manifest,
      sets: manifest.sets.map((s) => (s.id === selectedSetId ? nextSet : s)),
    };
    setManifest(nextManifest);
    const ok = await saveManifest(nextManifest);
    if (ok && successMessage) setNotice(successMessage);
    return ok;
  }

  async function handleSaveSetDetails() {
    setError(null);
    try {
      const ok = await updateSelectedSet(
        {
          name: setNameInput.trim() || selectedSet.name,
          description: setDescInput.trim(),
        },
        "Rule set name and description saved."
      );
      if (ok) {
        setSetDetailsState({
          setId: selectedSetId,
          name: setNameInput.trim() || selectedSet.name,
          description: setDescInput.trim(),
        });
      }
    } catch {
      setError("Network error while saving rule set settings.");
    }
  }

  async function handleNewSet() {
    if (busy) return;
    if (!confirmDiscard()) return;
    setBusy(true);
    setBusyLabel("Creating rule set...");
    setError(null);
    try {
      const id = newRuleSetId();
      const nextSet: SiftRuleSet = {
        id,
        name: uniqueSetName("New Rule Set", manifest.sets),
        description: "",
        isEnabled: true,
        isTemplate: false,
        assignedWorkflows: [],
        ruleIds: [],
        versions: [],
      };
      const nextManifest: SiftRuleSetManifest = {
        ...manifest,
        activeSetId: id,
        sets: [...manifest.sets, nextSet],
      };
      const ok = await saveManifest(nextManifest);
      if (!ok) return;
      setSelectedSetId(id);
      setDraft([]);
      setSavedSnapshot(comparableRules([]));
      setExpandedIds(new Set());
      setShowSetSettings(true);
      setNotice(`Created "${nextSet.name}". Add rules, then click Save Changes.`);
    } finally {
      setBusy(false);
      setBusyLabel(null);
    }
  }

  async function applyNewSetFromRules(
    baseName: string,
    description: string,
    workflows: string[],
    rules: SiftRuleDraft[],
    isTemplate = false
  ): Promise<boolean> {
    const payloadRules = rules.map((rule, index) => ({
      ...normalizeRuleForSave(rule),
      id: undefined,
      priority: nextPriority(index),
      is_template: false,
    }));
    const res = await fetch("/api/sift/rules/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rules: payloadRules, deletedIds: [] }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json) {
      setError(json?.error || "Could not copy rules into the new rule set.");
      return false;
    }
    const savedRules = ((json.rules as SiftRuleRecord[] | undefined) ?? []).map(
      (rule, index) => ({ ...rule, priority: nextPriority(index) })
    );
    const newSet: SiftRuleSet = {
      id: newRuleSetId(),
      name: uniqueSetName(baseName, manifest.sets),
      description,
      isEnabled: true,
      isTemplate,
      assignedWorkflows: workflows,
      ruleIds: savedRules.map((r) => r.id),
      versions: [],
    };
    const nextManifest: SiftRuleSetManifest = {
      ...manifest,
      activeSetId: newSet.id,
      sets: [...manifest.sets, newSet],
    };
    setAllRules((prev) => [...prev, ...savedRules]);
    const ok = await saveManifest(nextManifest);
    if (!ok) {
      await fetch("/api/sift/rules/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rules: [],
          deletedIds: savedRules.map((r) => r.id),
        }),
      }).catch(() => null);
      setAllRules((prev) =>
        prev.filter((r) => !savedRules.some((saved) => saved.id === r.id))
      );
      return false;
    }
    setSelectedSetId(newSet.id);
    setDraft(savedRules);
    setSavedSnapshot(comparableRules(savedRules));
    setExpandedIds(new Set());
    setShowSetSettings(false);
    return true;
  }

  async function handleDuplicateSet() {
    if (busy) return;
    if (dirty) {
      setError("Save or discard your changes before duplicating this rule set.");
      return;
    }
    setBusy(true);
    setBusyLabel("Duplicating rule set...");
    setError(null);
    try {
      const sourceRules = rulesForSet(allRules, selectedSet);
      const ok = await applyNewSetFromRules(
        `${selectedSet.name} Copy`,
        selectedSet.description,
        [...selectedSet.assignedWorkflows],
        sourceRules,
        false
      );
      if (ok) setNotice("Rule set duplicated. You are now editing the copy.");
    } catch {
      setError("Network error while duplicating the rule set.");
    } finally {
      setBusy(false);
      setBusyLabel(null);
    }
  }

  async function handleUseSetTemplate(template: SiftRuleSetTemplate) {
    if (busy) return;
    if (!confirmDiscard()) return;
    setBusy(true);
    setBusyLabel(`Creating "${template.name}"...`);
    setError(null);
    try {
      const rules: SiftRuleDraft[] = template.rules.map((rule) => ({
        name: rule.name,
        description: rule.description,
        is_active: true,
        is_template: false,
        priority: rule.priority,
        logic_operator: rule.logic_operator,
        conditions: rule.conditions.map((c) => ({ ...c })),
        actions: rule.actions.map((a) => ({ ...a })),
      }));
      const ok = await applyNewSetFromRules(
        template.name,
        template.description,
        [...template.workflows],
        rules
      );
      if (ok) {
        setNotice(
          `Created rule set "${template.name}" from template. Edit or test it, then save changes.`
        );
      }
    } catch {
      setError("Network error while creating the rule set from template.");
    } finally {
      setBusy(false);
      setBusyLabel(null);
    }
  }

  async function handleDuplicateSavedTemplate(templateSet: SiftRuleSet) {
    if (busy) return;
    if (!confirmDiscard()) return;
    setBusy(true);
    setBusyLabel(`Copying template "${templateSet.name}"...`);
    setError(null);
    try {
      const sourceRules = rulesForSet(allRules, templateSet);
      const ok = await applyNewSetFromRules(
        `${templateSet.name} Copy`,
        templateSet.description,
        [...templateSet.assignedWorkflows],
        sourceRules
      );
      if (ok) setNotice("Created a new rule set from your saved template.");
    } catch {
      setError("Network error while copying the template.");
    } finally {
      setBusy(false);
      setBusyLabel(null);
    }
  }

  async function handleDeleteSet() {
    if (busy) return;
    if (manifest.sets.length <= 1) {
      setError("Keep at least one rule set.");
      return;
    }
    if (!confirmDeleteSet) {
      setConfirmDeleteSet(true);
      return;
    }
    setConfirmDeleteSet(false);
    setBusy(true);
    setBusyLabel("Deleting rule set...");
    setError(null);
    try {
      const setToDelete = selectedSet;
      if (setToDelete.ruleIds.length > 0) {
        const res = await fetch("/api/sift/rules/bulk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rules: [], deletedIds: setToDelete.ruleIds }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          setError(json?.error || "Could not delete the rules in this set.");
          return;
        }
      }
      const remaining = manifest.sets.filter((s) => s.id !== selectedSetId);
      const previousAllRules = allRules;
      const remainingRules = previousAllRules.filter(
        (r) => !setToDelete.ruleIds.includes(r.id)
      );
      const nextManifest: SiftRuleSetManifest = {
        ...manifest,
        activeSetId: remaining[0].id,
        sets: remaining,
      };
      setAllRules(remainingRules);
      const ok = await saveManifest(nextManifest);
      if (!ok) {
        setAllRules(previousAllRules);
        return;
      }
      const nextDraft = draftFromSet(remainingRules, remaining[0]);
      setSelectedSetId(remaining[0].id);
      setDraft(nextDraft);
      setSavedSnapshot(comparableRules(nextDraft));
      setExpandedIds(new Set());
      setShowSetSettings(false);
      setNotice(`Deleted rule set "${setToDelete.name}".`);
    } catch {
      setError("Network error while deleting the rule set.");
    } finally {
      setBusy(false);
      setBusyLabel(null);
    }
  }

  async function handleRestoreVersion(versionId: string) {
    if (busy) return;
    if (dirty && !window.confirm("Discard unsaved changes and restore this version?")) {
      return;
    }
    const version = selectedSet.versions.find((v) => v.id === versionId);
    if (!version) return;
    setConfirmVersionId(null);
    setBusy(true);
    setBusyLabel("Restoring version...");
    setError(null);
    try {
      const currentIds = selectedSet.ruleIds;
      const payloadRules = version.rules.map((rule, index) => ({
        ...normalizeRuleForSave(rule),
        id: undefined,
        priority: nextPriority(index),
      }));
      const res = await fetch("/api/sift/rules/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rules: payloadRules, deletedIds: currentIds }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        setError(json?.error || "Could not restore this version.");
        return;
      }
      const savedRules = ((json.rules as SiftRuleRecord[] | undefined) ?? []).map(
        (rule, index) => ({ ...rule, priority: nextPriority(index) })
      );
      const currentSaved = rulesForSet(allRules, selectedSet);
      const versions =
        currentSaved.length > 0
          ? [
              buildVersionSnapshot(
                currentSaved,
                `Before restore · ${new Date().toLocaleString()}`
              ),
              ...selectedSet.versions,
            ].slice(0, MAX_VERSIONS_PER_SET)
          : selectedSet.versions;
      const nextSet: SiftRuleSet = {
        ...selectedSet,
        ruleIds: savedRules.map((r) => r.id),
        versions,
      };
      const nextManifest: SiftRuleSetManifest = {
        ...manifest,
        activeSetId: selectedSetId,
        sets: manifest.sets.map((s) => (s.id === selectedSetId ? nextSet : s)),
      };
      const oldIds = new Set(currentIds);
      setAllRules((prev) => [
        ...prev.filter((r) => !oldIds.has(r.id)),
        ...savedRules,
      ]);
      setManifest(nextManifest);
      setDraft(savedRules);
      setSavedSnapshot(comparableRules(savedRules));
      setExpandedIds(new Set());
      const ok = await saveManifest(nextManifest);
      setNotice(
        ok
          ? `Restored version "${version.label}".`
          : "Version restored, but rule set settings could not be synced."
      );
    } catch {
      setError("Network error while restoring the version.");
    } finally {
      setBusy(false);
      setBusyLabel(null);
    }
  }

  function handleAddRuleTemplate(template: SiftRuleTemplate) {
    const rule: SiftRuleRecord = {
      id: newLocalRuleId(),
      name: template.name,
      description: template.description,
      is_active: true,
      is_template: false,
      priority: nextPriority(draft.length),
      logic_operator: template.logic_operator,
      conditions: template.conditions.map((c) => ({ ...c })),
      actions: template.actions.map((a) => ({ ...a })),
    };
    updateDraft([...draft, rule]);
    setExpandedIds((prev) => new Set(prev).add(rule.id));
    setNotice(
      `Added "${template.name}" to the draft. Click Save Changes to keep it.`
    );
  }

  async function handleEvaluateSession() {
    if (!manualSessionId) return;
    setManualBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/sift/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: manualSessionId,
          ruleSetId: selectedSetId,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        setError(json?.error || "Failed to evaluate scanning session.");
        return;
      }
      setManualRows((json.results as EnrichedEvalRow[] | undefined) ?? []);
      setManualSummary((json.summary as SiftSummary | undefined) ?? null);
    } catch {
      setError("Network error while evaluating the session.");
    } finally {
      setManualBusy(false);
    }
  }

  async function handleManualOverride(
    scanItemId: string,
    overrideAction: SiftActionType
  ) {
    setError(null);
    const res = await fetch("/api/sift/evaluate", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scanItemId, overrideAction }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      setError(json?.error || "Failed to save manual override.");
      return;
    }
    await handleEvaluateSession();
  }

  const savedTemplates = manifest.sets.filter(
    (s) => s.isTemplate && s.id !== tabSelectedSetId
  );

  return (
    <div className="space-y-3">
      <PageHeader
        title="Sifting Rules"
        description={`${businessName} · Build a complete sifting strategy on one screen. Rules run top to bottom by priority, and uncertain scans are always routed to manual review.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Sifting Rules" },
        ]}
        actions={
          <Button
            size="sm"
            variant="outline"
            className="h-9"
            nativeButton={false}
            render={<Link href="/listings/studio" />}
          >
            <Sparkles className="mr-1.5 h-3.5 w-3.5" />
            Listing Studio
          </Button>
        }
      />

      {/* Persistent toolbar */}
      <div className="sticky top-14 z-10 flex flex-col gap-2 rounded-lg border bg-background/95 px-2.5 py-2 shadow-xs backdrop-blur sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Label htmlFor="sift-rule-set" className="text-[11px] text-muted-foreground">
            Rule Set
          </Label>
          <Select
            items={setItems}
            value={selectedSetId}
            onValueChange={(v) => {
              if (v) void handleSelectSet(v);
            }}
          >
            <SelectTrigger
              id="sift-rule-set"
              className="h-8 w-full min-w-[180px] text-xs sm:w-56"
              aria-label="Select rule set"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {manifest.sets.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                  {s.isEnabled ? "" : " (disabled)"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 text-xs"
            onClick={() => void handleNewSet()}
            disabled={busy}
          >
            <Layers className="mr-1 h-3.5 w-3.5" />
            New Set
          </Button>
          <Button
            type="button"
            size="sm"
            variant={showSetSettings ? "secondary" : "ghost"}
            className="h-8 text-xs"
            onClick={() => setShowSetSettings((prev) => !prev)}
          >
            <Settings2 className="mr-1 h-3.5 w-3.5" />
            Set Settings
          </Button>
          {dirty && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-200">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              Unsaved changes
            </span>
          )}
          {!selectedSet.isEnabled && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
              Set disabled
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            onClick={handleAddRule}
            disabled={busy}
          >
            <Plus className="mr-1 h-3.5 w-3.5" />
            Add Rule
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-8 text-xs"
            onClick={() => void handleSaveChanges()}
            disabled={busy}
          >
            {busy && busyLabel?.startsWith("Saving") ? (
              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="mr-1 h-3.5 w-3.5" />
            )}
            Save Changes
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            onClick={() => setTestSignal((n) => n + 1)}
            disabled={draft.length === 0}
          >
            <FlaskConical className="mr-1 h-3.5 w-3.5" />
            Test Rules
          </Button>
          {busy && (
            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" />
              {busyLabel ?? "Working..."}
            </span>
          )}
        </div>
      </div>

      {error && (
        <Alert variant="destructive" className="py-2">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
      {notice && (
        <Alert className="py-2">
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription className="text-xs">{notice}</AlertDescription>
        </Alert>
      )}

      {/* Rule set settings panel (inline, no modal) */}
      {showSetSettings && (
        <Card className="shadow-xs">
          <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
            <div>
              <CardTitle className="text-sm font-semibold">
                Rule Set Settings
              </CardTitle>
              <CardDescription className="text-xs">
                Name, enable, assign to scanning workflows, duplicate, save as
                template, or restore a previous version.
              </CardDescription>
            </div>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label="Close rule set settings"
              onClick={() => setShowSetSettings(false)}
            >
              <ChevronDown className="h-4 w-4 rotate-180" />
            </Button>
          </CardHeader>
          <CardContent className="space-y-3 pt-0">
            <div className="grid gap-2 sm:grid-cols-12">
              <div className="space-y-1 sm:col-span-4">
                <Label htmlFor="sift-set-name" className="text-[11px]">
                  Set Name
                </Label>
                <Input
                  id="sift-set-name"
                  className="h-8 text-xs"
                  value={setNameInput}
                  onChange={(e) =>
                    setSetDetailsState({
                      setId: selectedSetId,
                      name: e.target.value,
                      description: setDescInput,
                    })
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleSaveSetDetails();
                    }
                  }}
                />
              </div>
              <div className="space-y-1 sm:col-span-6">
                <Label htmlFor="sift-set-desc" className="text-[11px]">
                  Description
                </Label>
                <Input
                  id="sift-set-desc"
                  className="h-8 text-xs"
                  value={setDescInput}
                  onChange={(e) =>
                    setSetDetailsState({
                      setId: selectedSetId,
                      name: setNameInput,
                      description: e.target.value,
                    })
                  }
                  placeholder="What is this rule set for?"
                />
              </div>
              <div className="flex items-end sm:col-span-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 w-full text-xs"
                  disabled={busy}
                  onClick={() => void handleSaveSetDetails()}
                >
                  Save Details
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 rounded-md border bg-muted/20 px-2.5 py-2">
              <div className="flex items-center gap-2">
                <Switch
                  checked={selectedSet.isEnabled}
                  onCheckedChange={(checked) => {
                    void updateSelectedSet(
                      { isEnabled: checked },
                      checked
                        ? `Rule set "${selectedSet.name}" enabled.`
                        : `Rule set "${selectedSet.name}" disabled.`
                    );
                  }}
                  aria-label="Enable rule set"
                />
                <span className="text-xs">
                  {selectedSet.isEnabled ? "Rule set enabled" : "Rule set disabled (excluded from evaluation)"}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-muted-foreground">
                  Assigned workflows:
                </span>
                {SIFT_WORKFLOW_OPTIONS.map((wf) => {
                  const checked = selectedSet.assignedWorkflows.includes(wf.value);
                  return (
                    <label
                      key={wf.value}
                      className="inline-flex cursor-pointer items-center gap-1 rounded border bg-background px-1.5 py-0.5 text-[11px]"
                    >
                      <input
                        type="checkbox"
                        className="h-3 w-3 accent-primary"
                        checked={checked}
                        onChange={() => {
                          const next = checked
                            ? selectedSet.assignedWorkflows.filter(
                                (w) => w !== wf.value
                              )
                            : [...selectedSet.assignedWorkflows, wf.value];
                          void updateSelectedSet(
                            { assignedWorkflows: next },
                            "Workflow assignment saved."
                          );
                        }}
                      />
                      {wf.label}
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={busy || dirty}
                title={
                  dirty
                    ? "Save or discard changes before duplicating this set"
                    : "Create a copy of this rule set and its rules"
                }
                onClick={() => void handleDuplicateSet()}
              >
                Duplicate Set
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={busy || selectedSet.isTemplate}
                onClick={() =>
                  void updateSelectedSet(
                    { isTemplate: true },
                    "Saved as a reusable template. Find it under Rule Templates."
                  )
                }
              >
                {selectedSet.isTemplate ? "Saved as Template" : "Save as Template"}
              </Button>
              {confirmDeleteSet ? (
                <span className="inline-flex flex-wrap items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/5 px-2 py-1 text-[11px]">
                  Delete &ldquo;{selectedSet.name}&rdquo; and its{" "}
                  {selectedSet.ruleIds.length} saved rule
                  {selectedSet.ruleIds.length === 1 ? "" : "s"}?
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => setConfirmDeleteSet(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="destructive"
                    disabled={busy}
                    onClick={() => void handleDeleteSet()}
                  >
                    Confirm Delete
                  </Button>
                </span>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  disabled={busy || manifest.sets.length <= 1}
                  title={
                    manifest.sets.length <= 1
                      ? "Keep at least one rule set"
                      : "Delete this rule set and its rules"
                  }
                  onClick={() => setConfirmDeleteSet(true)}
                >
                  Delete Set
                </Button>
              )}
            </div>

            {selectedSet.versions.length > 0 && (
              <div className="space-y-1.5 rounded-md border p-2">
                <p className="text-[11px] font-medium text-muted-foreground">
                  Previous Versions ({selectedSet.versions.length})
                </p>
                {selectedSet.versions.map((version) => (
                  <div
                    key={version.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border bg-background px-2 py-1 text-[11px]"
                  >
                    <span className="min-w-0 truncate">
                      {version.label} · {version.rules.length} rule
                      {version.rules.length === 1 ? "" : "s"}
                    </span>
                    {confirmVersionId === version.id ? (
                      <span className="flex flex-wrap items-center gap-1">
                        <span className="text-[10px] text-muted-foreground">
                          Replace current rules with this version?
                        </span>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => setConfirmVersionId(null)}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="destructive"
                          onClick={() => void handleRestoreVersion(version.id)}
                        >
                          Confirm Restore
                        </Button>
                      </span>
                    ) : (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={busy}
                        onClick={() => setConfirmVersionId(version.id)}
                      >
                        Restore
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Alert className="[&>svg]:top-2.5 py-2">
        <ShieldAlert className="h-4 w-4" />
        <AlertDescription className="text-xs">
          <strong>Safety:</strong> uncertain scans and low-confidence cards are
          never automatically marked as bulk or excluded. Missing prices are
          never treated as $0, and missing rarity or finish is flagged for
          review.
        </AlertDescription>
      </Alert>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_330px]">
        {/* Main workspace */}
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">
                {draft.length} rule{draft.length === 1 ? "" : "s"}
              </span>{" "}
              · {activeRulesCount} active · {draft.length - activeRulesCount}{" "}
              disabled
            </div>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={draft.length === 0}
                onClick={() =>
                  setExpandedIds(new Set(draft.map((r) => r.id)))
                }
              >
                Expand All
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={expandedIds.size === 0}
                onClick={() => setExpandedIds(new Set())}
              >
                Collapse All
              </Button>
            </div>
          </div>

          {draft.length === 0 ? (
            <Card className="border-dashed shadow-none">
              <CardContent className="flex flex-col items-center gap-3 px-4 py-10 text-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Sparkles className="h-5 w-5" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-semibold">
                    No rules in &ldquo;{selectedSet.name}&rdquo; yet
                  </p>
                  <p className="max-w-md text-xs text-muted-foreground">
                    Start from a template below, or add your first rule. Add
                    conditions, choose an outcome, then test everything before
                    you save.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 text-xs"
                    onClick={handleAddRule}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" />
                    Add Rule
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-2">
              {draft.map((rule, index) => (
                <RuleCard
                  key={rule.id}
                  rule={rule}
                  index={index}
                  total={draft.length}
                  expanded={expandedIds.has(rule.id)}
                  busy={busy}
                  dragging={draggingId === rule.id}
                  options={catalogOptions}
                  onToggle={() =>
                    setExpandedIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(rule.id)) next.delete(rule.id);
                      else next.add(rule.id);
                      return next;
                    })
                  }
                  onChange={(next) => updateRule(rule.id, next)}
                  onDuplicate={() => handleDuplicateRule(rule.id)}
                  onDelete={() => handleDeleteRule(rule.id)}
                  onMove={(dir) => handleMoveRule(index, dir)}
                  onDragStart={() => setDraggingId(rule.id)}
                  onDragOver={(e) => {
                    if (draggingId) e.preventDefault();
                  }}
                  onDrop={() => handleDropOnRule(rule.id)}
                  onDragEnd={() => setDraggingId(null)}
                />
              ))}
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 w-full border-dashed text-xs"
                onClick={handleAddRule}
                disabled={busy}
              >
                <Plus className="mr-1 h-3.5 w-3.5" />
                Add Another Rule
              </Button>
            </div>
          )}

          {/* Rule templates + rule set templates */}
          <details className="group rounded-lg border bg-card shadow-xs">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 outline-none transition-colors hover:bg-muted/20 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" />
                <div>
                  <p className="text-sm font-semibold">
                    Templates
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Add a single ready rule, or create a complete rule set from
                    a template.
                  </p>
                </div>
              </div>
              <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-180" />
            </summary>
            <div className="space-y-3 border-t p-3">
              <div>
                <p className="mb-1.5 text-xs font-semibold">Rule Templates</p>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {SIFT_RULE_TEMPLATES.map((tpl) => (
                    <div
                      key={tpl.key}
                      className="flex flex-col justify-between gap-2 rounded-md border p-2.5"
                    >
                      <div>
                        <p className="text-xs font-semibold">{tpl.name}</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {tpl.description}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        className="self-start"
                        disabled={busy}
                        onClick={() => handleAddRuleTemplate(tpl)}
                      >
                        <Plus className="mr-1 h-3 w-3" />
                        Add Rule
                      </Button>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-xs font-semibold">
                  Rule Set Templates
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {SIFT_RULE_SET_TEMPLATES.map((tpl) => (
                    <div
                      key={tpl.key}
                      className="flex flex-col justify-between gap-2 rounded-md border p-2.5"
                    >
                      <div>
                        <p className="text-xs font-semibold">
                          {tpl.name}{" "}
                          <span className="font-normal text-muted-foreground">
                            · {tpl.rules.length} rules
                          </span>
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {tpl.description}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        className="self-start"
                        disabled={busy}
                        onClick={() => void handleUseSetTemplate(tpl)}
                      >
                        <Plus className="mr-1 h-3 w-3" />
                        Create Rule Set
                      </Button>
                    </div>
                  ))}
                </div>
              </div>

              {savedTemplates.length > 0 && (
                <div>
                  <p className="mb-1.5 text-xs font-semibold">
                    Saved Templates
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {savedTemplates.map((tpl) => (
                      <div
                        key={tpl.id}
                        className="flex flex-col justify-between gap-2 rounded-md border p-2.5"
                      >
                        <div>
                          <p className="text-xs font-semibold">
                            {tpl.name}{" "}
                            <span className="font-normal text-muted-foreground">
                              · {tpl.ruleIds.length} rules
                            </span>
                          </p>
                          {tpl.description && (
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              {tpl.description}
                            </p>
                          )}
                        </div>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          className="self-start"
                          disabled={busy}
                          onClick={() => void handleDuplicateSavedTemplate(tpl)}
                        >
                          <Plus className="mr-1 h-3 w-3" />
                          Use Template
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </details>

          {/* Session evaluation & manual overrides (existing behavior) */}
          <details className="group rounded-lg border bg-card shadow-xs">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 outline-none transition-colors hover:bg-muted/20 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
              <div className="flex items-center gap-2">
                <Play className="h-4 w-4 text-primary" />
                <div>
                  <p className="text-sm font-semibold">
                    Session Evaluation &amp; Manual Overrides
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Run the saved rules for this set against a scan session and
                    override individual card outcomes.
                  </p>
                </div>
              </div>
              <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-180" />
            </summary>
            <div className="space-y-2 border-t p-3">
              {dirty && (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
                  You have unsaved rule changes. Session evaluation uses the
                  last saved rules for this set. Save Changes first to evaluate
                  your draft.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  items={manualSessionItems}
                  value={manualSessionId}
                  onValueChange={(v) => {
                    if (v) setManualSessionId(v);
                  }}
                >
                  <SelectTrigger
                    className="h-8 w-full text-xs sm:w-64"
                    aria-label="Session to evaluate"
                  >
                    <SelectValue placeholder="Select scanning session..." />
                  </SelectTrigger>
                  <SelectContent>
                    {sessions.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name} ({s.total_items} scans)
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="sm"
                  className="h-8 text-xs"
                  disabled={!manualSessionId || manualBusy || busy}
                  onClick={() => void handleEvaluateSession()}
                >
                  {manualBusy ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Run &amp; Save Evaluations
                </Button>
                <span className="text-[10px] text-muted-foreground">
                  Writes the evaluation audit trail only. Inventory and scan
                  records are not changed.
                </span>
              </div>

              {manualSummary && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="rounded bg-muted px-1.5 py-0.5">
                    Evaluated: {manualSummary.totalEvaluated}
                  </span>
                  <span className="rounded bg-muted px-1.5 py-0.5">
                    Keep: {manualSummary.byAction.keep}
                  </span>
                  <span className="rounded bg-muted px-1.5 py-0.5">
                    Bulk: {manualSummary.byAction.mark_as_bulk}
                  </span>
                  <span className="rounded bg-muted px-1.5 py-0.5">
                    Flagged: {manualSummary.byAction.flag_for_review}
                  </span>
                  <span className="rounded bg-muted px-1.5 py-0.5">
                    Safeguarded: {manualSummary.safeguardedCount}
                  </span>
                  {(manualSummary.needsPriceReviewCount ?? 0) > 0 && (
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-700 dark:text-amber-400">
                      Needs Price Review: {manualSummary.needsPriceReviewCount}
                    </span>
                  )}
                  <span className="rounded bg-muted px-1.5 py-0.5">
                    Overridden: {manualSummary.overriddenCount}
                  </span>
                </div>
              )}

              {manualRows.length > 0 ? (
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">Card</th>
                        <th className="px-3 py-2 text-left font-medium">
                          Market Value
                        </th>
                        <th className="px-3 py-2 text-left font-medium">
                          Matched Rule
                        </th>
                        <th className="px-3 py-2 text-left font-medium">
                          Outcome
                        </th>
                        <th className="px-3 py-2 text-right font-medium">
                          Manual Override
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {manualRows.map(({ card, evaluation }) => (
                        <tr key={card.scanItemId} className="hover:bg-muted/30">
                          <td className="px-3 py-2 text-xs">
                            <p className="font-medium">
                              {card.cardName || "Unidentified Card"}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {card.setName || card.gameSlug || "—"}
                              {card.rarity ? ` · ${card.rarity}` : ""}
                            </p>
                          </td>
                          <td className="px-3 py-2 text-xs tabular-nums">
                            {card.marketValue !== null
                              ? `$${card.marketValue.toFixed(2)}`
                              : "Price Unavailable"}
                          </td>
                          <td className="px-3 py-2 text-xs">
                            <p>{evaluation.matchedRuleName || "Default"}</p>
                            {evaluation.safeguardReason && (
                              <p className="text-[11px] text-amber-700 dark:text-amber-300">
                                {evaluation.safeguardReason}
                              </p>
                            )}
                          </td>
                          <td className="px-3 py-2 text-xs">
                            <span
                              className={`inline-flex rounded px-1.5 py-0.5 text-[11px] ${
                                evaluation.safeguardTriggered
                                  ? "bg-amber-500/15 text-amber-800 dark:text-amber-200"
                                  : "bg-secondary text-secondary-foreground"
                              }`}
                            >
                              {SIFT_ACTION_LABELS[evaluation.outcomeAction]}
                              {evaluation.actionValue
                                ? `: ${evaluation.actionValue}`
                                : ""}
                            </span>
                            {evaluation.isOverridden && (
                              <span className="ml-1.5 inline-flex items-center text-[10px] text-muted-foreground">
                                <CheckCircle2 className="mr-0.5 h-3 w-3" />
                                Overridden
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <Select
                              items={SIFT_ACTION_LABELS}
                              value={evaluation.outcomeAction}
                              onValueChange={(v) => {
                                if (v)
                                  void handleManualOverride(
                                    card.scanItemId,
                                    v as SiftActionType
                                  );
                              }}
                            >
                              <SelectTrigger
                                className="ml-auto h-7 w-40 text-xs"
                                aria-label="Manual override action"
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {Object.entries(SIFT_ACTION_LABELS).map(
                                  ([k, label]) => (
                                    <SelectItem key={k} value={k}>
                                      {label}
                                    </SelectItem>
                                  )
                                )}
                              </SelectContent>
                            </Select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="rounded-md border border-dashed bg-muted/20 px-3 py-4 text-center text-xs text-muted-foreground">
                  {sessions.length === 0
                    ? "No scanning sessions available yet. Scan cards first, then run saved rules on a session."
                    : "Pick a session and click Run & Save Evaluations to see per-card outcomes and override them."}
                </p>
              )}
            </div>
          </details>
        </div>

        {/* Right sidebar: live testing, conflicts, estimated matching cards */}
        <RuleSimulator
          rules={draft}
          ruleSetName={selectedSet.name}
          ruleSetEnabled={selectedSet.isEnabled}
          hasErrors={hasErrors}
          sessions={sessions}
          options={catalogOptions}
          runSignal={testSignal}
        />
      </div>
    </div>
  );
}
