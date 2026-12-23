"use client";

import Link from "next/link";
import { useEffect } from "react";

function reportClientError(error: Error & { digest?: string }) {
  try {
    const body = JSON.stringify({
      message: error.message?.slice(0, 500) ?? "Client render error",
      digest: error.digest ?? null,
      path: typeof window !== "undefined" ? window.location.pathname : null,
    });
    if (typeof navigator !== "undefined" && navigator.sendBeacon) {
      navigator.sendBeacon(
        "/api/monitoring/client-error",
        new Blob([body], { type: "application/json" })
      );
    } else {
      void fetch("/api/monitoring/client-error", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        keepalive: true,
      }).catch(() => undefined);
    }
  } catch {
    // Client error reporting is best-effort.
  }
}

export function RouteError({
  error,
  retry,
  title = "Something went wrong",
  description = "This page could not be loaded. Retry the request, or return to the dashboard if the problem continues.",
  homeHref = "/dashboard",
}: {
  error: Error & { digest?: string };
  retry?: () => void;
  title?: string;
  description?: string;
  homeHref?: string;
}) {
  useEffect(() => {
    console.error("Route render error", { digest: error.digest });
    reportClientError(error);
  }, [error]);

  return (
    <main className="flex min-h-[60vh] items-center justify-center px-4 py-12">
      <div className="w-full max-w-lg rounded-xl border border-red-200 bg-card p-6 text-card-foreground shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-red-600">
          Error
        </p>
        <h1 className="mt-2 text-xl font-semibold">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{description}</p>
        {error.digest ? (
          <p className="mt-3 break-all font-mono text-xs text-muted-foreground">
            Reference: {error.digest}
          </p>
        ) : null}
        <div className="mt-5 flex flex-wrap gap-2">
          {retry ? (
            <button
              type="button"
              onClick={() => retry()}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              Try again
            </button>
          ) : null}
          <Link
            href={homeHref}
            className="rounded-md border px-4 py-2 text-sm font-medium hover:bg-muted"
          >
            Back to dashboard
          </Link>
        </div>
      </div>
    </main>
  );
}
