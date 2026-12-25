import { cn } from "@/lib/utils";

/**
 * Subtle marker shown only when an amount was converted into the workspace currency.
 */
export function FxIndicator({
  from,
  to,
  className,
}: {
  from: string;
  to: string;
  className?: string;
}) {
  return (
    <span
      title={`Converted from ${from} to ${to} with an approximate rate`}
      className={cn(
        "ml-1 align-middle text-[9px] font-medium uppercase tracking-wide text-muted-foreground/75",
        className
      )}
    >
      ≈{from}
    </span>
  );
}
