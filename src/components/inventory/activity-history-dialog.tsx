"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  CircleDollarSign,
  GitMerge,
  History,
  Loader2,
  PackagePlus,
  ScanLine,
  ShoppingBag,
  SlidersHorizontal,
  Store,
} from "lucide-react";
import type { ActivityTimelineEvent } from "@/app/api/inventory/[itemId]/history/route";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

interface CostLotRow {
  id: string;
  quantity: number;
  unit_cost: number | null;
  currency: string;
  source_sku: string | null;
  acquired_at: string;
}

interface ActivityHistoryDialogProps {
  item: {
    id: string;
    sku: string;
    card_name: string;
    set_name?: string | null;
    card_number?: string | null;
  } | null;
  onClose: () => void;
}

function categoryMeta(category: ActivityTimelineEvent["category"]) {
  switch (category) {
    case "scanned":
      return {
        icon: ScanLine,
        badge: "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30",
      };
    case "created":
      return {
        icon: PackagePlus,
        badge: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
      };
    case "location":
      return {
        icon: ArrowRightLeft,
        badge: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/30",
      };
    case "merge":
      return {
        icon: GitMerge,
        badge: "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/30",
      };
    case "listing":
      return {
        icon: Store,
        badge: "bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/30",
      };
    case "sale":
      return {
        icon: ShoppingBag,
        badge: "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30",
      };
    case "sync_error":
      return {
        icon: AlertTriangle,
        badge: "bg-destructive/10 text-destructive border-destructive/30",
      };
    default:
      return {
        icon: SlidersHorizontal,
        badge: "bg-muted text-muted-foreground border-border",
      };
  }
}

export function ActivityHistoryDialog({
  item,
  onClose,
}: ActivityHistoryDialogProps) {
  const [events, setEvents] = useState<ActivityTimelineEvent[]>([]);
  const [costLots, setCostLots] = useState<CostLotRow[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!item) return;
    let cancelled = false;
    fetch(`/api/inventory/${item.id}/history`, { cache: "no-store" })
      .then(async (res) => (res.ok ? await res.json() : { events: [], costLots: [] }))
      .then((json) => {
        if (cancelled) return;
        setEvents(Array.isArray(json.events) ? json.events : []);
        setCostLots(Array.isArray(json.costLots) ? json.costLots : []);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [item]);

  return (
    <Dialog open={Boolean(item)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="h-4 w-4 text-primary" />
            Inventory Activity History
          </DialogTitle>
          <DialogDescription>
            {item
              ? `${item.card_name}${item.set_name ? ` · ${item.set_name}` : ""}${item.card_number ? ` #${item.card_number}` : ""}`
              : ""}
          </DialogDescription>
        </DialogHeader>

        {costLots.length > 0 && (
          <div className="rounded-lg border bg-emerald-500/[0.04] border-emerald-500/25 p-3 text-xs space-y-1.5">
            <p className="flex items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-300">
              <CircleDollarSign className="h-3.5 w-3.5" />
              Preserved Acquisition Cost Lots ({costLots.length})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {costLots.map((lot) => (
                <Badge key={lot.id} variant="outline" className="text-[11px] font-normal">
                  {lot.quantity} ×{" "}
                  {lot.unit_cost !== null
                    ? `${lot.currency} ${Number(lot.unit_cost).toFixed(2)}`
                    : "No cost"}
                </Badge>
              ))}
            </div>
          </div>
        )}

        {loading && events.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading activity history...
          </div>
        ) : events.length === 0 ? (
          <p className="rounded-lg border border-dashed py-8 text-center text-xs text-muted-foreground">
            No recorded activity for this item yet.
          </p>
        ) : (
          <ol className="space-y-2">
            {events.map((event) => {
              const meta = categoryMeta(event.category);
              const Icon = meta.icon;
              return (
                <li
                  key={event.id}
                  className="flex items-start gap-3 rounded-lg border bg-card p-3 text-xs"
                >
                  <div
                    className={cn(
                      "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border",
                      meta.badge
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold">{event.title}</p>
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {new Date(event.timestamp).toLocaleString()}
                      </span>
                    </div>
                    {event.detail && (
                      <p className="text-muted-foreground">{event.detail}</p>
                    )}
                  </div>
                  {event.quantityDelta !== undefined &&
                    event.quantityDelta !== null &&
                    event.quantityDelta !== 0 && (
                      <Badge
                        variant="outline"
                        className={cn(
                          "shrink-0 tabular-nums text-[11px]",
                          event.quantityDelta > 0
                            ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
                            : "border-amber-500/30 text-amber-800 dark:text-amber-300"
                        )}
                      >
                        {event.quantityDelta > 0
                          ? `+${event.quantityDelta}`
                          : event.quantityDelta}
                      </Badge>
                    )}
                </li>
              );
            })}
          </ol>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
