import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { buildMobileScanQr } from "@/lib/scanning/mobile-qr";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";

const createSessionSchema = z.object({
  name: z.string().trim().max(120).optional(),
});

export async function GET() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json(
      { error: "Active business workspace required." },
      { status: 401 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const { data, error } = await supabase
    .from("scan_sessions")
    .select("*")
    .eq("business_id", tenant.activeBusiness.id)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ sessions: data ?? [] });
}

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json(
      { error: "Active business workspace required." },
      { status: 401 }
    );
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json(
      { error: "Insufficient permissions to create scanning sessions." },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = createSessionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const rate = await enforceRateLimit(request, supabase, {
    scope: "session",
    businessId: tenant.activeBusiness.id,
    userId: tenant.user.id,
  });
  if (rate.blocked) return rate.blocked;

  const resolvedName =
    parsed.data.name && parsed.data.name.length > 0
      ? parsed.data.name
      : `Scan Session ${new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}`;

  const { data: session, error } = await supabase
    .from("scan_sessions")
    .insert({
      business_id: tenant.activeBusiness.id,
      created_by: tenant.user.id,
      name: resolvedName,
      status: "active",
    })
    .select("*")
    .single();

  if (error || !session) {
    return NextResponse.json(
      { error: error?.message || "Failed to create scanning session." },
      { status: 500 }
    );
  }

  const qr = await buildMobileScanQr(session);

  return NextResponse.json(
    { session, ...qr },
    { status: 201, headers: rate.headers }
  );
}
