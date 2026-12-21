import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { slugifyBusinessName } from "@/lib/tenant/permissions";

const createBusinessSchema = z.object({
  name: z.string().trim().min(2, "Business name must be at least 2 characters").max(80),
  currency: z.string().trim().length(3).default("USD"),
  timezone: z.string().trim().min(2).max(64).default("UTC"),
});

const switchBusinessSchema = z.object({
  businessId: z.string().uuid("Invalid business ID"),
});

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase is not configured." },
      { status: 503 }
    );
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = createBusinessSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const uniqueSuffix = Math.random().toString(36).slice(2, 6);
  const slug = `${slugifyBusinessName(parsed.data.name)}-${uniqueSuffix}`;

  const { data, error } = await supabase.rpc("create_business_with_owner", {
    p_name: parsed.data.name,
    p_slug: slug,
    p_currency: parsed.data.currency.toUpperCase(),
    p_timezone: parsed.data.timezone,
  });

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 400 }
    );
  }

  return NextResponse.json({ business: data }, { status: 201 });
}

export async function PATCH(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase is not configured." },
      { status: 503 }
    );
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = switchBusinessSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid business ID" },
      { status: 400 }
    );
  }

  // Verify tenant membership before updating active_business_id
  const { data: membership, error: memberError } = await supabase
    .from("business_members")
    .select("business_id")
    .eq("business_id", parsed.data.businessId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (memberError || !membership) {
    return NextResponse.json(
      { error: "Forbidden: you are not a member of that business." },
      { status: 403 }
    );
  }

  const { error: updateError } = await supabase
    .from("profiles")
    .update({ active_business_id: parsed.data.businessId })
    .eq("id", user.id);

  if (updateError) {
    return NextResponse.json(
      { error: updateError.message },
      { status: 500 }
    );
  }

  return NextResponse.json({ activeBusinessId: parsed.data.businessId });
}
