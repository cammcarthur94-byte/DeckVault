/**
 * Guardrails that keep preview, development, and local production builds from
 * mutating the production Supabase project by accident. Production Vercel
 * deployments and isolated staging projects remain fully writable.
 */

export const PRODUCTION_SUPABASE_PROJECT_REF = "whcyjgllndyorrqvrzbd";

function getConfiguredProductionRefs(env: NodeJS.ProcessEnv): Set<string> {
  const refs = new Set<string>([PRODUCTION_SUPABASE_PROJECT_REF]);
  const extra = env.PRODUCTION_SUPABASE_PROJECT_REFS ?? env.PRODUCTION_SUPABASE_PROJECT_REF ?? "";
  for (const value of extra.split(",")) {
    const trimmed = value.trim();
    if (trimmed) refs.add(trimmed);
  }
  return refs;
}

export function getSupabaseProjectRef(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    if (hostname.endsWith(".supabase.co")) {
      return hostname.slice(0, -".supabase.co".length);
    }
    return null;
  } catch {
    return null;
  }
}

export function isProductionSupabaseUrl(
  url: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const ref = getSupabaseProjectRef(url);
  if (!ref) return false;
  return getConfiguredProductionRefs(env).has(ref);
}

export function isProductionRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.VERCEL_ENV ?? env.NEXT_PUBLIC_VERCEL_ENV) === "production";
}

export function isNonProductionRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  const vercelEnv = env.VERCEL_ENV ?? env.NEXT_PUBLIC_VERCEL_ENV;
  if (vercelEnv === "production") return false;
  if (vercelEnv === "preview" || vercelEnv === "development") return true;
  // Block local development. An unknown production runtime fails open so a
  // missing Vercel marker cannot disable live production writes after rollout.
  return env.NODE_ENV === "development";
}

export function allowProductionDataMutations(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ALLOW_PRODUCTION_DATA_MUTATIONS === "true";
}

export function checkProductionDataWriteAllowed(
  supabaseUrl: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env
):
  | { allowed: true }
  | { allowed: false; reason: string } {
  if (isProductionRuntime(env)) return { allowed: true };
  if (!isNonProductionRuntime(env)) return { allowed: true };
  if (!isProductionSupabaseUrl(supabaseUrl, env)) return { allowed: true };
  if (allowProductionDataMutations(env)) return { allowed: true };

  const runtime =
    env.VERCEL_ENV ?? env.NEXT_PUBLIC_VERCEL_ENV ?? env.NODE_ENV ?? "unknown";
  return {
    allowed: false,
    reason:
      `Refusing to modify the production Supabase project from the "${runtime}" environment. ` +
      "Use an isolated staging Supabase project for preview/development, or explicitly set " +
      "ALLOW_PRODUCTION_DATA_MUTATIONS=true only for an approved maintenance task.",
  };
}

export function isProductionDataWriteBlocked(
  supabaseUrl: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return !checkProductionDataWriteAllowed(supabaseUrl, env).allowed;
}
