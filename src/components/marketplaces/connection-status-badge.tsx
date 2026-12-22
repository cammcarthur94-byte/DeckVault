import { cn } from "@/lib/utils";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import type { MarketplaceHealthStatus } from "@/lib/marketplaces/diagnostics";

interface StatusConfig {
  label: string;
  dotClass: string;
  pillClass: string;
}

const HEALTH_STATUS_MAP: Record<MarketplaceHealthStatus, StatusConfig> = {
  connected: {
    label: "Connected",
    dotClass: "bg-emerald-500",
    pillClass:
      "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  configuration_required: {
    label: "Configuration Required",
    dotClass: "bg-amber-500",
    pillClass:
      "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  syncing: {
    label: "Syncing",
    dotClass: "bg-sky-500 animate-pulse",
    pillClass:
      "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  needs_attention: {
    label: "Needs Attention",
    dotClass: "bg-destructive",
    pillClass:
      "border-destructive/30 bg-destructive/10 text-destructive",
  },
  disconnected: {
    label: "Disconnected",
    dotClass: "bg-muted-foreground/50",
    pillClass:
      "border-border bg-muted/60 text-muted-foreground",
  },
};

export function MarketplaceHealthBadge({
  healthStatus,
  className,
}: {
  healthStatus: MarketplaceHealthStatus;
  className?: string;
}) {
  const cfg = HEALTH_STATUS_MAP[healthStatus] ?? HEALTH_STATUS_MAP.disconnected;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none",
        cfg.pillClass,
        className
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", cfg.dotClass)} />
      {cfg.label}
    </span>
  );
}

const STATUS_MAP: Record<MarketplaceConnectionRecord["status"], StatusConfig> = {
  connected: {
    label: "Connected",
    dotClass: "bg-emerald-500",
    pillClass:
      "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  csv_only: {
    label: "CSV Ready",
    dotClass: "bg-sky-500",
    pillClass:
      "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  error: {
    label: "Error",
    dotClass: "bg-destructive",
    pillClass:
      "border-destructive/30 bg-destructive/10 text-destructive",
  },
  disconnected: {
    label: "Disconnected",
    dotClass: "bg-muted-foreground/50",
    pillClass:
      "border-border bg-muted/60 text-muted-foreground",
  },
};

export function ConnectionStatusBadge({
  status,
  className,
}: {
  status: MarketplaceConnectionRecord["status"];
  className?: string;
}) {
  const cfg = STATUS_MAP[status] ?? STATUS_MAP.disconnected;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none",
        cfg.pillClass,
        className
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", cfg.dotClass)} />
      {cfg.label}
    </span>
  );
}

export function formatRelativeSync(iso: string | null | undefined): string {
  if (!iso) return "Never synced";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Never synced";

  const diffMs = Date.now() - date.getTime();
  if (diffMs < 0) return date.toLocaleDateString();

  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "Synced just now";
  if (minutes < 60) return `Synced ${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Synced ${hours}h ago`;

  const days = Math.floor(hours / 24);
  if (days < 7) return `Synced ${days}d ago`;

  return `Synced ${date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  })}`;
}

export function formatFullDateTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "Never" : d.toLocaleString();
}
