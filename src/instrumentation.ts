import { recordOperationalError } from "@/lib/monitoring/logger";
import { resolveRequestId } from "@/lib/monitoring/request-id";

export async function register() {
  // Runtime registration hook. No external SDK is required; structured logs
  // and application_error_events provide production error monitoring.
}

export async function onRequestError(
  error: unknown,
  request: { path?: string; method?: string; headers?: Record<string, string> | Headers },
  context: {
    routerKind?: string;
    routePath?: string;
    routeType?: string;
    renderSource?: string;
    revalidateReason?: string;
  }
) {
  const headers = request.headers;
  const requestId =
    headers instanceof Headers
      ? resolveRequestId({ headers })
      : resolveRequestId({ headers: new Headers(headers ?? {}) });
  const message =
    error instanceof Error ? error.message : "Unhandled request error.";
  const digest =
    error && typeof error === "object" && "digest" in error
      ? String((error as { digest?: unknown }).digest ?? "")
      : undefined;

  await recordOperationalError({
    category: "application",
    event: "next_request_error",
    message,
    requestId,
    metadata: {
      path: request.path ?? undefined,
      method: request.method ?? undefined,
      digest: digest || undefined,
      routerKind: context.routerKind,
      routePath: context.routePath,
      routeType: context.routeType,
      renderSource: context.renderSource,
    },
  });
}
