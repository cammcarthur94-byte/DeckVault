"use client";

import { RouteError } from "@/components/shared/route-error";

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-white text-slate-900 antialiased">
        <RouteError
          error={error}
          retry={retry}
          title="DeckLedger could not start this page"
          homeHref="/"
        />
      </body>
    </html>
  );
}
