"use client";

import { Printer, X } from "lucide-react";

export function PickListPrintControls() {
  return (
    <div className="mb-4 flex items-center justify-end gap-2 print:hidden">
      <button
        type="button"
        onClick={() => window.close()}
        className="inline-flex h-9 items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-700 hover:bg-neutral-100"
      >
        <X className="h-4 w-4" />
        Close
      </button>
      <button
        type="button"
        onClick={() => window.print()}
        className="inline-flex h-9 items-center gap-1.5 rounded-md bg-neutral-900 px-3 text-sm font-medium text-white hover:bg-neutral-700"
      >
        <Printer className="h-4 w-4" />
        Print Pick List
      </button>
    </div>
  );
}
