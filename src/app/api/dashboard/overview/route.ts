import { NextResponse } from "next/server";
import { getTenantContext } from "@/lib/tenant/context";
import { loadDashboardOverview } from "@/lib/dashboard/overview";

export async function GET(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const preset = searchParams.get("range") || "30d";
  const from = searchParams.get("from");
  const to = searchParams.get("to");

  const result = await loadDashboardOverview({
    businessId: tenant.activeBusiness.id,
    businessName: tenant.activeBusiness.name,
    currency: tenant.activeBusiness.base_currency || "USD",
    preset,
    from,
    to,
  });

  if (result.error || !result.data) {
    return NextResponse.json(
      { error: result.error || "Could not load dashboard overview." },
      { status: 500 }
    );
  }

  return NextResponse.json(
    { overview: result.data },
    {
      headers: {
        "Cache-Control": "private, no-store",
      },
    }
  );
}
