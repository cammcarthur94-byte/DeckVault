import { cn } from "@/lib/utils";

interface EmptyStateProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  compact?: boolean;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  compact = false,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border border-dashed border-border/80 bg-muted/20 px-4 py-10 text-center",
        compact ? "py-6" : "py-12",
        className
      )}
    >
      <div
        className={cn(
          "flex items-center justify-center rounded-full bg-muted text-muted-foreground",
          compact ? "mb-2 h-8 w-8" : "mb-3 h-10 w-10"
        )}
      >
        {icon}
      </div>
      <h3 className={compact ? "text-xs font-semibold" : "text-sm font-semibold"}>
        {title}
      </h3>
      <p className={cn("mt-1 max-w-md text-muted-foreground", compact ? "text-[11px]" : "text-xs")}>
        {description}
      </p>
      {action && <div className={compact ? "mt-3" : "mt-4"}>{action}</div>}
    </div>
  );
}
