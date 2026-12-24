"use client";

import { useState } from "react";
import { AlertTriangle, Loader2, Trash2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export interface DeleteInventoryItem {
  id: string;
  sku: string;
  card_name: string;
}

export interface DeleteInventoryResult {
  deletedCount: number;
  deletedIds: string[];
  listingsEnded: number;
  failed: Array<{ itemId: string; sku: string; error: string }>;
}

interface DeleteInventoryDialogProps {
  open: boolean;
  items: DeleteInventoryItem[];
  listedCount: number;
  onClose: () => void;
  onDeleted: (result: DeleteInventoryResult) => void | Promise<void>;
}

export function DeleteInventoryDialog({
  open,
  items,
  listedCount,
  onClose,
  onDeleted,
}: DeleteInventoryDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const previewItems = items.slice(0, 5);
  const extraCount = items.length - previewItems.length;

  async function handleConfirm() {
    if (items.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/inventory/bulk", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemIds: items.map((item) => item.id) }),
      });
      const json = (await res.json().catch(() => ({}))) as
        | DeleteInventoryResult
        | { error?: string };
      if (!res.ok) {
        setError(
          ("error" in json && json.error) || "Could not delete inventory."
        );
        return;
      }
      const result = json as DeleteInventoryResult;
      if (
        result.deletedCount === 0 &&
        result.failed &&
        result.failed.length > 0
      ) {
        setError(result.failed[0]?.error || "Could not delete inventory.");
        return;
      }
      await onDeleted(result);
    } catch {
      setError("Network error while deleting inventory.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) {
          setError(null);
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trash2 className="h-4 w-4 text-destructive" />
            Delete Inventory
          </DialogTitle>
          <DialogDescription>
            You are about to delete {items.length} item(s) from inventory. This
            cannot be undone.
          </DialogDescription>
        </DialogHeader>

        {items.length > 0 && (
          <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs">
            {previewItems.map((item) => (
              <div key={item.id} className="truncate">
                <span className="font-mono text-[11px] text-muted-foreground">
                  {item.sku}
                </span>
                <span className="ml-2">{item.card_name}</span>
              </div>
            ))}
            {extraCount > 0 && (
              <div className="mt-1 text-muted-foreground">
                and {extraCount} more item(s)
              </div>
            )}
          </div>
        )}

        {listedCount > 0 && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription className="text-xs">
              {listedCount} selected item(s) have marketplace listings. Those
              listings will be taken down from their marketplaces before the
              inventory is deleted.
            </AlertDescription>
          </Alert>
        )}

        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setError(null);
              onClose();
            }}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={() => void handleConfirm()}
            disabled={busy || items.length === 0}
          >
            {busy ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <Trash2 className="mr-1 h-3 w-3" />
            )}
            Delete Inventory
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
