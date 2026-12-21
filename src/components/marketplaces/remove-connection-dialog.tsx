"use client";

import { Loader2, Trash2 } from "lucide-react";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface RemoveConnectionDialogProps {
  connection: MarketplaceConnectionRecord | null;
  providerName?: string;
  open: boolean;
  busy?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void | Promise<void>;
}

export function RemoveConnectionDialog({
  connection,
  providerName,
  open,
  busy = false,
  onOpenChange,
  onConfirm,
}: RemoveConnectionDialogProps) {
  if (!connection) return null;

  const displayName =
    connection.account_identifier ||
    connection.shop_domain ||
    providerName ||
    connection.provider.replace(/_/g, " ");
  const channelLabel = providerName || connection.provider.replace(/_/g, " ");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <MarketplaceIcon provider={connection.provider} size="md" />
            <div className="min-w-0">
              <DialogTitle className="text-base">
                Remove {channelLabel} connection?
              </DialogTitle>
              <p className="truncate text-xs text-muted-foreground">
                {displayName}
              </p>
            </div>
          </div>
          <DialogDescription className="pt-2 text-xs leading-relaxed">
            This permanently removes{" "}
            <span className="font-medium text-foreground">{displayName}</span>{" "}
            and any stored credentials or OAuth tokens from DeckLedger. Your
            DeckLedger inventory, orders, and existing listings on{" "}
            {channelLabel} will not be deleted.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            disabled={busy}
            onClick={() => void onConfirm()}
          >
            {busy ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />
            )}
            Remove Connection
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
