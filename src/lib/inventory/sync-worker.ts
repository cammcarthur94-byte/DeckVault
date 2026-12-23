import type { SupabaseClient } from "@supabase/supabase-js";
import type { FetchLike } from "@/lib/marketplaces/ebay-api";
import {
  updateEbayListingQuantity,
  withdrawSingleEbayListingRow,
} from "@/lib/marketplaces/ebay-workflows";
import { syncShopifyListingQuantity } from "@/lib/marketplaces/shopify-workflows";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import { calculateInventoryNumbers } from "@/lib/listings/inventory-groups";
import {
  isMissingRelationError,
  recordInventoryConflict,
} from "@/lib/inventory/stock";
import {
  recordBackgroundJobFailure,
  recordMarketplaceApiFailure,
} from "@/lib/monitoring/logger";

export interface InventorySyncQueueSummary {
  processed: number;
  completed: number;
  failed: number;
  retried: number;
  errors: string[];
  error?: string;
}

interface QueueJobRow {
  id: string;
  business_id: string;
  connection_id: string;
  listing_id: string;
  inventory_item_id: string;
  provider: string | null;
  action: "set_quantity" | "end_listing";
  target_quantity: number | null;
  reason: string | null;
  status: string;
  attempts: number;
  max_attempts: number;
  listing?: ListingWithConnection | ListingWithConnection[] | null;
  inventory?:
    | { id: string; quantity: number | null; reserved_quantity: number | null; sold_quantity?: number | null }
    | Array<{ id: string; quantity: number | null; reserved_quantity: number | null; sold_quantity?: number | null }>
    | null;
}

interface ListingWithConnection {
  id: string;
  status: string | null;
  quantity: number | null;
  external_offer_id?: string | null;
  external_listing_id?: string | null;
  marketplace_id?: string | null;
  metadata?: Record<string, unknown> | null;
  connection?:
    | (Record<string, unknown> & { id: string; provider?: string; status?: string })
    | Array<Record<string, unknown> & { id: string; provider?: string; status?: string }>
    | null;
}

function unwrap<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

function retryDelayMs(attempt: number): number {
  const schedule = [60_000, 300_000, 900_000, 3_600_000, 14_400_000];
  return schedule[Math.min(Math.max(0, attempt - 1), schedule.length - 1)];
}

async function resolveListingConflicts(
  supabase: SupabaseClient,
  businessId: string,
  listingId: string
): Promise<void> {
  try {
    await supabase
      .from("inventory_conflicts")
      .update({
        status: "resolved",
        resolved_at: new Date().toISOString(),
        details: { resolution: "Marketplace confirmed the updated listing state." },
      })
      .eq("business_id", businessId)
      .eq("listing_id", listingId)
      .eq("status", "open")
      .in("conflict_type", ["sync_failure", "quantity_mismatch"]);
  } catch {
    // Non-fatal.
  }
}

export async function recoverStaleInventorySyncJobs(
  supabase: SupabaseClient,
  opts: {
    businessId?: string;
    staleBefore: Date;
    nowIso?: string;
  }
): Promise<{ requeued: number; failed: number; error?: string }> {
  const nowIso = opts.nowIso ?? new Date().toISOString();
  let query = supabase
    .from("inventory_sync_queue")
    .select("id, business_id, attempts, max_attempts")
    .eq("status", "processing")
    .lt("updated_at", opts.staleBefore.toISOString());
  if (opts.businessId) query = query.eq("business_id", opts.businessId);

  const { data: staleJobs, error } = await query;
  if (error) {
    if (isMissingRelationError(error)) return { requeued: 0, failed: 0 };
    return { requeued: 0, failed: 0, error: error.message };
  }

  let requeued = 0;
  let failed = 0;
  for (const raw of staleJobs ?? []) {
    const id = String((raw as { id?: unknown }).id ?? "");
    if (!id) continue;
    const attempts = Math.max(0, Number((raw as { attempts?: unknown }).attempts) || 0);
    const maxAttempts = Math.max(
      1,
      Number((raw as { max_attempts?: unknown }).max_attempts) || 5
    );
    const shouldRetry = attempts < maxAttempts;
    const recoveryError = shouldRetry
      ? "Recovered abandoned inventory sync job."
      : "Inventory sync job exceeded maximum attempts after interruption.";
    const { error: updateError } = await supabase
      .from("inventory_sync_queue")
      .update(
        shouldRetry
          ? {
              status: "pending",
              next_attempt_at: nowIso,
              last_error: recoveryError,
              updated_at: nowIso,
            }
          : {
              status: "failed",
              last_error: recoveryError,
              updated_at: nowIso,
            }
      )
      .eq("id", id)
      .eq("status", "processing");
    if (updateError) continue;
    if (shouldRetry) {
      requeued += 1;
    } else {
      failed += 1;
      await recordBackgroundJobFailure(
        {
          event: "inventory_sync_stale_failed",
          jobId: id,
          businessId: opts.businessId ?? null,
          message: recoveryError,
          service: "inventory_sync",
        },
        supabase
      );
    }
  }
  return { requeued, failed };
}

export async function processInventorySyncQueue(
  supabase: SupabaseClient,
  opts?: { businessId?: string; limit?: number; fetchImpl?: FetchLike }
): Promise<InventorySyncQueueSummary> {
  const summary: InventorySyncQueueSummary = {
    processed: 0,
    completed: 0,
    failed: 0,
    retried: 0,
    errors: [],
  };
  const nowIso = new Date().toISOString();

  // Recover jobs abandoned in "processing" by a crashed or timed-out worker.
  const staleRecovery = await recoverStaleInventorySyncJobs(supabase, {
    businessId: opts?.businessId,
    staleBefore: new Date(Date.now() - 15 * 60 * 1000),
    nowIso,
  });
  summary.failed += staleRecovery.failed;
  if (staleRecovery.requeued > 0) {
    summary.errors.push(
      `Recovered ${staleRecovery.requeued} abandoned inventory sync job${staleRecovery.requeued === 1 ? "" : "s"}.`
    );
  }
  if (staleRecovery.error) {
    summary.error = staleRecovery.error;
  }

  let query = supabase
    .from("inventory_sync_queue")
    .select(
      "*, listing:marketplace_listings(id, status, quantity, external_offer_id, external_listing_id, marketplace_id, metadata, connection:marketplace_connections(*)), inventory:inventory_items(id, quantity, reserved_quantity)"
    )
    .eq("status", "pending")
    .lte("next_attempt_at", nowIso)
    .order("created_at", { ascending: true })
    .limit(Math.max(1, Math.min(100, opts?.limit ?? 25)));
  if (opts?.businessId) query = query.eq("business_id", opts.businessId);

  const { data: jobs, error: jobsErr } = await query;
  if (jobsErr) {
    if (isMissingRelationError(jobsErr)) {
      return { ...summary, error: "Inventory sync queue is not available until migration 0005 is applied." };
    }
    return { ...summary, error: jobsErr.message };
  }

  for (const rawJob of jobs ?? []) {
    const job = rawJob as unknown as QueueJobRow;
    const attempts = Math.max(0, Number(job.attempts) || 0);
    const maxAttempts = Math.max(1, Number(job.max_attempts) || 5);
    if (attempts >= maxAttempts) {
      await supabase
        .from("inventory_sync_queue")
        .update({ status: "failed", updated_at: nowIso, last_error: "Maximum retry attempts reached." })
        .eq("id", job.id)
        .eq("status", "pending");
      continue;
    }

    // Claim the job atomically so parallel workers do not double-process it.
    const { data: claimed } = await supabase
      .from("inventory_sync_queue")
      .update({
        status: "processing",
        attempts: attempts + 1,
        updated_at: nowIso,
      })
      .eq("id", job.id)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();
    if (!claimed) continue;
    summary.processed += 1;

    const listing = unwrap(job.listing);
    const connection = unwrap(listing?.connection);
    const inventory = unwrap(job.inventory);

    let failure: { message: string; retryable: boolean } | null = null;
    let confirmed = false;
    let resolvedAction: "set_quantity" | "end_listing" = job.action;
    let plannedQuantity = 0;

    try {
      if (!listing) {
        failure = { message: "Marketplace listing no longer exists.", retryable: false };
      } else if (!connection) {
        failure = { message: "Marketplace connection no longer exists.", retryable: false };
      } else if (listing.status === "ended") {
        // Never relist an ended listing automatically; the desired state is met.
        confirmed = true;
      } else if (listing.status && listing.status !== "active") {
        failure = {
          message: `Listing is not active (status: ${listing.status}); sync was not sent.`,
          retryable: false,
        };
      } else if (!inventory) {
        failure = { message: "Inventory item no longer exists.", retryable: false };
      } else {
        const available = calculateInventoryNumbers({
          quantity: inventory.quantity,
          reserved_quantity: inventory.reserved_quantity,
          sold_quantity: inventory.sold_quantity,
        }).availableQuantity;
        // Respect the allocation plan stored on the job. Older jobs without a
        // target quantity fall back to the current available stock. Never send
        // more than current available stock, even when a queued target is stale.
        const queuedTarget =
          job.target_quantity === null || job.target_quantity === undefined
            ? null
            : Math.max(0, Math.floor(Number(job.target_quantity) || 0));
        const targetQuantity =
          queuedTarget === null ? available : Math.min(queuedTarget, available);
        resolvedAction = job.action === "end_listing" ? "end_listing" : "set_quantity";
        plannedQuantity = resolvedAction === "end_listing" ? 0 : targetQuantity;
        const provider = (
          job.provider ||
          connection.provider ||
          "unknown"
        ).toLowerCase();

        if (provider === "ebay") {
          if (connection.status && connection.status !== "connected") {
            failure = {
              message: "eBay connection is not connected. Reconnect eBay in Settings.",
              retryable: false,
            };
          } else {
            const offerId =
              (typeof listing.external_offer_id === "string" && listing.external_offer_id) ||
              (typeof listing.external_listing_id === "string" && listing.external_listing_id) ||
              null;
            if (!offerId) {
              failure = {
                message: "eBay listing is missing its offer ID. Republish or relink it.",
                retryable: false,
              };
            } else if (resolvedAction === "end_listing") {
              const res = await withdrawSingleEbayListingRow(supabase, {
                businessId: job.business_id,
                connection: connection as unknown as MarketplaceConnectionRecord,
                offerId,
                marketplaceId: listing.marketplace_id ?? null,
                fetchImpl: opts?.fetchImpl,
              });
              if (!res.ok) {
                failure = {
                  message: res.error || "eBay did not confirm the listing withdrawal.",
                  retryable: true,
                };
              } else {
                const confirmedIso = new Date().toISOString();
                const { error: patchErr } = await supabase
                  .from("marketplace_listings")
                  .update({
                    status: "ended",
                    quantity: 0,
                    last_synced_at: confirmedIso,
                    last_error: null,
                    ended_at: confirmedIso,
                  })
                  .eq("id", listing.id)
                  .eq("business_id", job.business_id);
                if (patchErr) {
                  failure = {
                    message: `eBay ended the listing but DeckLedger could not save the result: ${patchErr.message}`,
                    retryable: true,
                  };
                } else {
                  confirmed = true;
                }
              }
            } else {
              const res = await updateEbayListingQuantity(supabase, {
                businessId: job.business_id,
                connection: connection as unknown as MarketplaceConnectionRecord,
                offerId,
                marketplaceId: listing.marketplace_id ?? null,
                quantity: plannedQuantity,
                fetchImpl: opts?.fetchImpl,
              });
              if (!res.ok) {
                failure = {
                  message: res.error || "eBay did not confirm the quantity update.",
                  retryable: true,
                };
              } else {
                const confirmedIso = new Date().toISOString();
                const { error: patchErr } = await supabase
                  .from("marketplace_listings")
                  .update({
                    quantity: plannedQuantity,
                    last_synced_at: confirmedIso,
                    last_error: null,
                  })
                  .eq("id", listing.id)
                  .eq("business_id", job.business_id);
                if (patchErr) {
                  failure = {
                    message: `eBay confirmed the quantity but DeckLedger could not save it: ${patchErr.message}`,
                    retryable: true,
                  };
                } else {
                  confirmed = true;
                }
              }
            }
          }
        } else if (provider === "shopify") {
          if (connection.status && connection.status !== "connected") {
            failure = {
              message: "Shopify connection is not connected. Reconnect Shopify in Settings.",
              retryable: false,
            };
          } else {
            const res = await syncShopifyListingQuantity(supabase, {
              businessId: job.business_id,
              connectionId: job.connection_id,
              listingId: listing.id,
              availableQuantity: plannedQuantity,
              fetchImpl: opts?.fetchImpl,
            });
            if (!res.ok) {
              failure = {
                message: res.error || "Shopify did not confirm the inventory update.",
                retryable: res.retryable ?? true,
              };
            } else {
              confirmed = true;
            }
          }
        } else {
          failure = {
            message: `Automatic inventory sync is not supported for ${provider}. Update this listing manually.`,
            retryable: false,
          };
        }
      }
    } catch (error) {
      failure = {
        message: error instanceof Error ? error.message : "Unexpected sync error.",
        retryable: true,
      };
    }

    if (confirmed) {
      const confirmedIso = new Date().toISOString();
      await supabase
        .from("inventory_sync_queue")
        .update({
          status: "completed",
          confirmed_at: confirmedIso,
          updated_at: confirmedIso,
          last_error: null,
        })
        .eq("id", job.id);
      await resolveListingConflicts(supabase, job.business_id, job.listing_id);
      summary.completed += 1;
      continue;
    }

    const message = failure?.message || "Marketplace sync failed.";
    const retryable = failure?.retryable ?? true;
    const nextAttempts = attempts + 1;
    const finalFailure = !retryable || nextAttempts >= maxAttempts;
    const failIso = new Date().toISOString();
    const errorLabel = `Inventory sync failed (${resolvedAction === "end_listing" ? "delist" : "quantity update"}): ${message}`;

    if (finalFailure) {
      await supabase
        .from("inventory_sync_queue")
        .update({
          status: "failed",
          last_error: errorLabel,
          updated_at: failIso,
        })
        .eq("id", job.id);
      await recordBackgroundJobFailure(
        {
          event: "inventory_sync_failed",
          jobId: job.id,
          businessId: job.business_id,
          message: errorLabel,
          service: "inventory_sync",
          metadata: { provider: job.provider, action: resolvedAction },
        },
        supabase
      );
      await recordMarketplaceApiFailure(
        {
          provider: (job.provider || "unknown").toLowerCase(),
          event: resolvedAction === "end_listing" ? "delist_failed" : "quantity_update_failed",
          message: errorLabel,
          businessId: job.business_id,
          connectionId: job.connection_id,
          metadata: { listingId: job.listing_id, inventoryItemId: job.inventory_item_id },
        },
        supabase
      );
      summary.failed += 1;
    } else {
      const nextAt = new Date(Date.now() + retryDelayMs(nextAttempts)).toISOString();
      await supabase
        .from("inventory_sync_queue")
        .update({
          status: "pending",
          last_error: errorLabel,
          next_attempt_at: nextAt,
          updated_at: failIso,
        })
        .eq("id", job.id);
      summary.retried += 1;
    }
    summary.errors.push(errorLabel);

    if (listing) {
      await supabase
        .from("marketplace_listings")
        .update({ last_error: errorLabel })
        .eq("id", listing.id)
        .eq("business_id", job.business_id);
    }
    await recordInventoryConflict(supabase, {
      businessId: job.business_id,
      inventoryItemId: job.inventory_item_id,
      listingId: job.listing_id,
      connectionId: job.connection_id,
      conflictType: "sync_failure",
      severity: "critical",
      details: {
        action: resolvedAction,
        provider: job.provider,
        attempts: nextAttempts,
        final_failure: finalFailure,
        error: message,
        reason: job.reason,
      },
    });
  }

  return summary;
}

export async function retryFailedInventorySync(
  supabase: SupabaseClient,
  params: { businessId: string }
): Promise<{ requeued: number; error?: string }> {
  const nowIso = new Date().toISOString();
  try {
    const { data, error } = await supabase
      .from("inventory_sync_queue")
      .update({
        status: "pending",
        attempts: 0,
        next_attempt_at: nowIso,
        updated_at: nowIso,
        last_error: null,
      })
      .eq("business_id", params.businessId)
      .eq("status", "failed")
      .select("id");
    if (error) {
      if (isMissingRelationError(error)) return { requeued: 0 };
      return { requeued: 0, error: error.message };
    }
    return { requeued: (data ?? []).length };
  } catch {
    return { requeued: 0 };
  }
}
