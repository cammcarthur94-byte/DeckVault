import { Layers } from "lucide-react";

export function AuthLoadingFallback() {
  return (
    <div
      className="flex min-h-dvh flex-col items-center justify-center bg-muted/30 px-4 py-8"
      role="status"
      aria-label="Loading sign-in"
    >
      <div className="mb-6 flex items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
          <Layers className="h-5 w-5" />
        </div>
        <div>
          <span className="text-lg font-semibold tracking-tight">
            DeckLedger
          </span>
          <p className="text-[11px] text-muted-foreground">
            TCG Inventory &amp; Operations Platform
          </p>
        </div>
      </div>
      <div className="w-full max-w-md animate-pulse space-y-4 rounded-xl bg-card p-5 shadow-xs sm:p-6">
        <div className="space-y-2">
          <div className="h-5 w-48 rounded bg-muted" />
          <div className="h-3.5 w-72 max-w-full rounded bg-muted" />
        </div>
        <div className="h-10 w-full rounded bg-muted" />
        <div className="h-10 w-full rounded bg-muted" />
        <div className="h-10 w-full rounded bg-muted" />
      </div>
    </div>
  );
}
