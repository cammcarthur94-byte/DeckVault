import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { buildMobileScanQr } from "@/lib/scanning/mobile-qr";
import { buildPaginationMeta, parsePagination } from "@/lib/api/pagination";

const patchSessionSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  status: z
    .enum(["active", "paused", "processing", "completed", "canceled"])
    .optional(),
  rotateToken: z.boolean().optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const { data: session, error: sessionErr } = await supabase
    .from("scan_sessions")
    .select("*")
    .eq("id", sessionId)
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (sessionErr || !session) {
    return NextResponse.json(
      { error: "Scanning session not found." },
      { status: 404 }
    );
  }

  const pagination = parsePagination(new URL(request.url), {
    defaultPageSize: 200,
    maxPageSize: 500,
  });
  const itemSelect = `
      *,
      matched_card:card_catalog(*),
      candidates:scan_candidates(
        id,
        rank,
        confidence_score,
        distinguishing_notes,
        card:card_catalog(*)
      )
    `;
  let itemsResult = await supabase
    .from("scan_items")
    .select(itemSelect, { count: "exact" })
    .eq("session_id", sessionId)
    .eq("business_id", tenant.activeBusiness.id)
    .order("batch_index", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true })
    .range(pagination.from, pagination.to);

  // Tolerate a database where migration 0031 has not been applied yet.
  if (itemsResult.error && /batch_index/i.test(itemsResult.error.message)) {
    itemsResult = await supabase
      .from("scan_items")
      .select(itemSelect, { count: "exact" })
      .eq("session_id", sessionId)
      .eq("business_id", tenant.activeBusiness.id)
      .order("created_at", { ascending: true })
      .range(pagination.from, pagination.to);
  }

  const { data: items, error: itemsErr, count: itemTotal } = itemsResult;
  if (itemsErr) {
    return NextResponse.json({ error: itemsErr.message }, { status: 500 });
  }

  // Batch-sign all front/back image paths in ONE Storage API call instead of N*2 calls
  const rawItems = items ?? [];
  const allPaths = Array.from(
    new Set(
      rawItems
        .flatMap((it) => [it.front_image_path, it.back_image_path])
        .filter((p): p is string => Boolean(p))
    )
  );

  const signedUrlMap = new Map<string, string>();
  if (allPaths.length > 0) {
    const { data: signedBatch } = await supabase.storage
      .from("card-scans")
      .createSignedUrls(allPaths, 3600);

    for (const entry of signedBatch ?? []) {
      if (entry.path && entry.signedUrl) {
        signedUrlMap.set(entry.path, entry.signedUrl);
      }
    }
  }

  const enrichedItems = rawItems.map((item) => {
    const visionRaw =
      item.vision_raw && typeof item.vision_raw === "object"
        ? (item.vision_raw as Record<string, unknown>)
        : null;
    const diagnosticReason =
      (typeof item.diagnostic_reason === "string" &&
      item.diagnostic_reason.trim()
        ? item.diagnostic_reason
        : null) ??
      (typeof visionRaw?.diagnosticReason === "string" &&
      visionRaw.diagnosticReason.trim()
        ? visionRaw.diagnosticReason
        : null);
    return {
      ...item,
      diagnosticReason,
      front_signed_url: item.front_image_path
        ? signedUrlMap.get(item.front_image_path) ?? null
        : null,
      back_signed_url: item.back_image_path
        ? signedUrlMap.get(item.back_image_path) ?? null
        : null,
    };
  });

  const qr = await buildMobileScanQr(session);

  return NextResponse.json({
    session,
    ...qr,
    items: enrichedItems,
    pagination: buildPaginationMeta({
      page: pagination.page,
      pageSize: pagination.pageSize,
      total: itemTotal ?? null,
      rowCount: enrichedItems.length,
    }),
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = patchSessionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const updatePayload: Record<string, unknown> = {};
  if (parsed.data.name !== undefined) updatePayload.name = parsed.data.name;
  if (parsed.data.status !== undefined) updatePayload.status = parsed.data.status;

  const shouldRotate =
    parsed.data.rotateToken === true ||
    parsed.data.status === "completed" ||
    parsed.data.status === "canceled";
  if (shouldRotate) {
    updatePayload.qr_token = randomBytes(32).toString("hex");
  }

  if (Object.keys(updatePayload).length === 0) {
    return NextResponse.json({ error: "No session changes provided." }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("scan_sessions")
    .update(updatePayload)
    .eq("id", sessionId)
    .eq("business_id", tenant.activeBusiness.id)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ session: data });
}
