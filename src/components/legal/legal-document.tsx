import Link from "next/link";
import { Layers } from "lucide-react";

interface LegalDocumentProps {
  title: string;
  lastUpdated: string;
  children: React.ReactNode;
}

const proseClasses = [
  "space-y-8 text-sm leading-relaxed text-zinc-300 sm:text-base",
  "[&_h2]:mt-10 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-white",
  "[&_h3]:mt-6 [&_h3]:text-base [&_h3]:font-medium [&_h3]:text-white",
  "[&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5",
  "[&_li]:text-zinc-400 [&_strong]:font-medium [&_strong]:text-white",
  "[&_a]:text-sky-400 [&_a]:underline [&_a]:underline-offset-4",
].join(" ");

export function LegalDocument({
  title,
  lastUpdated,
  children,
}: LegalDocumentProps) {
  return (
    <div className="min-h-screen bg-black text-zinc-300 selection:bg-sky-500/30 selection:text-white">
      <header className="border-b border-white/[0.08]">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-5 sm:px-8">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-white text-black">
              <Layers className="h-3.5 w-3.5" />
            </div>
            <span className="text-sm font-semibold tracking-[-0.02em] text-white">
              DeckLedger
            </span>
          </Link>
          <Link
            href="/"
            className="text-xs text-zinc-400 transition-colors hover:text-white"
          >
            Back to home
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-5 py-14 sm:px-8 sm:py-20">
        <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-sky-400">
          Legal
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-white sm:text-5xl">
          {title}
        </h1>
        <p className="mt-4 text-sm text-zinc-500">
          Last updated: {lastUpdated}
        </p>
        <div className={`mt-10 ${proseClasses}`}>{children}</div>
      </main>

      <footer className="border-t border-white/[0.08]">
        <div className="mx-auto flex max-w-4xl flex-col items-center justify-between gap-3 px-5 py-8 text-xs text-zinc-500 sm:flex-row sm:px-8">
          <span>© 2026 DeckLedger</span>
          <div className="flex items-center gap-6">
            <Link href="/privacy" className="transition-colors hover:text-white">
              Privacy Policy
            </Link>
            <Link href="/terms" className="transition-colors hover:text-white">
              Terms of Service
            </Link>
            <Link href="/" className="transition-colors hover:text-white">
              Home
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
