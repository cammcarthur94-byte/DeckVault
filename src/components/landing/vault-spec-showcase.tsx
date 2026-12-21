"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

type VaultSpecId = "locations" | "picklists" | "repricing";

const VAULT_SPECS: readonly {
  id: VaultSpecId;
  label: string;
  headline: string;
  copy: string;
  telemetry: readonly { key: string; value: string }[];
}[] = [
  {
    id: "locations",
    label: "Inventory & Locations",
    headline: "Every card mapped to the exact slot.",
    copy: "Mirror your physical shop floor in software—warehouses, shelves, 5-row monster boxes, and vault binders—with full SKU audit ledgers and CSV import/export.",
    telemetry: [
      { key: "PATH FORMAT", value: "WH-A › SHELF 04 › BOX 12 › ROW 2" },
      { key: "SKU TRACEABILITY", value: "100% BIN-INDEXED" },
      { key: "IMPORT SAFETY", value: "DUPLICATE DETECTION + 1-CLICK ROLLBACK" },
    ],
  },
  {
    id: "picklists",
    label: "Batch Pick Lists",
    headline: "Fulfill fifty orders in a single pass.",
    copy: "Incoming orders from eBay, Shopify, Whatnot, and Square automatically reserve stock and compile into location-ordered pick sheets for zero wasted steps.",
    telemetry: [
      { key: "ORDER ROUTING", value: "AUTO-ALLOCATE ON SALE" },
      { key: "SORT ORDER", value: "WAREHOUSE › BOX › ROW SEQUENCE" },
      { key: "OVERSELL GUARD", value: "REAL-TIME CHANNEL DECREMENT" },
    ],
  },
  {
    id: "repricing",
    label: "Price Guardrails",
    headline: "Move with the market. Never below your floor.",
    copy: "Automated pricing rules track market shifts across channels while hard margin floors, ceiling caps, and approval queues protect your high-end singles.",
    telemetry: [
      { key: "MARGIN FLOOR", value: "CONFIGURABLE % OR COST FLOOR" },
      { key: "HIGH-VALUE HOLD", value: "MANUAL APPROVAL QUEUE" },
      { key: "CHANNEL SYNC", value: "PUSH LIVE ACROSS API CHANNELS" },
    ],
  },
];

export function VaultSpecShowcase() {
  const [activeId, setActiveId] = useState<VaultSpecId>("locations");
  const active = VAULT_SPECS.find((s) => s.id === activeId) ?? VAULT_SPECS[0];

  return (
    <section
      id="vault"
      className="relative overflow-hidden border-t border-white/[0.08] bg-black py-28 sm:py-36"
    >
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <div className="grid items-center gap-14 lg:grid-cols-[1.2fr_1fr] lg:gap-16">
          {/* Real Inventory Workspace Screenshot */}
          <div className="relative">
            <div className="overflow-hidden rounded-2xl border border-white/[0.14] bg-[#0B0D12] p-1.5 shadow-[0_32px_90px_-20px_rgba(0,0,0,0.9)] sm:rounded-[22px] sm:p-2">
              <div className="overflow-hidden rounded-xl border border-white/[0.08] sm:rounded-[16px]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/landing/app-inventory.png"
                  alt="DeckLedger live Inventory workspace showing SKU records, card thumbnails, market pricing, and listing status"
                  className="block w-full h-auto"
                />
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between font-mono text-[11px] tracking-wider text-zinc-500">
              <span>LIVE INVENTORY LEDGER</span>
              <span>SKU · CONDITION · MARKET</span>
            </div>
          </div>

          {/* Editorial Copy + Apple-style Spec Switcher */}
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.22em] text-sky-400">
              02 / Vault &amp; Pricing
            </p>
            <h2 className="mt-4 bg-gradient-to-b from-white to-zinc-400 bg-clip-text text-3xl font-semibold tracking-[-0.03em] text-transparent sm:text-5xl sm:leading-[1.06]">
              {active.headline}
            </h2>

            {/* Minimal Underline Tabs */}
            <div
              role="tablist"
              aria-label="Vault capabilities"
              className="mt-8 flex flex-wrap gap-6 border-b border-white/[0.1]"
            >
              {VAULT_SPECS.map((spec) => {
                const isSelected = spec.id === activeId;
                return (
                  <button
                    key={spec.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setActiveId(spec.id)}
                    className={cn(
                      "relative pb-3 text-xs font-medium tracking-wide transition-colors sm:text-sm",
                      isSelected
                        ? "text-white"
                        : "text-zinc-500 hover:text-zinc-300"
                    )}
                  >
                    {spec.label}
                    {isSelected && (
                      <span className="absolute inset-x-0 bottom-0 h-[1.5px] bg-white" />
                    )}
                  </button>
                );
              })}
            </div>

            <p className="mt-6 text-base leading-relaxed text-zinc-400">
              {active.copy}
            </p>

            {/* TAG-style Hairline Telemetry Table */}
            <dl className="mt-8 divide-y divide-white/[0.08] border-y border-white/[0.08]">
              {active.telemetry.map((row) => (
                <div
                  key={row.key}
                  className="flex flex-col justify-between gap-1 py-3.5 sm:flex-row sm:items-center"
                >
                  <dt className="font-mono text-[11px] tracking-widest text-zinc-500">
                    {row.key}
                  </dt>
                  <dd className="font-mono text-xs text-zinc-200">
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>
    </section>
  );
}
