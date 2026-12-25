import { Suspense } from "react";
import { AuthForm } from "@/components/auth/auth-form";
import { AuthLoadingFallback } from "@/components/auth/auth-loading-fallback";
import { getPublicEnv } from "@/lib/config/env";

export const metadata = {
  title: "Sign In",
};

async function LoginContent({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const env = getPublicEnv();
  const params = await searchParams;

  return (
    <AuthForm
      mode="login"
      isSupabaseConfigured={env.isSupabaseConfigured}
      googleAuthEnabled={env.googleAuthEnabled}
      appleAuthEnabled={env.appleAuthEnabled}
      nextPath={params.next}
    />
  );
}

export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  return (
    <Suspense fallback={<AuthLoadingFallback />}>
      <LoginContent searchParams={searchParams} />
    </Suspense>
  );
}
