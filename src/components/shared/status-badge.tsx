import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type SemanticTone =
  | "neutral"
  | "info"
  | "success"
  | "warning"
  | "danger"
  | "accent";

const TONE_CLASSES: Record<SemanticTone, string> = {
  neutral: "bg-muted text-muted-foreground border-border",
  info: "bg-sky-500/10 text-sky-700 border-sky-500/25 dark:text-sky-300",
  success:
    "bg-emerald-500/10 text-emerald-700 border-emerald-500/25 dark:text-emerald-300",
  warning:
    "bg-amber-500/12 text-amber-800 border-amber-500/30 dark:text-amber-300",
  danger:
    "bg-destructive/10 text-destructive border-destructive/25",
  accent:
    "bg-primary/10 text-primary border-primary/25",
};

const AUTO_STATUS_TONE: Record<string, SemanticTone> = {
  matched: "success",
  active: "success",
  connected: "success",
  completed: "success",
  applied: "success",
  delivered: "success",
  shipped: "info",
  processing: "info",
  picking: "info",
  in_progress: "info",
  packed: "info",
  added_to_inventory: "accent",
  listed: "accent",
  needs_review: "warning",
  pending_approval: "warning",
  awaiting_fulfillment: "warning",
  paused: "warning",
  csv_only: "info",
  failed: "danger",
  error: "danger",
  canceled: "danger",
  blocked_safeguard: "danger",
  exception: "danger",
};

interface StatusBadgeProps {
  status: string;
  label?: string;
  tone?: SemanticTone;
  className?: string;
}

export function StatusBadge({
  status,
  label,
  tone,
  className,
}: StatusBadgeProps) {
  const resolvedTone = tone ?? AUTO_STATUS_TONE[status] ?? "neutral";
  const display =
    label ??
    status
      .replace(/_/g, " ")
      .replace(/\b\w/g, (ch) => ch.toUpperCase());

  return (
    <Badge
      variant="outline"
      className={cn(
        "text-[11px] font-medium px-2 py-0.5 rounded-full",
        TONE_CLASSES[resolvedTone],
        className
      )}
    >
      {display}
    </Badge>
  );
}
