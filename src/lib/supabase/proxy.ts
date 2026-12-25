import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getPublicEnv } from "@/lib/config/env";
import { getSafeNextPath } from "@/lib/auth/redirect";
import { resolveRequestId } from "@/lib/monitoring/request-id";

const AUTH_ROUTES = ["/login", "/signup"];
const PROTECTED_PREFIXES = [
  "/dashboard",
  "/action-center",
  "/scanning",
  "/scan-history",
  "/sift",
  "/inventory",
  "/locations",
  "/listings",
  "/orders",
  "/pick-lists",
  "/repricing",
  "/marketplaces",
  "/reports",
  "/settings",
  "/activity-log",
  "/help",
];

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function isAuthPath(pathname: string): boolean {
  return AUTH_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`)
  );
}

export async function updateSession(request: NextRequest) {
  const requestId = resolveRequestId(request);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", requestId);

  const nextResponse = () => {
    const response = NextResponse.next({
      request: { headers: requestHeaders },
    });
    response.headers.set("x-request-id", requestId);
    return response;
  };

  const redirectTo = (url: URL) => {
    const response = NextResponse.redirect(url);
    response.headers.set("x-request-id", requestId);
    return response;
  };

  const { supabaseUrl, supabaseAnonKey, isSupabaseConfigured } = getPublicEnv();

  // If Supabase is not configured yet, allow requests through so the UI
  // can display an honest configuration diagnostic instead of crashing.
  if (!isSupabaseConfigured || !supabaseUrl || !supabaseAnonKey) {
    return nextResponse();
  }

  let supabaseResponse = nextResponse();

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.headers.set(name, value)
        );
        supabaseResponse = nextResponse();
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;

  if (!user && isProtectedPath(pathname)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.searchParams.set("next", pathname);
    return redirectTo(loginUrl);
  }

  if (user && isAuthPath(pathname)) {
    const safeNext = getSafeNextPath(request.nextUrl.searchParams.get("next"));
    return redirectTo(new URL(safeNext, request.url));
  }

  return supabaseResponse;
}
