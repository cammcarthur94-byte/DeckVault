import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  MarketplaceConnectionRecord,
  MarketplaceProvider,
} from "@/lib/marketplaces/types";

export type ListingLimitWindow = "day" | "week" | "month";

export interface ListingLimits {
  day: number | null;
  week: number | null;
  month: number | null;
}

export interface ListingLimitUsage {
  day: number;
  week: number;
  month: number;
}

export interface ListingLimitStatus {
  connectionId: string;
  provider: MarketplaceProvider;
  region: string;
  accountLabel: string | null;
  limits: ListingLimits;
  usage: ListingLimitUsage;
  remaining: ListingLimits;
  effectiveRemaining: number | null;
  blockedWindows: ListingLimitWindow[];
}

export const EMPTY_LISTING_LIMITS: ListingLimits = {
  day: null,
  week: null,
  month: null,
};

export const LISTING_LIMIT_WINDOWS: ReadonlyArray<{
  key: ListingLimitWindow;
  label: string;
  shortLabel: string;
  helper: string;
}> = [
  {
    key: "day",
    label: "Per day",
    shortLabel: "day",
    helper: "Resets daily at 00:00 UTC.",
  },
  {
    key: "week",
    label: "Per week",
    shortLabel: "week",
    helper: "Resets Monday at 00:00 UTC.",
  },
  {
    key: "month",
    label: "Per month",
    shortLabel: "month",
    helper: "Resets on the 1st at 00:00 UTC.",
  },
];

const WINDOWS: ListingLimitWindow[] = ["day", "week", "month"];

export function normalizeListingLimit(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num =
    typeof value === "string" ? Number(value.trim()) : Number(value);
  if (!Number.isFinite(num)) return null;
  const whole = Math.floor(num);
  if (whole <= 0) return null;
  return Math.min(whole, 1_000_000);
}

export function normalizeListingLimits(input: unknown): ListingLimits {
  if (!input || typeof input !== "object") {
    return { ...EMPTY_LISTING_LIMITS };
  }
  const raw = input as Record<string, unknown>;
  return {
    day: normalizeListingLimit(raw.day),
    week: normalizeListingLimit(raw.week),
    month: normalizeListingLimit(raw.month),
  };
}

export function parseListingLimits(settings: unknown): ListingLimits {
  if (!settings || typeof settings !== "object") {
    return { ...EMPTY_LISTING_LIMITS };
  }
  const record = settings as Record<string, unknown>;
  return normalizeListingLimits(record.listingLimits ?? record.limits);
}

export function hasListingLimits(limits: ListingLimits): boolean {
  return WINDOWS.some((w) => limits[w] !== null);
}

export function formatListingLimitsSummary(limits: ListingLimits): string {
  if (!hasListingLimits(limits)) return "No listing limits";
  return WINDOWS.filter((w) => limits[w] !== null)
    .map((w) => `${limits[w]}/${w === "day" ? "day" : w === "week" ? "week" : "month"}`)
    .join(" · ");
}

/**
 * Start of the current UTC day, week (Monday), or calendar month.
 */
export function getListingLimitWindowStart(
  window: ListingLimitWindow,
  now: Date = new Date()
): Date {
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  if (window === "week") {
    const day = start.getUTCDay();
    const daysSinceMonday = (day + 6) % 7;
    start.setUTCDate(start.getUTCDate() - daysSinceMonday);
  } else if (window === "month") {
    start.setUTCDate(1);
  }
  return start;
}

function sumUsage(
  logs: Array<{ started_at: string; items_processed: number | null }>,
  window: ListingLimitWindow,
  now: Date
): number {
  const startMs = getListingLimitWindowStart(window, now).getTime();
  return logs.reduce((total, log) => {
    const ts = new Date(log.started_at).getTime();
    if (!Number.isFinite(ts) || ts < startMs) return total;
    return total + Math.max(0, Number(log.items_processed ?? 0));
  }, 0);
}

export function buildListingLimitStatus(
  connection: Pick<
    MarketplaceConnectionRecord,
    "id" | "provider" | "region" | "settings" | "account_identifier" | "shop_domain"
  >,
  logs: Array<{ started_at: string; items_processed: number | null }>,
  now: Date = new Date()
): ListingLimitStatus {
  const limits = parseListingLimits(connection.settings);
  const usage: ListingLimitUsage = {
    day: sumUsage(logs, "day", now),
    week: sumUsage(logs, "week", now),
    month: sumUsage(logs, "month", now),
  };
  const remaining: ListingLimits = {
    day: limits.day === null ? null : Math.max(0, limits.day - usage.day),
    week: limits.week === null ? null : Math.max(0, limits.week - usage.week),
    month:
      limits.month === null ? null : Math.max(0, limits.month - usage.month),
  };
  const remainingValues = WINDOWS.map((w) => remaining[w]).filter(
    (v): v is number => v !== null
  );
  const effectiveRemaining =
    remainingValues.length > 0 ? Math.min(...remainingValues) : null;
  const blockedWindows = WINDOWS.filter(
    (w) => remaining[w] !== null && remaining[w] === 0
  );
  return {
    connectionId: connection.id,
    provider: connection.provider,
    region: connection.region,
    accountLabel:
      connection.account_identifier || connection.shop_domain || null,
    limits,
    usage,
    remaining,
    effectiveRemaining,
    blockedWindows,
  };
}

export async function getListingLimitStatuses(
  supabase: SupabaseClient,
  businessId: string,
  connections: Array<
    Pick<
      MarketplaceConnectionRecord,
      "id" | "provider" | "region" | "settings" | "account_identifier" | "shop_domain"
    >
  >
): Promise<ListingLimitStatus[]> {
  if (connections.length === 0) return [];
  const starts = WINDOWS.map((w) => getListingLimitWindowStart(w).getTime());
  const earliestIso = new Date(Math.min(...starts)).toISOString();
  const connectionIds = connections.map((c) => c.id);

  const { data: logs } = await supabase
    .from("marketplace_sync_logs")
    .select("connection_id, started_at, items_processed")
    .eq("business_id", businessId)
    .eq("sync_type", "listings")
    .in("connection_id", connectionIds)
    .gte("started_at", earliestIso);

  const logsByConnection = new Map<
    string,
    Array<{ started_at: string; items_processed: number | null }>
  >();
  for (const log of logs ?? []) {
    const key = (log as { connection_id: string }).connection_id;
    const list = logsByConnection.get(key) ?? [];
    list.push({
      started_at: (log as { started_at: string }).started_at,
      items_processed:
        (log as { items_processed: number | null }).items_processed ?? 0,
    });
    logsByConnection.set(key, list);
  }

  return connections.map((connection) =>
    buildListingLimitStatus(connection, logsByConnection.get(connection.id) ?? [])
  );
}

export async function getConnectionListingLimitStatus(
  supabase: SupabaseClient,
  businessId: string,
  connection: Pick<
    MarketplaceConnectionRecord,
    "id" | "provider" | "region" | "settings" | "account_identifier" | "shop_domain"
  >
): Promise<ListingLimitStatus> {
  const [status] = await getListingLimitStatuses(supabase, businessId, [
    connection,
  ]);
  return status;
}

export function getListingLimitBlockMessage(
  status: ListingLimitStatus,
  providerLabel?: string
): string {
  const label = providerLabel || status.provider.replace(/_/g, " ");
  const blocked = status.blockedWindows[0];
  if (blocked) {
    return `Listing limit reached for ${label}: ${status.usage[blocked]} of ${status.limits[blocked]} listings used this ${blocked}.`;
  }
  if (status.effectiveRemaining !== null) {
    return `Only ${status.effectiveRemaining} more listing${status.effectiveRemaining === 1 ? "" : "s"} can be sent to ${label} in the current limit period.`;
  }
  return `${label} has reached its listing limit.`;
}

export function getListingLimitWindowLabel(window: ListingLimitWindow): string {
  return window === "day" ? "today" : window === "week" ? "this week" : "this month";
}
