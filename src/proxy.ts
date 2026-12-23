import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";
import { checkProductionDataWriteAllowed } from "@/lib/config/environment-safety";

export async function proxy(request: NextRequest) {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const guard = checkProductionDataWriteAllowed(
      process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || null
    );
    if (!guard.allowed) {
      return NextResponse.json({ error: guard.reason }, { status: 503 });
    }
  }
  return updateSession(request);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
