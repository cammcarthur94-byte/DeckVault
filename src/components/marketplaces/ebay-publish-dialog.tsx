"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Loader2,
  Send,
  ShieldAlert,
} from "lucide-react";
import {
  EBAY_MARKETPLACES,
  getEbayMarketplaceInfo,
} from "@/lib/marketplaces/ebay";
import type {
  EbayListingValidationItem,
  EbaySellingProfileRecord,
} from "@/lib/marketplaces/types";
import {
  getListingLimitBlockMessage,
  type ListingLimitStatus,
} from "@/lib/marketplaces/listing-limits";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";

interface EbayPublishDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ebayConnections: Array<{
    id: string;
    region: string;
    status: string;
  }>;
  inventoryItems: Array<{
    id: string;
    sku: string;
    card_name: string;
    quantity: number;
    reserved_quantity: number;
    listing_price: number | null;
    estimated_market_value: number | null;
  }>;
  onPublished: () => void;
}

export function EbayPublishDialog({
  open,
  onOpenChange,
  ebayConnections,
  inventoryItems,
  onPublished,
}: EbayPublishDialogProps) {
  const [connectionId, setConnectionId] = useState(
    ebayConnections[0]?.id ?? ""
  );
  const [profiles, setProfiles] = useState<EbaySellingProfileRecord[]>([]);
  const [profileId, setProfileId] = useState<string>("none");
  const [marketplaceId, setMarketplaceId] = useState<string>(
    getEbayMarketplaceInfo(ebayConnections[0]?.region).marketplaceId
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [validations, setValidations] = useState<EbayListingValidationItem[]>(
    []
  );
  const [limitStatus, setLimitStatus] = useState<ListingLimitStatus | null>(
    null
  );
  const [validating, setValidating] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [publishSummary, setPublishSummary] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !connectionId) return;
    let cancelled = false;
    fetch(`/api/marketplaces/ebay/profiles?connectionId=${connectionId}`)
      .then((r) => (r.ok ? r.json() : { profiles: [] }))
      .then((json) => {
        if (cancelled) return;
        const list: EbaySellingProfileRecord[] = json.profiles ?? [];
        setProfiles(list);
        const def = list.find((p) => p.is_default) ?? list[0];
        if (def) {
          setProfileId(def.id);
          setMarketplaceId(def.marketplace_id);
        }
      })
      .catch(() => {
        if (!cancelled) setProfiles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, connectionId]);

  function toggleItem(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setValidations([]);
    setLimitStatus(null);
    setPublishSummary(null);
  }

  async function handleValidatePreview() {
    if (!connectionId || selectedIds.size === 0) return;
    setValidating(true);
    setError(null);
    setPublishSummary(null);
    try {
      const res = await fetch("/api/marketplaces/ebay/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId,
          profileId: profileId === "none" ? null : profileId,
          marketplaceId,
          inventoryItemIds: Array.from(selectedIds),
          previewOnly: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Validation failed.");
        return;
      }
      setValidations(json.items ?? []);
      setLimitStatus(json.limitStatus ?? null);
    } finally {
      setValidating(false);
    }
  }

  async function handlePublishLive() {
    if (!connectionId || selectedIds.size === 0) return;
    setPublishing(true);
    setError(null);
    try {
      const res = await fetch("/api/marketplaces/ebay/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId,
          profileId: profileId === "none" ? null : profileId,
          marketplaceId,
          inventoryItemIds: Array.from(selectedIds),
          previewOnly: false,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Publish failed.");
        return;
      }
      if (json.limitStatus) setLimitStatus(json.limitStatus);
      setPublishSummary(
        `Published ${json.publishedCount} listing(s) to ${marketplaceId}${
          json.failedCount > 0 ? ` (${json.failedCount} failed)` : ""
        }${json.limitBlockedCount > 0 ? ` · ${json.limitBlockedCount} blocked by your listing limit` : ""}.`
      );
      onPublished();
    } finally {
      setPublishing(false);
    }
  }

  const validCount = validations.filter((v) => v.valid).length;
  const activeProfile = profiles.find((p) => p.id === profileId);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-base">
            Validate &amp; Publish to eBay
          </DialogTitle>
          <DialogDescription className="text-xs">
            Preview generated titles, item specifics, and policy validation
            checks before publishing via the official eBay Inventory API.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}
        {publishSummary && (
          <Alert>
            <CheckCircle2 className="h-4 w-4" />
            <AlertDescription className="text-xs">
              {publishSummary}
            </AlertDescription>
          </Alert>
        )}

        <div className="space-y-4">
          <div className="grid gap-2.5 sm:grid-cols-3">
            <div className="space-y-1">
              <Label className="text-xs">eBay Account</Label>
              <Select
                value={connectionId}
                onValueChange={(v) => {
                  if (v) {
                    setConnectionId(v);
                    setValidations([]);
                    setLimitStatus(null);
                  }
                }}
              >
                <SelectTrigger className="h-8 text-xs w-full">
                  <SelectValue>
                    {ebayConnections.find((c) => c.id === connectionId)
                      ? `eBay (${ebayConnections.find((c) => c.id === connectionId)!.region})`
                      : "Select eBay account"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {ebayConnections.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      eBay ({c.region}) · {c.status}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Selling Profile</Label>
              <Select
                value={profileId}
                onValueChange={(v) => {
                  if (v) {
                    setProfileId(v);
                    const found = profiles.find((p) => p.id === v);
                    if (found) setMarketplaceId(found.marketplace_id);
                    setValidations([]);
                  }
                }}
              >
                <SelectTrigger className="h-8 text-xs w-full">
                  <SelectValue>
                    {activeProfile ? activeProfile.name : "No profile (use defaults)"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No profile (use defaults)</SelectItem>
                  {profiles.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name} ({p.marketplace_id})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Marketplace</Label>
              <Select
                value={marketplaceId}
                onValueChange={(v) => {
                  if (v) {
                    setMarketplaceId(v);
                    setValidations([]);
                  }
                }}
              >
                <SelectTrigger className="h-8 text-xs w-full">
                  <SelectValue>
                    {getEbayMarketplaceInfo(marketplaceId).label}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {EBAY_MARKETPLACES.map((mp) => (
                    <SelectItem key={mp.marketplaceId} value={mp.marketplaceId}>
                      {mp.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Inventory selection */}
          <div className="space-y-1.5">
            <Label className="text-xs">
              Select Inventory Items ({selectedIds.size} selected)
            </Label>
            <div className="max-h-44 overflow-y-auto rounded-md border divide-y">
              {inventoryItems.map((item) => {
                const avail = Math.max(0, item.quantity - item.reserved_quantity);
                return (
                  <label
                    key={item.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-muted/30 cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(item.id)}
                        onChange={() => toggleItem(item.id)}
                      />
                      <span className="font-medium truncate">
                        {item.card_name}
                      </span>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {item.sku}
                      </span>
                    </div>
                    <span className="text-[11px] tabular-nums text-muted-foreground shrink-0">
                      Qty {avail} · $
                      {Number(
                        item.listing_price ?? item.estimated_market_value ?? 0
                      ).toFixed(2)}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          {limitStatus && limitStatus.effectiveRemaining !== null && (
            <div
              className={`rounded-md border px-3 py-2 text-xs ${
                limitStatus.effectiveRemaining === 0
                  ? "border-destructive/30 bg-destructive/10 text-destructive"
                  : "bg-muted/30 text-muted-foreground"
              }`}
            >
              {limitStatus.effectiveRemaining === 0
                ? getListingLimitBlockMessage(limitStatus, "eBay")
                : `eBay listing limit: ${limitStatus.effectiveRemaining} listing${limitStatus.effectiveRemaining === 1 ? "" : "s"} can still be sent in the current limit period.`}
            </div>
          )}

          {/* Validation Preview Results */}
          {validations.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs">
                  Listing Validation &amp; Preview ({validCount}/{validations.length}{" "}
                  ready)
                </Label>
              </div>
              <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
                {validations.map((v) => (
                  <div
                    key={v.inventoryItemId}
                    className={`rounded-md border p-2.5 text-xs space-y-1.5 ${
                      v.valid
                        ? "border-emerald-500/30 bg-emerald-500/5"
                        : "border-destructive/40 bg-destructive/5"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold truncate">
                          {v.preview.title}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          SKU {v.sku} · {v.preview.marketplaceId} · Cat{" "}
                          {v.preview.categoryId} · Qty {v.preview.quantity} ·{" "}
                          {v.preview.currency} ${v.preview.price.toFixed(2)}
                        </p>
                      </div>
                      <Badge
                        variant={v.valid ? "default" : "destructive"}
                        className="text-[10px] shrink-0"
                      >
                        {v.valid ? "Ready" : "Blocked"}
                      </Badge>
                    </div>

                    {v.missingRequirements.length > 0 && (
                      <ul className="space-y-0.5 text-[11px] text-destructive">
                        {v.missingRequirements.map((req, idx) => (
                          <li key={idx} className="flex items-center gap-1">
                            <ShieldAlert className="h-3 w-3 shrink-0" />
                            {req}
                          </li>
                        ))}
                      </ul>
                    )}

                    {v.warnings.length > 0 && (
                      <p className="text-[10px] text-amber-500">
                        Note: {v.warnings.join(" · ")}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Close
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={validating || selectedIds.size === 0 || !connectionId}
            onClick={handleValidatePreview}
          >
            {validating ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Eye className="mr-1.5 h-3.5 w-3.5" />
            )}
            Validate &amp; Preview
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={
              publishing ||
              validCount === 0 ||
              limitStatus?.effectiveRemaining === 0
            }
            onClick={handlePublishLive}
          >
            {publishing ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="mr-1.5 h-3.5 w-3.5" />
            )}
            Publish Valid ({validCount})
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
