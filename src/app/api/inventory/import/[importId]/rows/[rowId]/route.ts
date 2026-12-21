import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { correctInventoryImportRow } from "@/lib/inventory/import/correction";

const bodySchema = z.object({
  overrides: z.record(z.string(), z.unknown()).default({}),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ importId: string; rowId: string }> }
) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { importId, rowId } = await context.params;
  if (
    !z.string().uuid().safeParse(importId).success ||
    !z.string().uuid().safeParse(rowId).success
  ) {
    return NextResponse.json({ error: "Invalid import or row id." }, { status: 400 });
  }
  const body = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid correction request.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  try {
    const result = await correctInventoryImportRow(supabase, {
      businessId: tenant.activeBusiness.id,
      importId,
      rowId,
      userId: tenant.user.id,
      overrides: parsed.data.overrides,
    });
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Could not correct the import row.";
    const status = /not found/i.test(message)
      ? 404
      : /wait for|cannot be corrected|rolled back/i.test(message)
        ? 409
        : /already applied/i.test(message)
          ? 409
          : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
