import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import {
  ZERO_BADGES,
  loadNavigationBadgeData,
} from "@/lib/navigation/load-badges";

export async function GET() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ badges: ZERO_BADGES, complete: false });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ badges: ZERO_BADGES, complete: false });
  }

  const data = await loadNavigationBadgeData(
    supabase,
    tenant.activeBusiness.id,
    { includeDetails: false }
  );
  return NextResponse.json({ badges: data.badges, complete: data.complete });
}
