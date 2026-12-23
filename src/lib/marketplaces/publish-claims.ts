import type { SupabaseClient } from "@supabase/supabase-js";

export interface MarketplacePublishClaim {
  id: string;
  business_id: string;
  connection_id: string;
  provider: string;
  marketplace_id: string;
  inventory_item_id?: string | null;
  listing_id?: string | null;
  sku?: string | null;
  idempotency_key: string;
  status: "claimed" | "completed" | "failed" | "released" | string;
  attempts?: number | null;
  external_offer_id?: string | null;
  external_listing_id?: string | null;
  lease_expires_at?: string | null;
  last_error?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface AcquirePublishClaimResult {
  ok: boolean;
  claim?: MarketplacePublishClaim;
  inProgress?: boolean;
  reclaimed?: boolean;
  error?: string;
}

const DEFAULT_CLAIM_LEASE_MS = 2 * 60 * 1000;

function isMissingClaimsTable(error: unknown): boolean {
  const err = error as { code?: string; message?: string } | null;
  const msg = (err?.message || "").toLowerCase();
  return (
    err?.code === "42P01" ||
    err?.code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    (msg.includes("relation") && msg.includes("marketplace_publish_claims"))
  );
}

function isUniqueViolation(error: unknown): boolean {
  const err = error as { code?: string; message?: string } | null;
  const msg = (err?.message || "").toLowerCase();
  return err?.code === "23505" || msg.includes("duplicate key") || msg.includes("unique");
}

function rowFrom(value: unknown): MarketplacePublishClaim | null {
  if (Array.isArray(value)) {
    return (value[0] as MarketplacePublishClaim | undefined) ?? null;
  }
  if (value && typeof value === "object") {
    return value as MarketplacePublishClaim;
  }
  return null;
}

export function buildPublishIdempotencyKey(params: {
  provider: string;
  connectionId: string;
  marketplaceId: string;
  inventoryItemId?: string | null;
  listingId?: string | null;
  mode?: string | null;
}): string {
  const target = params.listingId
    ? `listing:${params.listingId}`
    : `item:${params.inventoryItemId ?? "unknown"}`;
  const mode = params.mode ? `:${params.mode}` : "";
  return [
    params.provider.toLowerCase(),
    "publish",
    params.connectionId,
    params.marketplaceId,
    target,
  ].join(":") + mode;
}

/**
 * Acquires a persistent database publishing claim.
 *
 * - A fresh active claim returns inProgress so concurrent requests do not call
 *   the marketplace API twice.
 * - Completed/failed claims are reused by idempotency key, and retries keep any
 *   external offer/listing IDs saved from an interrupted request.
 * - A stale claim lease is reclaimed with a compare-and-set update.
 * - Insert unique conflicts re-read the winning claim instead of ignoring it.
 */
export async function acquireMarketplacePublishClaim(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connectionId: string;
    provider: string;
    marketplaceId: string;
    inventoryItemId?: string | null;
    listingId?: string | null;
    sku: string;
    idempotencyKey?: string;
    leaseMs?: number;
  }
): Promise<AcquirePublishClaimResult> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const leaseMs = Math.max(15_000, Number(params.leaseMs) || DEFAULT_CLAIM_LEASE_MS);
  const leaseIso = new Date(nowMs + leaseMs).toISOString();
  const idempotencyKey =
    params.idempotencyKey?.trim() ||
    buildPublishIdempotencyKey({
      provider: params.provider,
      connectionId: params.connectionId,
      marketplaceId: params.marketplaceId,
      inventoryItemId: params.inventoryItemId,
      listingId: params.listingId,
    });

  const { data: existing, error: existingErr } = await supabase
    .from("marketplace_publish_claims")
    .select("*")
    .eq("business_id", params.businessId)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();

  if (existingErr) {
    if (isMissingClaimsTable(existingErr)) {
      return {
        ok: false,
        error:
          "Marketplace publish claims table is not available until migration 0014 is applied.",
      };
    }
    return { ok: false, error: existingErr.message || "Could not read publish claim." };
  }

  const existingClaim = rowFrom(existing);
  if (existingClaim) {
    const leaseMsValue = existingClaim.lease_expires_at
      ? Date.parse(existingClaim.lease_expires_at)
      : 0;
    if (existingClaim.status === "claimed" && leaseMsValue > nowMs) {
      return {
        ok: false,
        inProgress: true,
        claim: existingClaim,
        error: "A publish request for this listing is already in progress. Wait and retry.",
      };
    }

    const nextAttempts = Math.max(0, Number(existingClaim.attempts) || 0) + 1;
    const { data: updated, error: updateErr } = await supabase
      .from("marketplace_publish_claims")
      .update({
        status: "claimed",
        attempts: nextAttempts,
        lease_expires_at: leaseIso,
        updated_at: nowIso,
        last_error: null,
      })
      .eq("id", existingClaim.id)
      .eq("business_id", params.businessId)
      .eq("updated_at", existingClaim.updated_at ?? "")
      .select("id");

    if (updateErr) {
      return { ok: false, error: updateErr.message || "Could not reclaim publish claim." };
    }
    const updatedRow = rowFrom(updated);
    if (updatedRow?.id) {
      return {
        ok: true,
        reclaimed: true,
        claim: {
          ...existingClaim,
          status: "claimed",
          attempts: nextAttempts,
          lease_expires_at: leaseIso,
          updated_at: nowIso,
          last_error: null,
        },
      };
    }

    // Another retry won the reclaim race. Re-read before returning an error.
    const { data: fresh } = await supabase
      .from("marketplace_publish_claims")
      .select("*")
      .eq("id", existingClaim.id)
      .eq("business_id", params.businessId)
      .maybeSingle();
    const freshClaim = rowFrom(fresh);
    if (
      freshClaim &&
      freshClaim.status === "claimed" &&
      freshClaim.lease_expires_at &&
      Date.parse(freshClaim.lease_expires_at) > Date.now()
    ) {
      return {
        ok: false,
        inProgress: true,
        claim: freshClaim,
        error: "A publish request for this listing is already in progress. Wait and retry.",
      };
    }
    return {
      ok: false,
      error: "Could not acquire the publish claim. Refresh and retry.",
    };
  }

  const { data: inserted, error: insertErr } = await supabase
    .from("marketplace_publish_claims")
    .insert({
      business_id: params.businessId,
      connection_id: params.connectionId,
      provider: params.provider,
      marketplace_id: params.marketplaceId,
      inventory_item_id: params.inventoryItemId ?? null,
      listing_id: params.listingId ?? null,
      sku: params.sku,
      idempotency_key: idempotencyKey,
      status: "claimed",
      attempts: 1,
      lease_expires_at: leaseIso,
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select("*")
    .single();

  if (!insertErr && inserted) {
    const claim = rowFrom(inserted);
    if (claim?.id) return { ok: true, claim };
    return { ok: false, error: "Publish claim insert did not return a claim row." };
  }

  if (!insertErr) {
    return { ok: false, error: "Publish claim insert did not return a claim row." };
  }

  if (isMissingClaimsTable(insertErr)) {
    return {
      ok: false,
      error:
        "Marketplace publish claims table is not available until migration 0014 is applied.",
    };
  }

  if (isUniqueViolation(insertErr)) {
    // Re-read either the same idempotency key or an active target claim that
    // was created concurrently with a different key.
    const { data: sameKey } = await supabase
      .from("marketplace_publish_claims")
      .select("*")
      .eq("business_id", params.businessId)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    let conflict = rowFrom(sameKey);
    if (!conflict) {
      let query = supabase
        .from("marketplace_publish_claims")
        .select("*")
        .eq("business_id", params.businessId)
        .eq("provider", params.provider)
        .eq("connection_id", params.connectionId)
        .eq("marketplace_id", params.marketplaceId)
        .eq("status", "claimed");
      query = params.listingId
        ? query.eq("listing_id", params.listingId)
        : query.eq("inventory_item_id", params.inventoryItemId ?? "");
      const { data: activeConflict } = await query.limit(1).maybeSingle();
      conflict = rowFrom(activeConflict);
    }
    if (
      conflict &&
      conflict.status === "claimed" &&
      conflict.lease_expires_at &&
      Date.parse(conflict.lease_expires_at) > Date.now()
    ) {
      return {
        ok: false,
        inProgress: true,
        claim: conflict,
        error: "A publish request for this listing is already in progress. Wait and retry.",
      };
    }
    return {
      ok: false,
      claim: conflict ?? undefined,
      error: "A conflicting publish claim exists. Refresh and retry.",
    };
  }

  return { ok: false, error: insertErr.message || "Could not create publish claim." };
}

export async function updateMarketplacePublishClaim(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    claimId: string;
    patch: {
      status?: "claimed" | "completed" | "failed" | "released";
      external_offer_id?: string | null;
      external_listing_id?: string | null;
      listing_id?: string | null;
      last_error?: string | null;
      lease_expires_at?: string | null;
      sku?: string;
    };
  }
): Promise<{ ok: boolean; error?: string }> {
  const nowIso = new Date().toISOString();
  try {
    const { data, error } = await supabase
      .from("marketplace_publish_claims")
      .update({ ...params.patch, updated_at: nowIso })
      .eq("id", params.claimId)
      .eq("business_id", params.businessId)
      .select("id");
    if (error) {
      return { ok: false, error: error.message || "Could not update publish claim." };
    }
    const row = rowFrom(data);
    if (!row?.id) {
      return { ok: false, error: "Publish claim update did not match a claim row." };
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not update publish claim.",
    };
  }
}
