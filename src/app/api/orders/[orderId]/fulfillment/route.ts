import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { getValidEbayAccessToken } from "@/lib/marketplaces/credentials";
import { getValidShopifyConnection } from "@/lib/marketplaces/shopify-workflows";
import {
  isMarketplaceFulfillmentSupported,
  submitEbayFulfillment,
  submitShopifyFulfillment,
} from "@/lib/marketplaces/fulfillment";

const fulfillmentSchema = z.object({
  request_key: z.string().trim().min(8).max(120),
  carrier: z.string().trim().min(1).max(80),
  tracking_number: z.string().trim().min(1).max(120),
  tracking_url: z
    .string()
    .trim()
    .max(500)
    .refine((value) => value === "" || /^https?:\/\//i.test(value), {
      message: "Tracking URL must start with http:// or https://.",
    })
    .optional()
    .nullable(),
});

interface ClaimResult {
  ok?: boolean;
  duplicate?: boolean;
  retry?: boolean;
  status?: string;
  code?: string;
  error?: string;
  retryable?: boolean;
  order?: Record<string, unknown>;
  fulfillment?: Record<string, unknown>;
}

interface LocalTransitionResult {
  changed?: boolean;
  error?: string;
  order?: Record<string, unknown>;
}

interface CompleteResult {
  ok?: boolean;
  duplicate?: boolean;
  code?: string;
  error?: string;
  status?: string;
  order?: Record<string, unknown>;
  fulfillment?: Record<string, unknown>;
}

function claimErrorStatus(code: string | undefined): number {
  if (code === "order_not_found") return 404;
  if (code === "already_fulfilled" || code === "in_progress") return 409;
  if (code === "invalid_request" || code === "invalid_tracking") return 400;
  return 500;
}

function localStatusOf(order: Record<string, unknown> | null | undefined): string {
  return String(order?.order_status ?? "unknown");
}

export async function POST(
  request: Request,
  context: { params: Promise<{ orderId: string }> }
) {
  const { orderId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = fulfillmentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ||
          "Invalid fulfillment request. Request key, carrier, and tracking number are required.",
      },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Fulfillment service credentials are not configured." },
      { status: 503 }
    );
  }

  const businessId = tenant.activeBusiness.id;
  const { data: order, error: orderErr } = await supabase
    .from("orders")
    .select(
      "id, business_id, connection_id, marketplace, external_order_id, order_status, fulfillment_status, stock_deducted, raw_payload, local_fulfilled_at, marketplace_fulfillment_status, marketplace_fulfilled_at, tracking_carrier, tracking_number, tracking_url, marketplace_fulfillment_id, fulfillment_error"
    )
    .eq("id", orderId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (orderErr) {
    return NextResponse.json({ error: orderErr.message }, { status: 500 });
  }
  if (!order) {
    return NextResponse.json({ error: "Order not found." }, { status: 404 });
  }
  if (order.order_status === "canceled") {
    return NextResponse.json(
      {
        error: "Canceled orders cannot be fulfilled.",
        localStatus: order.order_status,
        marketplaceStatus: order.marketplace_fulfillment_status ?? "not_submitted",
      },
      { status: 409 }
    );
  }

  const provider = String(order.marketplace ?? "").trim().toLowerCase();
  const supported = isMarketplaceFulfillmentSupported(provider);
  const rawOrder = order as unknown as Record<string, unknown>;
  const requestKey = parsed.data.request_key;
  const carrier = parsed.data.carrier;
  const trackingNumber = parsed.data.tracking_number;
  const trackingUrl = parsed.data.tracking_url?.trim() || null;

  // Resolve and validate marketplace credentials before claiming/shipping so a
  // missing connection cannot leave a half-fulfilled local order.
  let ebayAccessToken: string | null = null;
  let shopifyCtx: { shopDomain: string; accessToken: string; connectionId: string } | null =
    null;

  if (supported && order.marketplace_fulfillment_status !== "confirmed") {
    let connection: Record<string, unknown> | null = null;
    if (order.connection_id) {
      const { data } = await supabase
        .from("marketplace_connections")
        .select("*")
        .eq("id", order.connection_id)
        .eq("business_id", businessId)
        .eq("provider", provider)
        .maybeSingle();
      connection = (data as Record<string, unknown> | null) ?? null;
    }
    if (!connection) {
      const { data } = await supabase
        .from("marketplace_connections")
        .select("*")
        .eq("business_id", businessId)
        .eq("provider", provider)
        .eq("status", "connected")
        .order("last_synced_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      connection = (data as Record<string, unknown> | null) ?? null;
    }
    if (!connection) {
      return NextResponse.json(
        {
          error: `No connected ${provider} account was found for this order. Reconnect the marketplace account, then retry.`,
          localStatus: order.order_status,
          marketplaceStatus: order.marketplace_fulfillment_status ?? "not_submitted",
          retryable: true,
        },
        { status: 409 }
      );
    }

    const connectionId = String(connection.id);
    if (provider === "ebay") {
      const token = await getValidEbayAccessToken(supabase, businessId, connectionId);
      if (!token.ok || !token.accessToken) {
        return NextResponse.json(
          {
            error: token.error || "eBay OAuth token unavailable. Reconnect eBay and retry.",
            localStatus: order.order_status,
            marketplaceStatus: order.marketplace_fulfillment_status ?? "not_submitted",
            retryable: true,
          },
          { status: 409 }
        );
      }
      ebayAccessToken = token.accessToken;
    } else if (provider === "shopify") {
      const ctx = await getValidShopifyConnection(supabase, businessId, connectionId);
      if (!ctx.ok || !ctx.shopDomain || !ctx.accessToken) {
        return NextResponse.json(
          {
            error:
              ctx.error || "Shopify credentials unavailable. Reconnect Shopify and retry.",
            localStatus: order.order_status,
            marketplaceStatus: order.marketplace_fulfillment_status ?? "not_submitted",
            retryable: true,
          },
          { status: 409 }
        );
      }
      shopifyCtx = {
        shopDomain: ctx.shopDomain,
        accessToken: ctx.accessToken,
        connectionId,
      };
    }
  }

  // Claim the idempotent request and persist tracking/pending state.
  const { data: claimData, error: claimErr } = await admin.rpc(
    "claim_order_fulfillment",
    {
      p_business_id: businessId,
      p_order_id: orderId,
      p_request_key: requestKey,
      p_carrier: carrier,
      p_tracking_number: trackingNumber,
      p_tracking_url: trackingUrl,
      p_actor_id: tenant.user.id,
    }
  );
  if (claimErr) {
    return NextResponse.json(
      { error: claimErr.message || "Could not claim fulfillment request." },
      { status: 500 }
    );
  }
  const claim = (claimData ?? null) as ClaimResult | null;
  if (!claim) {
    return NextResponse.json(
      { error: "Could not claim fulfillment request." },
      { status: 500 }
    );
  }
  if (!claim.ok) {
    return NextResponse.json(
      {
        error: claim.error || "Could not claim fulfillment request.",
        code: claim.code,
        retryable: claim.retryable ?? false,
        localStatus: localStatusOf(claim.order ?? rawOrder),
        marketplaceStatus:
          claim.status ?? String(claim.order?.marketplace_fulfillment_status ?? "not_submitted"),
        order: claim.order,
        fulfillment: claim.fulfillment,
      },
      { status: claimErrorStatus(claim.code) }
    );
  }
  if (claim.duplicate && claim.status === "confirmed") {
    return NextResponse.json({
      ok: true,
      duplicate: true,
      localStatus: localStatusOf(claim.order ?? rawOrder),
      marketplaceStatus: "confirmed",
      marketplaceConfirmed: true,
      message: "This fulfillment was already confirmed by the marketplace.",
      order: claim.order,
      fulfillment: claim.fulfillment,
    });
  }

  const localTarget =
    order.order_status === "completed" ? "completed" : "shipped";

  // Unsupported marketplaces only save local fulfillment; the marketplace is
  // never contacted.
  if (!supported) {
    const { data: localData, error: localErr } = await supabase.rpc(
      "transition_order_status_atomic",
      {
        p_business_id: businessId,
        p_order_id: orderId,
        p_next_status: localTarget,
        p_actor_id: tenant.user.id,
      }
    );
    const local = (localData ?? null) as LocalTransitionResult | null;
    if (localErr || !local || local.error) {
      const localError =
        localErr?.message || local?.error || "Could not mark the order locally fulfilled.";
      await admin.rpc("complete_order_fulfillment", {
        p_business_id: businessId,
        p_order_id: orderId,
        p_request_key: requestKey,
        p_outcome: "failed",
        p_provider_fulfillment_id: null,
        p_error: `Local fulfillment failed: ${localError}`,
        p_actor_id: tenant.user.id,
      });
      return NextResponse.json(
        {
          error: `Local fulfillment failed: ${localError}`,
          localStatus: order.order_status,
          marketplaceStatus: "failed",
          marketplaceConfirmed: false,
          retryable: true,
        },
        { status: 500 }
      );
    }
    const localStatus = localStatusOf(local.order ?? rawOrder);
    const unsupportedMessage = `Automatic marketplace fulfillment is not supported for ${provider || "this marketplace"}. Tracking was saved and the order was marked locally fulfilled, but the marketplace was not contacted.`;
    const { data: completeData, error: completeErr } = await admin.rpc(
      "complete_order_fulfillment",
      {
        p_business_id: businessId,
        p_order_id: orderId,
        p_request_key: requestKey,
        p_outcome: "unsupported",
        p_provider_fulfillment_id: null,
        p_error: unsupportedMessage,
        p_actor_id: tenant.user.id,
      }
    );
    const complete = (completeData ?? null) as CompleteResult | null;
    if (completeErr || !complete?.ok) {
      return NextResponse.json(
        {
          error:
            completeErr?.message ||
            complete?.error ||
            "Local fulfillment saved, but the marketplace status could not be recorded.",
          localStatus,
          marketplaceStatus: "pending",
          marketplaceConfirmed: false,
          retryable: true,
        },
        { status: 500 }
      );
    }
    return NextResponse.json({
      ok: true,
      localStatus,
      marketplaceStatus: "unsupported",
      marketplaceConfirmed: false,
      message: unsupportedMessage,
      order: complete.order,
      fulfillment: complete.fulfillment,
    });
  }

  let adapterResult;
  try {
    if (provider === "ebay" && ebayAccessToken) {
      adapterResult = await submitEbayFulfillment({
        accessToken: ebayAccessToken,
        externalOrderId: order.external_order_id,
        carrier,
        trackingNumber,
      });
    } else if (provider === "shopify" && shopifyCtx) {
      adapterResult = await submitShopifyFulfillment({
        shopDomain: shopifyCtx.shopDomain,
        accessToken: shopifyCtx.accessToken,
        externalOrderId: order.external_order_id,
        rawPayload: order.raw_payload,
        carrier,
        trackingNumber,
        trackingUrl,
      });
    } else {
      adapterResult = {
        ok: false,
        error: "Marketplace fulfillment adapter is not available.",
        retryable: false,
      };
    }
  } catch (error) {
    adapterResult = {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Marketplace fulfillment request failed.",
      retryable: true,
    };
  }

  // Do not mark the order shipped before the marketplace confirms it. On a
  // failed remote call the order stays unfulfilled locally; tracking is saved.
  if (!adapterResult.ok) {
    const { data: completeData, error: completeErr } = await admin.rpc(
      "complete_order_fulfillment",
      {
        p_business_id: businessId,
        p_order_id: orderId,
        p_request_key: requestKey,
        p_outcome: "failed",
        p_provider_fulfillment_id: null,
        p_error: adapterResult.error || "Marketplace fulfillment failed.",
        p_actor_id: tenant.user.id,
      }
    );
    const complete = (completeData ?? null) as CompleteResult | null;
    return NextResponse.json(
      {
        ok: false,
        error: adapterResult.error || "Marketplace fulfillment failed.",
        localStatus: localStatusOf(claim.order ?? rawOrder),
        marketplaceStatus: completeErr ? "pending" : complete?.ok ? "failed" : "pending",
        marketplaceConfirmed: false,
        retryable: adapterResult.retryable !== false,
        order: complete?.order,
        fulfillment: complete?.fulfillment,
      },
      { status: 502 }
    );
  }

  // Marketplace confirmed. Now mark the order shipped locally and deduct stock
  // once through the atomic transition RPC.
  const { data: localData, error: localErr } = await supabase.rpc(
    "transition_order_status_atomic",
    {
      p_business_id: businessId,
      p_order_id: orderId,
      p_next_status: localTarget,
      p_actor_id: tenant.user.id,
    }
  );
  const local = (localData ?? null) as LocalTransitionResult | null;
  if (localErr || !local || local.error) {
    const localError =
      localErr?.message || local?.error || "Could not mark the order locally fulfilled.";
    const { data: failedData } = await admin.rpc("complete_order_fulfillment", {
      p_business_id: businessId,
      p_order_id: orderId,
      p_request_key: requestKey,
      p_outcome: "failed",
      p_provider_fulfillment_id: adapterResult.providerFulfillmentId ?? null,
      p_error: `Marketplace confirmed fulfillment, but local fulfillment failed: ${localError}`,
      p_actor_id: tenant.user.id,
    });
    const failed = (failedData ?? null) as CompleteResult | null;
    return NextResponse.json(
      {
        error: `Marketplace confirmed fulfillment, but local fulfillment failed: ${localError}`,
        localStatus: order.order_status,
        marketplaceStatus: "failed",
        marketplaceConfirmed: false,
        retryable: true,
        providerFulfillmentId: adapterResult.providerFulfillmentId ?? null,
        order: failed?.order,
        fulfillment: failed?.fulfillment,
      },
      { status: 500 }
    );
  }

  const localStatus = localStatusOf(local.order ?? rawOrder);
  const { data: completeData, error: completeErr } = await admin.rpc(
    "complete_order_fulfillment",
    {
      p_business_id: businessId,
      p_order_id: orderId,
      p_request_key: requestKey,
      p_outcome: "confirmed",
      p_provider_fulfillment_id: adapterResult.providerFulfillmentId ?? null,
      p_error: null,
      p_actor_id: tenant.user.id,
    }
  );
  const complete = (completeData ?? null) as CompleteResult | null;

  if (completeErr || !complete?.ok) {
    return NextResponse.json(
      {
        error:
          completeErr?.message ||
          complete?.error ||
          "Marketplace confirmed fulfillment, but local confirmation could not be saved. Retry the request.",
        localStatus,
        marketplaceStatus: "pending",
        marketplaceConfirmed: false,
        retryable: true,
        providerFulfillmentId: adapterResult.providerFulfillmentId ?? null,
      },
      { status: 500 }
    );
  }
  return NextResponse.json({
    ok: true,
    duplicate: Boolean(complete.duplicate),
    localStatus,
    marketplaceStatus: "confirmed",
    marketplaceConfirmed: true,
    message: adapterResult.alreadyFulfilled
      ? "The marketplace already shows this order fulfilled. Local confirmation is saved."
      : "Fulfillment and tracking were confirmed by the marketplace.",
    order: complete.order,
    fulfillment: complete.fulfillment,
  });
}
