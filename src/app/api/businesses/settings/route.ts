import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";

const businessSettingsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Business name must be at least 2 characters.")
    .max(80, "Business name must be 80 characters or less."),
  base_currency: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(
      z
        .string()
        .regex(/^[A-Z]{3}$/, "Choose a valid 3-letter currency code.")
    ),
  sku_prefix: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(
      z
        .string()
        .regex(
          /^[A-Z0-9-]{1,8}$/,
          "SKU prefix must be 1 to 8 letters, numbers, or hyphens."
        )
    ),
  timezone: z
    .string()
    .trim()
    .min(2, "Choose a valid time zone.")
    .max(64, "Time zone name is too long.")
    .refine(
      (value) => {
        try {
          new Intl.DateTimeFormat("en-US", { timeZone: value }).format();
          return true;
        } catch {
          return false;
        }
      },
      { message: "Choose a valid time zone." }
    ),
});

export async function PATCH(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageBusinessSettings(tenant.activeRole)) {
    return NextResponse.json(
      {
        error:
          "Only a business owner or admin can change business-wide settings.",
      },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = businessSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ||
          "Check the business details and try again.",
      },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Business settings are temporarily unavailable." },
      { status: 503 }
    );
  }

  const { data, error } = await supabase
    .from("businesses")
    .update({
      name: parsed.data.name,
      base_currency: parsed.data.base_currency,
      sku_prefix: parsed.data.sku_prefix,
      timezone: parsed.data.timezone,
    })
    .eq("id", tenant.activeBusiness.id)
    .select("*")
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: "We could not save business settings. Please try again." },
      { status: 500 }
    );
  }

  return NextResponse.json({ business: data });
}
