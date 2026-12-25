"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Store,
  Wrench,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { ConfirmationDialog } from "@/components/shared/confirmation-dialog";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import {
  asProvider,
  getProviderDisplayName,
  type ListingRow,
} from "@/components/listings/listing-types";
import type { InventoryGroup } from "@/lib/listings/inventory-groups";

export interface IssueConnectionOption {
  id: string;
  provider: string;
  region?: string | null;
  account_identifier?: string | null;
  shop_domain?: string | null;
  policies?: Record<string, unknown> | null;
}

interface ListingIssueSheetProps {
  open: boolean;
  group: InventoryGroup | null;
  connections: IssueConnectionOption[];
  syncing: boolean;
  onClose: () => void;
  onOpenDetails: (listingId: string) => void;
  onEdit: (listing: ListingRow) => void;
  onSyncItem: (inventoryItemId: string) => Promise<void>;
  onRefresh: () => Promise<void> | void;
  issuePosition?: { current: number; total: number };
  onNextIssue?: () => void;
}

interface IssueEntry {
  key: string;
  connectionId: string | null;
  provider: string;
  accountLabel: string;
  label: string;
  detail: string;
  kind:
    | "policy"
    | "mapping"
    | "location"
    | "connection"
    | "inventory"
    | "sync"
    | "duplicate";
  listing: ListingRow | null;
}

interface PolicyRecord {
  id: string;
  policy_type: string;
  policy_id: string;
  name: string;
  marketplace_id: string;
}

function classifyIssue(error: string): {
  kind: IssueEntry["kind"];
  label: string;
} {
  const lower = error.toLowerCase();
  if (
    lower.includes("policy") ||
    lower.includes("policies") ||
    (lower.includes("ebay") &&
      (lower.includes("merchant inventory location") ||
        lower.includes("merchant location")))
  ) {
    return { kind: "policy", label: "eBay Setup Required" };
  }
  if (lower.includes("inventory item mapping")) {
    return { kind: "mapping", label: "Shopify Mapping Missing" };
  }
  if (lower.includes("location")) {
    return { kind: "location", label: "Shopify Location Required" };
  }
  if (
    lower.includes("credential") ||
    lower.includes("reconnect") ||
    lower.includes("unauthorized") ||
    lower.includes("token")
  ) {
    return { kind: "connection", label: "Reconnect Marketplace" };
  }
  if (
    lower.includes("stock") ||
    lower.includes("quantity") ||
    lower.includes("oversell")
  ) {
    return { kind: "inventory", label: "Inventory Quantity Issue" };
  }
  return { kind: "sync", label: "Marketplace Sync Issue" };
}

function ebayMarketplaceId(region: string | null | undefined): string {
  const value = (region || "US").trim().toUpperCase();
  return value.startsWith("EBAY_") ? value : `EBAY_${value}`;
}

function DuplicateFix({
  group,
  connectionId,
  onResolved,
}: {
  group: InventoryGroup;
  connectionId: string;
  onResolved: () => Promise<void> | void;
}) {
  const duplicates = useMemo(
    () =>
      group.publications.filter((pub) => {
        if (pub.connectionId !== connectionId) return false;
        if (pub.statusKey === "ended") return false;
        const meta = (pub.listing.metadata ?? {}) as Record<string, unknown>;
        return meta.additionalListingConfirmed !== true;
      }),
    [group.publications, connectionId]
  );
  const [keepId, setKeepId] = useState(duplicates[0]?.listingId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  async function handleResolve(confirmed = false) {
    const archiveListingIds = duplicates
      .map((pub) => pub.listingId)
      .filter((id) => id !== keepId);
    if (!keepId || archiveListingIds.length === 0) {
      setError("Choose the one listing to keep.");
      return;
    }
    if (!confirmed) {
      setConfirmOpen(true);
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/inventory/duplicate-listings/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId,
          inventoryItemId: group.inventoryItemId,
          keepListingId: keepId,
          archiveListingIds,
          confirm: true,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        setError(json.error || "Could not resolve duplicate listings.");
        return;
      }
      setMessage(
        `Archived ${json.archivedListingIds?.length ?? archiveListingIds.length} duplicate listing(s). Kept listing retained and sync queued.`
      );
      await onResolved();
    } catch {
      setError("Network error while resolving duplicate listings.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-md border bg-background p-3">
      <p className="text-[11px] text-muted-foreground">
        Choose the one listing to keep. The other duplicate marketplace
        product(s) will be archived on the marketplace first, then marked ended
        in DeckLedger. Inventory quantity is not changed.
      </p>
      <div className="space-y-1.5">
        {duplicates.map((pub) => (
          <label
            key={pub.listingId}
            className="flex cursor-pointer items-start gap-2 rounded border p-2 text-[11px]"
          >
            <input
              type="radio"
              name={`keep-${connectionId}`}
              checked={keepId === pub.listingId}
              onChange={() => setKeepId(pub.listingId)}
              className="mt-0.5"
            />
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-foreground">
                {pub.listing.title}
              </span>
              <span className="block truncate text-muted-foreground">
                SKU {pub.listing.sku} · {pub.statusKey} ·{" "}
                {pub.listing.external_product_id ||
                  pub.listing.external_listing_id ||
                  "No external ID"}
              </span>
            </span>
          </label>
        ))}
      </div>
      {error && (
        <p className="rounded border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-[11px] text-destructive">
          {error}
        </p>
      )}
      {message && (
        <p className="flex items-start gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/5 px-2 py-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />
          {message}
        </p>
      )}
      <Button
        type="button"
        size="xs"
        disabled={busy || duplicates.length < 2}
        onClick={() => void handleResolve()}
      >
        {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
        Archive Duplicates and Keep Selected
      </Button>
      <ConfirmationDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Archive duplicate listings?"
        description={`Archive ${
          duplicates.filter((pub) => pub.listingId !== keepId).length
        } duplicate marketplace listing(s) and keep the selected one? The marketplace product is archived, not deleted, and inventory quantity is not changed.`}
        confirmLabel="Archive duplicates"
        destructive
        busy={busy}
        onConfirm={() => {
          setConfirmOpen(false);
          void handleResolve(true);
        }}
      />
    </div>
  );
}

function EbayPolicyFix({
  connection,
  onSaved,
}: {
  connection: IssueConnectionOption;
  onSaved: (result?: {
    valid?: boolean;
    clearedCount?: number;
    remainingCount?: number;
    error?: string | null;
  }) => void;
}) {
  const marketplaceId = ebayMarketplaceId(connection.region);
  const savedPolicies = (connection.policies ?? {}) as Record<string, unknown>;
  const initialShipping =
    typeof savedPolicies.shippingPolicyId === "string"
      ? savedPolicies.shippingPolicyId
      : "";
  const initialReturn =
    typeof savedPolicies.returnPolicyId === "string"
      ? savedPolicies.returnPolicyId
      : "";
  const initialPayment =
    typeof savedPolicies.paymentPolicyId === "string"
      ? savedPolicies.paymentPolicyId
      : "";

  const [policies, setPolicies] = useState<PolicyRecord[]>([]);
  const [shippingId, setShippingId] = useState(initialShipping);
  const [returnId, setReturnId] = useState(initialReturn);
  const [paymentId, setPaymentId] = useState(initialPayment);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"sync" | "save" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const applyPolicies = useCallback(
    (next: PolicyRecord[]) => {
      setPolicies(next);
      const pick = (
        type: string,
        current: string,
        saved: string
      ): string => {
        const forType = next.filter((p) => p.policy_type === type);
        if (current && forType.some((p) => p.policy_id === current)) {
          return current;
        }
        if (saved && forType.some((p) => p.policy_id === saved)) {
          return saved;
        }
        return forType[0]?.policy_id ?? "";
      };
      setShippingId((current) => pick("fulfillment", current, initialShipping));
      setReturnId((current) => pick("return", current, initialReturn));
      setPaymentId((current) => pick("payment", current, initialPayment));
    },
    [initialShipping, initialReturn, initialPayment]
  );

  useEffect(() => {
    let cancelled = false;
    const url = `/api/marketplaces/ebay/policies?connectionId=${encodeURIComponent(connection.id)}&marketplaceId=${encodeURIComponent(marketplaceId)}`;
    fetch(url)
      .then(async (res) => ({
        ok: res.ok,
        json: await res.json().catch(() => ({})),
      }))
      .then(({ ok, json }) => {
        if (cancelled) return;
        if (!ok) {
          setError(json.error || "Could not load eBay policies.");
          return;
        }
        applyPolicies(
          Array.isArray(json.policies) ? (json.policies as PolicyRecord[]) : []
        );
      })
      .catch(() => {
        if (!cancelled) {
          setError("Network error while loading eBay policies.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [connection.id, marketplaceId, applyPolicies]);

  const grouped = useMemo(
    () => ({
      fulfillment: policies.filter((p) => p.policy_type === "fulfillment"),
      return: policies.filter((p) => p.policy_type === "return"),
      payment: policies.filter((p) => p.policy_type === "payment"),
    }),
    [policies]
  );

  async function handleSync() {
    setBusy("sync");
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/marketplaces/ebay/policies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sync",
          connectionId: connection.id,
          marketplaceIds: [marketplaceId],
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Could not sync eBay policies.");
        return;
      }
      applyPolicies(Array.isArray(json.policies) ? json.policies : []);
      if (json.notOptedIn) {
        setError(
          "This eBay account has not opted into business policies yet. Opt in on eBay Seller Hub, then sync again."
        );
      } else if (Array.isArray(json.errors) && json.errors.length > 0) {
        setError(json.errors.join(" | "));
      } else {
        setMessage("Synced policies from eBay. Select a policy for each type.");
      }
    } catch {
      setError("Network error while syncing eBay policies.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSave() {
    if (!shippingId || !returnId || !paymentId) {
      setError("Select shipping, return, and payment policies first.");
      return;
    }
    setBusy("save");
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/marketplaces/ebay/policies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_defaults",
          connectionId: connection.id,
          marketplaceId,
          shippingPolicyId: shippingId,
          returnPolicyId: returnId,
          paymentPolicyId: paymentId,
          merchantLocationKey:
            typeof savedPolicies.merchantLocationKey === "string"
              ? savedPolicies.merchantLocationKey
              : undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Could not save eBay policies.");
        return;
      }
      const revalidation = json.revalidation ?? {};
      if (revalidation.valid === false) {
        setError(
          `Policies saved, but validation still fails: ${revalidation.error || "check eBay policy and location configuration."}`
        );
      } else {
        const cleared = Number(revalidation.clearedCount ?? 0);
        setMessage(
          cleared > 0
            ? `Policies saved and validated. Cleared ${cleared} stale listing error${cleared === 1 ? "" : "s"}.`
            : "Policies saved and validated for this account."
        );
      }
      onSaved(revalidation);
    } catch {
      setError("Network error while saving eBay policies.");
    } finally {
      setBusy(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-md border bg-background px-3 py-2 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Loading eBay business policies...
      </div>
    );
  }

  return (
    <div className="space-y-2.5 rounded-md border bg-background p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold">
          Select {marketplaceId} business policies
        </p>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy !== null}
          onClick={() => void handleSync()}
        >
          {busy === "sync" ? (
            <Loader2 className="mr-1 h-3 w-3 animate-spin" />
          ) : (
            <RefreshCw className="mr-1 h-3 w-3" />
          )}
          Sync from eBay
        </Button>
      </div>

      {policies.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">
          No cached policies yet. Use Sync from eBay to import your shipping,
          return, and payment policies.
        </p>
      ) : (
        <div className="space-y-2">
          <label className="block space-y-1 text-[11px] font-medium">
            <span>Shipping policy</span>
            <select
              value={shippingId}
              onChange={(e) => setShippingId(e.target.value)}
              className="h-8 w-full rounded-md border bg-background px-2 text-xs font-normal"
            >
              <option value="">Select shipping policy</option>
              {grouped.fulfillment.map((p) => (
                <option key={p.id} value={p.policy_id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-[11px] font-medium">
            <span>Return policy</span>
            <select
              value={returnId}
              onChange={(e) => setReturnId(e.target.value)}
              className="h-8 w-full rounded-md border bg-background px-2 text-xs font-normal"
            >
              <option value="">Select return policy</option>
              {grouped.return.map((p) => (
                <option key={p.id} value={p.policy_id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-[11px] font-medium">
            <span>Payment policy</span>
            <select
              value={paymentId}
              onChange={(e) => setPaymentId(e.target.value)}
              className="h-8 w-full rounded-md border bg-background px-2 text-xs font-normal"
            >
              <option value="">Select payment policy</option>
              {grouped.payment.map((p) => (
                <option key={p.id} value={p.policy_id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {error && (
        <p className="rounded border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-[11px] text-destructive">
          {error}
        </p>
      )}
      {message && (
        <p className="flex items-start gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/5 px-2 py-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />
          {message}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="xs"
          disabled={busy !== null || !shippingId || !returnId || !paymentId}
          onClick={() => void handleSave()}
        >
          {busy === "save" && (
            <Loader2 className="mr-1 h-3 w-3 animate-spin" />
          )}
          Save Policies
        </Button>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          render={<Link href="/marketplaces" />}
          nativeButton={false}
        >
          Open Marketplace Settings
          <ExternalLink className="ml-1 h-3 w-3" />
        </Button>
      </div>
    </div>
  );
}

export function ListingIssueSheet({
  open,
  group,
  connections,
  syncing,
  onClose,
  onOpenDetails,
  onEdit,
  onSyncItem,
  onRefresh,
  issuePosition,
  onNextIssue,
}: ListingIssueSheetProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const issues = useMemo<IssueEntry[]>(() => {
    if (!group) return [];
    const seen = new Set<string>();
    const entries: IssueEntry[] = [];
    for (const pub of group.publications) {
      const rawError = (pub.syncError || "").trim();
      if (!rawError) continue;
      const classified = classifyIssue(rawError);
      const connection =
        connections.find((c) => c.id === pub.connectionId) ?? null;
      const accountLabel =
        connection?.account_identifier ||
        connection?.shop_domain ||
        group.accountGroups.find((acc) => acc.connectionId === pub.connectionId)
          ?.accountName ||
        getProviderDisplayName(pub.provider);
      const key = `${pub.connectionId ?? pub.provider}:${classified.kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        key,
        connectionId: pub.connectionId ?? null,
        provider: pub.provider ?? "unknown",
        accountLabel,
        label: classified.label,
        detail: rawError,
        kind: classified.kind,
        listing: pub.listing as unknown as ListingRow,
      });
    }
    for (const account of group.accountGroups) {
      if (!account.hasDuplicateListings || !account.connectionId) continue;
      const meta = connections.find((c) => c.id === account.connectionId);
      entries.push({
        key: `duplicate:${account.connectionId}`,
        connectionId: account.connectionId,
        provider: account.provider ?? "unknown",
        accountLabel:
          account.accountName ||
          meta?.account_identifier ||
          meta?.shop_domain ||
          account.displayLabel,
        label: `Duplicate ${getProviderDisplayName(account.provider)} Listings`,
        detail: `${account.listingCount} open listings exist for this inventory item in the same connected account. Keep one and archive the unwanted duplicate(s).`,
        kind: "duplicate",
        listing: account.primaryPublication.listing as unknown as ListingRow,
      });
    }
    if (group.hasOversellRisk) {
      entries.push({
        key: "oversell",
        connectionId: null,
        provider: "inventory",
        accountLabel: "Inventory stock",
        label: "Oversell Risk",
        detail:
          "Live marketplace quantities exceed available inventory stock. Reduce listing quantities or update on-hand stock.",
        kind: "inventory",
        listing: null,
      });
    }
    return entries;
  }, [group, connections]);

  const totalIssues = issues.length;

  async function runRepair(issue: IssueEntry, action: string) {
    if (!issue.connectionId) return;
    setBusyKey(issue.key);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/marketplaces/${encodeURIComponent(issue.connectionId)}/diagnostics`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Repair action failed.");
        return;
      }
      setMessage(
        action === "repair_shopify_mappings"
          ? "Shopify listing mappings repaired. Retry sync to verify."
          : action === "refresh_locations"
            ? "Shopify locations refreshed."
            : "Repair action completed."
      );
      await onRefresh();
    } catch {
      setError("Network error while running the repair action.");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>
            {group ? group.inventory.card_name : "Listing issue"}
          </SheetTitle>
          <SheetDescription className="text-xs">
            {group
              ? [
                  group.inventory.sku,
                  group.inventory.set_name,
                  group.inventory.card_number
                    ? `#${group.inventory.card_number}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : ""}
          </SheetDescription>
        </SheetHeader>

        {group && (
          <div className="space-y-3 px-4 pb-4">
            <div className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="font-medium">
                {totalIssues === 0
                  ? "No active listing issues"
                  : `${totalIssues} issue${totalIssues === 1 ? " needs" : "s need"} attention`}
              </span>
            </div>

            {error && (
              <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {error}
              </p>
            )}
            {message && (
              <p className="flex items-start gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {message}
              </p>
            )}

            {issues.length === 0 ? (
              <p className="rounded-md border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
                This item has no marketplace errors. Expand the row to manage
                its listings.
              </p>
            ) : (
              <div className="space-y-2.5">
                {issues.map((issue) => {
                  const connection = connections.find(
                    (c) => c.id === issue.connectionId
                  );
                  const isEbayPolicy =
                    issue.kind === "policy" &&
                    issue.provider.toLowerCase() === "ebay" &&
                    Boolean(connection);
                  return (
                    <div
                      key={issue.key}
                      className="space-y-2 rounded-lg border bg-muted/20 p-3 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <MarketplaceIcon
                            provider={asProvider(issue.provider)}
                            size="sm"
                            className="h-4 w-4 rounded-sm shadow-none ring-0"
                          />
                          <div>
                            <p className="font-semibold text-foreground">
                              {issue.label}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {issue.accountLabel}
                            </p>
                          </div>
                        </div>
                      </div>

                      <p className="break-words text-[11px] text-muted-foreground">
                        {issue.detail}
                      </p>

                      {issue.kind === "duplicate" && issue.connectionId && (
                        <DuplicateFix
                          group={group}
                          connectionId={issue.connectionId}
                          onResolved={() => onRefresh()}
                        />
                      )}

                      {isEbayPolicy && connection && (
                        <EbayPolicyFix
                          connection={connection}
                          onSaved={(result) => {
                            if (result?.valid === false) {
                              setError(
                                `Policies saved, but validation still fails: ${result.error || "check configuration."}`
                              );
                            } else {
                              setMessage(
                                result?.clearedCount
                                  ? `eBay business policies saved and validated. Cleared ${result.clearedCount} stale listing error${result.clearedCount === 1 ? "" : "s"}.`
                                  : "eBay business policies saved and validated."
                              );
                            }
                            void onRefresh();
                          }}
                        />
                      )}

                      <div className="flex flex-wrap items-center gap-1.5">
                        {issue.kind === "mapping" && issue.connectionId && (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={busyKey === issue.key}
                            onClick={() =>
                              void runRepair(issue, "repair_shopify_mappings")
                            }
                          >
                            {busyKey === issue.key ? (
                              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                            ) : (
                              <Wrench className="mr-1 h-3 w-3" />
                            )}
                            Repair Mapping
                          </Button>
                        )}
                        {issue.kind === "location" && issue.connectionId && (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={busyKey === issue.key}
                            onClick={() =>
                              void runRepair(issue, "refresh_locations")
                            }
                          >
                            {busyKey === issue.key ? (
                              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                            ) : (
                              <RefreshCw className="mr-1 h-3 w-3" />
                            )}
                            Refresh Locations
                          </Button>
                        )}
                        {issue.kind === "connection" && (
                          <Button
                            size="xs"
                            variant="outline"
                            render={<Link href="/marketplaces" />}
                            nativeButton={false}
                          >
                            <Store className="mr-1 h-3 w-3" />
                            Reconnect Account
                          </Button>
                        )}
                        {issue.listing && (
                          <>
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={busyKey !== null}
                              onClick={() => onOpenDetails(issue.listing!.id)}
                            >
                              View Details
                            </Button>
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              onClick={() => {
                                onClose();
                                onEdit(issue.listing!);
                              }}
                            >
                              Edit Listing
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5 border-t pt-3">
              {group.publications.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  disabled={syncing}
                  onClick={() => void onSyncItem(group.inventoryItemId)}
                >
                  {syncing ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Retry Sync
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                render={<Link href="/inventory/cleanup?category=marketplace_conflicts" />}
                nativeButton={false}
                onClick={onClose}
              >
                Open Inventory Cleanup
              </Button>
              <Button
                size="sm"
                variant="ghost"
                render={<Link href="/marketplaces" />}
                nativeButton={false}
                onClick={onClose}
              >
                Marketplaces
              </Button>
            </div>
          </div>
        )}

        <SheetFooter className="flex-row flex-wrap items-center justify-between gap-2">
          {issuePosition && issuePosition.total > 1 ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              Selected item {issuePosition.current} of {issuePosition.total}
            </span>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-1.5">
            {onNextIssue &&
              issuePosition &&
              issuePosition.current < issuePosition.total && (
                <Button
                  type="button"
                  size="sm"
                  onClick={onNextIssue}
                >
                  Next Issue
                </Button>
              )}
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
