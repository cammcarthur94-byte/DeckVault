import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  applyPendingRepricingLog,
  loadRepricingPreview,
  logRepricingRecommendations,
} from "@/lib/repricing/service";
import { requireManualApprovalForRecommendations } from "@/lib/repricing/approval";
import {
  checkBusinessFeature,
  featureGatePayload,
} from "@/lib/billing/features";

const approveSchema = z.object({
  logId: z.string().uuid(),
  decision: z.enum(["applied", "rejected"]),
});

const runSchema = z
  .object({
    action: z.enum(["run", "propose"]).default("run"),
    listingIds: z.array(z.string().uuid()).max(200).optional(),
    ruleId: z.string().uuid().optional(),
    includeManualPrices: z.boolean().optional(),
  })
  .default({ action: "run" });

function errorStatus(error: unknown, fallback = 500): number {
  const message = error instanceof Error ? error.message : String(error);
  if (/repricing_settings|column .* does not exist|schema cache/i.test(message)) {
    return 503;
  }
  return fallback;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function GET() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const gate = await checkBusinessFeature(
    supabase,
    tenant.activeBusiness.id,
    "rule_based_repricing"
  );
  if (!gate.allowed) {
    return NextResponse.json(featureGatePayload(gate), { status: 403 });
  }

  try {
    const preview = await loadRepricingPreview(supabase, tenant.activeBusiness.id);
    return NextResponse.json(preview);
  } catch (error) {
    return NextResponse.json(
      {
        error:
          /repricing_settings|column .* does not exist|schema cache/i.test(errorMessage(error))
            ? "Repricing automation schema is not applied. Run migration 0011_repricing_automation.sql."
            : errorMessage(error),
      },
      { status: errorStatus(error) }
    );
  }
}

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const parsed = runSchema.safeParse(body ?? {});
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid repricing run payload." }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const businessId = tenant.activeBusiness.id;

  const gate = await checkBusinessFeature(
    supabase,
    businessId,
    "rule_based_repricing"
  );
  if (!gate.allowed) {
    return NextResponse.json(featureGatePayload(gate), { status: 403 });
  }
  if (parsed.data.action === "propose") {
    const bulkGate = await checkBusinessFeature(
      supabase,
      businessId,
      "bulk_repricing"
    );
    if (!bulkGate.allowed) {
      return NextResponse.json(featureGatePayload(bulkGate), { status: 403 });
    }
  }

  try {
    const preview = await loadRepricingPreview(supabase, businessId, {
      listingIds: parsed.data.listingIds,
      ruleId: parsed.data.ruleId,
      proposeOnly: parsed.data.action === "propose",
      includeManualPrices: parsed.data.includeManualPrices === true,
    });

    const existingPending = new Set<string>();
    for (const log of preview.logs) {
      if (log.status === "pending_approval") {
        existingPending.add(
          `${String(log.listing_id ?? "")}|${String(log.rule_id ?? "")}|${String(log.proposed_price ?? "")}`
        );
      }
    }

    // Every recommendation waits for explicit user approval. Automatic-rule
    // recommendations are queued as pending_approval and never pushed here.
    const recommendations = requireManualApprovalForRecommendations(
      preview.recommendations
    );
    const logged = await logRepricingRecommendations(
      supabase,
      businessId,
      recommendations,
      preview.listings,
      { existingPending }
    );
    const queuedApproval = logged.pendingLogged;
    const blockedCount = recommendations.filter(
      (r) => r.status === "blocked_safeguard"
    ).length;
    const autoApplied = 0;
    const failedCount = 0;

    // 3. Audit unchanged rows only when a specifically selected rule/listing set ran.
    if (parsed.data.listingIds?.length || parsed.data.ruleId) {
      const unchanged = preview.recommendations.filter((r) => r.status === "unchanged");
      if (unchanged.length > 0) {
        await logRepricingRecommendations(supabase, businessId, unchanged, preview.listings, {
          includeUnchanged: true,
        });
      }
    }

    return NextResponse.json({
      autoApplied,
      queuedApproval,
      blockedCount,
      failedCount,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          /repricing_settings|column .* does not exist|schema cache/i.test(errorMessage(error))
            ? "Repricing automation schema is not applied. Run migration 0011_repricing_automation.sql."
            : errorMessage(error),
      },
      { status: errorStatus(error) }
    );
  }
}

export async function PATCH(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = approveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid approval payload." }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  const businessId = tenant.activeBusiness.id;
  const userId = tenant.user.id;

  const gate = await checkBusinessFeature(
    supabase,
    businessId,
    "rule_based_repricing"
  );
  if (!gate.allowed) {
    return NextResponse.json(featureGatePayload(gate), { status: 403 });
  }

  const { data: log } = await supabase
    .from("repricing_logs")
    .select("*")
    .eq("id", parsed.data.logId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (!log || log.status !== "pending_approval") {
    return NextResponse.json(
      { error: "Pending repricing proposal not found or already processed." },
      { status: 404 }
    );
  }

  // Hard push gate: reject null, zero, negative, or invalid prices before any
  // marketplace call. Explicit approval above is also required.
  const proposedPrice = Number(log.proposed_price);
  if (
    log.proposed_price === null ||
    log.proposed_price === undefined ||
    log.proposed_price === "" ||
    !Number.isFinite(proposedPrice) ||
    proposedPrice <= 0
  ) {
    return NextResponse.json(
      { error: "Proposed price must be a valid number greater than $0.00." },
      { status: 400 }
    );
  }

  if (parsed.data.decision === "rejected") {
    const { data: claimed } = await supabase
      .from("repricing_logs")
      .update({
        status: "rejected",
        applied_price: null,
        approval_status: "rejected",
        approved_by: userId,
        approved_at: new Date().toISOString(),
      })
      .eq("id", log.id)
      .eq("business_id", businessId)
      .eq("status", "pending_approval")
      .select("id")
      .maybeSingle();
    if (!claimed) {
      return NextResponse.json(
        { error: "Proposal was already processed by another request." },
        { status: 409 }
      );
    }
    return NextResponse.json({ status: "rejected" });
  }

  const result = await applyPendingRepricingLog(supabase, {
    businessId,
    userId,
    log: log as Record<string, unknown>,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error || "Marketplace price update failed.", status: "failed" },
      { status: result.status }
    );
  }

  return NextResponse.json({ status: "applied", apiResult: result.apiResult });
}
