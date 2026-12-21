import { Suspense } from "react";
import { AuthForm } from "@/components/auth/auth-form";
import { getPublicEnv } from "@/lib/config/env";

export const metadata = {
  title: "Create Account",
};

async function SignupContent({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const env = getPublicEnv();
  const params = await searchParams;

  return (
    <AuthForm
      mode="signup"
      isSupabaseConfigured={env.isSupabaseConfigured}
      googleAuthEnabled={env.googleAuthEnabled}
      appleAuthEnabled={env.appleAuthEnabled}
      nextPath={params.next}
    />
  );
}

export default function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-muted/30 text-sm text-muted-foreground">
          Loading sign-up workspace...
        </div>
      }
    >
      <SignupContent searchParams={searchParams} />
    </Suspense>
  );
}
