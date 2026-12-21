import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import {
  mergeSettingsMetadata,
  normalizeUserPreferences,
  SETTINGS_METADATA_KEY,
} from "@/lib/settings/preferences";

export async function GET() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return NextResponse.json({
    preferences: tenant.user.preferences,
  });
}

export async function PATCH(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { error: "Invalid settings payload." },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Settings are temporarily unavailable." },
      { status: 503 }
    );
  }

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const input =
    "preferences" in body && body.preferences && typeof body.preferences === "object"
      ? body.preferences
      : body;
  const preferences = normalizeUserPreferences(input);
  const nextSettings = mergeSettingsMetadata(
    user.user_metadata,
    tenant.activeBusiness.id,
    preferences
  );

  const { error } = await supabase.auth.updateUser({
    data: { [SETTINGS_METADATA_KEY]: nextSettings },
  });

  if (error) {
    return NextResponse.json(
      { error: "We could not save your preferences. Please try again." },
      { status: 400 }
    );
  }

  return NextResponse.json({ preferences });
}
