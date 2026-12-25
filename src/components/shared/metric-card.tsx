import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card, CardContent } from "@/components/ui/card";

interface MetricCardProps {
  label: string;
  value: string;
  subtext?: React.ReactNode;
  badge?: React.ReactNode;
  title?: string;
  icon: React.ReactNode;
  href?: string;
  tone?: "default" | "accent" | "warning" | "success";
  compact?: boolean;
  className?: string;
}

const TONE_ICON_STYLES: Record<NonNullable<MetricCardProps["tone"]>, string> = {
  default: "bg-muted text-muted-foreground",
  accent: "bg-primary/10 text-primary",
  warning: "bg-amber-500/12 text-amber-700 dark:text-amber-400",
  success: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
};

export function MetricCard({
  label,
  value,
  subtext,
  badge,
  title,
  icon,
  href,
  tone = "default",
  compact = false,
  className,
}: MetricCardProps) {
  const inner = (
    <Card
      title={title}
      className={cn(
        "shadow-xs transition-all duration-200 ease-out",
        href && "cursor-pointer group hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md",
        compact && "gap-0 py-0",
        className
      )}
    >
      <CardContent className={compact ? "p-3" : "p-4"}>
        <div className="flex items-start justify-between gap-2">
          <p className={cn("font-medium text-muted-foreground", compact ? "text-[11px]" : "text-xs")}>
            {label}
          </p>
          <div
            className={cn(
              "flex shrink-0 items-center justify-center rounded-lg transition-colors duration-200",
              compact ? "h-6 w-6" : "h-7 w-7",
              TONE_ICON_STYLES[tone]
            )}
          >
            {icon}
          </div>
        </div>
        <div className={cn("flex flex-wrap items-baseline gap-x-2 gap-y-1", compact ? "mt-1.5" : "mt-2")}>
          <p
            className={cn(
              "font-semibold tracking-tight tabular-nums",
              compact ? "text-lg" : "text-2xl"
            )}
          >
            {value}
          </p>
          {badge}
          {href && (
            <ArrowUpRight className="ml-auto h-3.5 w-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
          )}
        </div>
        {subtext && (
          <div className={cn("mt-0.5 text-muted-foreground leading-snug", compact ? "text-[11px]" : "mt-1 text-xs")}>
            {subtext}
          </div>
        )}
      </CardContent>
    </Card>
  );

  if (href) {
    return (
      <Link href={href} className="block focus:outline-none">
        {inner}
      </Link>
    );
  }
  return inner;
}
