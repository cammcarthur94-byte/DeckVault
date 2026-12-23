import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getTenantContext } from "@/lib/tenant/context";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const serverClient = await createSupabaseServerClient();
  const rate = await enforceRateLimit(request, serverClient, {
    scope: "upload",
    businessId: tenant.activeBusiness?.id ?? `user:${tenant.user.id}`,
    userId: tenant.user.id,
  });
  if (rate.blocked) return rate.blocked;

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "Choose an image file to upload." },
      { status: 400 }
    );
  }
  const ext = ALLOWED_TYPES[file.type];
  if (!ext) {
    return NextResponse.json(
      { error: "Use a JPEG, PNG, or WebP image." },
      { status: 400 }
    );
  }
  if (file.size <= 0 || file.size > MAX_AVATAR_BYTES) {
    return NextResponse.json(
      { error: "Profile pictures must be 5 MB or smaller." },
      { status: 400 }
    );
  }

  const supabase = createSupabaseAdminClient() ?? serverClient;
  if (!supabase) {
    return NextResponse.json(
      { error: "Profile picture storage is temporarily unavailable." },
      { status: 503 }
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const path = `${tenant.user.id}/avatar-${Date.now()}.${ext}`;
  const { error: uploadError } = await supabase.storage
    .from("avatars")
    .upload(path, bytes, {
      contentType: file.type,
      cacheControl: "3600",
      upsert: false,
    });
  if (uploadError) {
    const missingBucket =
      uploadError.message.toLowerCase().includes("bucket") ||
      uploadError.message.toLowerCase().includes("not found");
    return NextResponse.json(
      {
        error: missingBucket
          ? "Profile picture storage is not set up. Apply migration 0010_profile_avatars.sql, then try again."
          : `Could not upload profile picture: ${uploadError.message}`,
      },
      { status: 500 }
    );
  }

  const { data: publicUrl } = supabase.storage
    .from("avatars")
    .getPublicUrl(path);

  return NextResponse.json({ url: publicUrl.publicUrl });
}
