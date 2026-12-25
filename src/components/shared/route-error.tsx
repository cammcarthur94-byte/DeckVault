"use client";

import Link from "next/link";
import { useEffect } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";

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
  description = "This page could not be loaded. Try again, or return to the dashboard if the problem continues.",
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

  const homeLabel = homeHref === "/" ? "Back to home" : "Back to dashboard";

  return (
    <main className="flex min-h-[60vh] items-center justify-center px-4 py-12">
      <div className="w-full max-w-lg rounded-xl bg-card p-6 text-card-foreground shadow-xs sm:p-7">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-destructive">
          Error
        </p>
        <h1 className="mt-1 text-xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{description}</p>
        {error.digest ? (
          <p className="mt-3 break-all font-mono text-xs text-muted-foreground">
            Reference: {error.digest}
          </p>
        ) : null}
        <div className="mt-5 flex flex-wrap gap-2">
          {retry ? (
            <Button type="button" onClick={() => retry()}>
              Try again
            </Button>
          ) : null}
          <Button variant="outline" nativeButton={false} render={<Link href={homeHref} />}>
            {homeLabel}
          </Button>
        </div>
      </div>
    </main>
  );
}
