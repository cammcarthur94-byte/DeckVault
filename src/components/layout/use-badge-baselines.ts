"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { NavBadgeKey } from "@/lib/config/navigation";
import {
  BADGE_CLEARED_EVENT,
  EMPTY_CLEARED_BADGE_BASELINES,
  clampClearedBadgeBaselines,
  clearAllBadgeBaselines,
  clearBadgeBaseline,
  readClearedBadgeBaselines,
  restoreBadgeBaseline,
} from "@/lib/navigation/badge-clearing";

export function useBadgeBaselines(businessId: string | null | undefined) {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!businessId) return () => {};
      window.addEventListener(BADGE_CLEARED_EVENT, onStoreChange);
      window.addEventListener("storage", onStoreChange);
      return () => {
        window.removeEventListener(BADGE_CLEARED_EVENT, onStoreChange);
        window.removeEventListener("storage", onStoreChange);
      };
    },
    [businessId]
  );

  const getSnapshot = useCallback(() => {
    if (!businessId) return EMPTY_CLEARED_BADGE_BASELINES;
    return readClearedBadgeBaselines(businessId);
  }, [businessId]);

  const baselines = useSyncExternalStore(
    subscribe,
    getSnapshot,
    () => EMPTY_CLEARED_BADGE_BASELINES
  );

  const clearBadge = useCallback(
    (key: NavBadgeKey, count: number) => {
      if (!businessId) return;
      clearBadgeBaseline(businessId, key, count);
    },
    [businessId]
  );

  const restoreBadge = useCallback(
    (key: NavBadgeKey) => {
      if (!businessId) return;
      restoreBadgeBaseline(businessId, key);
    },
    [businessId]
  );

  const clearAll = useCallback(
    (counts: Record<NavBadgeKey, number>) => {
      if (!businessId) return;
      clearAllBadgeBaselines(businessId, counts);
    },
    [businessId]
  );

  const syncBaselines = useCallback(
    (counts: Record<NavBadgeKey, number>) => {
      if (!businessId) return;
      clampClearedBadgeBaselines(businessId, counts);
    },
    [businessId]
  );

  return {
    baselines,
    clearBadge,
    restoreBadge,
    clearAll,
    syncBaselines,
  };
}
