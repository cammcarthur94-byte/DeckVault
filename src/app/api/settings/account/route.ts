import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";

const updateProfileSchema = z.object({
  full_name: z
    .string()
    .trim()
    .max(80, "Display name must be 80 characters or less."),
  avatar_url: z
    .string()
    .trim()
    .max(500, "Profile picture URL is too long.")
    .refine(
      (value) => {
        if (!value) return true;
        try {
          const url = new URL(value);
          return url.protocol === "https:" || url.protocol === "http:";
        } catch {
          return false;
        }
      },
      { message: "Enter a valid image URL that starts with https://." }
    ),
});

const changeEmailSchema = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(254),
});

const changePasswordSchema = z.object({
  new_password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(72, "Password must be 72 characters or less."),
});

function authErrorMessage(message: string | undefined, fallback: string): string {
  const lower = (message ?? "").toLowerCase();
  if (lower.includes("already") && lower.includes("email")) {
    return "That email address is already in use.";
  }
  if (lower.includes("same") && lower.includes("password")) {
    return "Choose a password that is different from your current password.";
  }
  if (lower.includes("weak") || lower.includes("password")) {
    return "Choose a stronger password with at least 8 characters.";
  }
  if (lower.includes("rate") || lower.includes("limit")) {
    return "Too many attempts. Wait a moment and try again.";
  }
  return fallback;
}

export async function PATCH(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Account settings are temporarily unavailable." },
      { status: 503 }
    );
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  switch (body.action) {
    case "update_profile": {
      const parsed = updateProfileSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          {
            error:
              parsed.error.issues[0]?.message ||
              "Check the profile details and try again.",
          },
          { status: 400 }
        );
      }

      const avatarUrl = parsed.data.avatar_url || null;
      const fullName = parsed.data.full_name || null;
      const { error: profileError } = await supabase
        .from("profiles")
        .update({
          full_name: fullName,
          avatar_url: avatarUrl,
        })
        .eq("id", tenant.user.id);

      if (profileError) {
        return NextResponse.json(
          { error: "We could not save your profile. Please try again." },
          { status: 500 }
        );
      }

      const { error: authError } = await supabase.auth.updateUser({
        data: {
          full_name: fullName,
          avatar_url: avatarUrl,
        },
      });

      if (authError) {
        return NextResponse.json(
          {
            error: authErrorMessage(
              authError.message,
              "We could not update your profile. Please try again."
            ),
          },
          { status: 400 }
        );
      }

      return NextResponse.json({
        profile: {
          fullName,
          avatarUrl,
        },
      });
    }

    case "change_email": {
      const parsed = changeEmailSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          {
            error:
              parsed.error.issues[0]?.message ||
              "Enter a valid email address.",
          },
          { status: 400 }
        );
      }

      if (
        tenant.user.email &&
        parsed.data.email.toLowerCase() === tenant.user.email.toLowerCase()
      ) {
        return NextResponse.json(
          { error: "Enter a different email address to make a change." },
          { status: 400 }
        );
      }

      const { error } = await supabase.auth.updateUser({
        email: parsed.data.email,
      });
      if (error) {
        return NextResponse.json(
          {
            error: authErrorMessage(
              error.message,
              "We could not start the email change. Please try again."
            ),
          },
          { status: 400 }
        );
      }

      return NextResponse.json({
        message:
          "Check your inbox to confirm your new email address. Your sign-in email changes after you confirm.",
      });
    }

    case "change_password": {
      const parsed = changePasswordSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          {
            error:
              parsed.error.issues[0]?.message ||
              "Password must be at least 8 characters.",
          },
          { status: 400 }
        );
      }

      const { error } = await supabase.auth.updateUser({
        password: parsed.data.new_password,
      });
      if (error) {
        return NextResponse.json(
          {
            error: authErrorMessage(
              error.message,
              "We could not update your password. Please try again."
            ),
          },
          { status: 400 }
        );
      }

      return NextResponse.json({ message: "Your password was updated." });
    }

    case "send_password_reset": {
      if (!tenant.user.email) {
        return NextResponse.json(
          { error: "Your account has no email address on file." },
          { status: 400 }
        );
      }

      const origin = new URL(request.url).origin;
      const { error } = await supabase.auth.resetPasswordForEmail(
        tenant.user.email,
        {
          redirectTo: `${origin}/auth/callback?next=${encodeURIComponent("/settings")}`,
        }
      );

      if (error) {
        return NextResponse.json(
          {
            error: authErrorMessage(
              error.message,
              "We could not send the reset email. Please try again."
            ),
          },
          { status: 400 }
        );
      }

      return NextResponse.json({
        message: "Password reset email sent. Check your inbox for the link.",
      });
    }

    default:
      return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  }
}
