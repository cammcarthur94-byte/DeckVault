import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { resolveDuplicateMarketplaceListings } from "@/lib/inventory/duplicate-listing-resolution";

const resolveSchema = z.object({
  connectionId: z.string().uuid(),
  inventoryItemId: z.string().uuid(),
  keepListingId: z.string().uuid(),
  archiveListingIds: z.array(z.string().uuid()).min(1).max(20),
  confirm: z.literal(true),
});

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = resolveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          "Confirm the duplicate resolution and choose one listing to keep and at least one unwanted listing to archive.",
        issues: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const serverSupabase = await createSupabaseServerClient();
  const supabase = createSupabaseAdminClient() ?? serverSupabase;
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const result = await resolveDuplicateMarketplaceListings(supabase, {
    businessId: tenant.activeBusiness.id,
    connectionId: parsed.data.connectionId,
    inventoryItemId: parsed.data.inventoryItemId,
    keepListingId: parsed.data.keepListingId,
    archiveListingIds: parsed.data.archiveListingIds,
  });

  if (!result.ok) {
    return NextResponse.json(result, { status: 409 });
  }
  return NextResponse.json(result);
}
