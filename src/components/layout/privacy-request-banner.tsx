"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldAlert } from "lucide-react";

/**
 * Persistent in-app alert for owners/admins when a Shopify customer data
 * request is pending. This gives the merchant a visible channel outside
 * Settings, even when email delivery is not configured.
 */
export function PrivacyRequestBanner({ enabled }: { enabled: boolean }) {
  const pathname = usePathname();
  const [pending, setPending] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      fetch("/api/privacy/requests", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : { pending: 0 }))
        .then((json) => {
          if (!cancelled) setPending(Number(json.pending) || 0);
        })
        .catch(() => {});
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [enabled, pathname]);

  if (!enabled || pending <= 0) return null;

  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
    >
      <span className="flex items-center gap-2">
        <ShieldAlert className="h-4 w-4 shrink-0" />
        <span>
          <strong>Shopify customer data request{pending === 1 ? "" : "s"} pending.</strong>{" "}
          {pending} request{pending === 1 ? "" : "s"} need review and delivery to the customer.
        </span>
      </span>
      <Link
        href="/settings?section=privacy"
        className="rounded-md border border-amber-600/40 bg-background/70 px-2 py-1 font-medium underline-offset-2 hover:underline"
      >
        Open Privacy Requests
      </Link>
    </div>
  );
}
