import {
  CircleDollarSign,
  ClipboardCheck,
  Copy,
  Lock,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { Reveal } from "@/components/landing/reveal";

const GUARDRAILS = [
  {
    icon: Lock,
    title: "Manual price lock",
    description:
      "Set a fixed price on any card. The card shows a Manual price badge and stays locked until you change it.",
  },
  {
    icon: ShieldCheck,
    title: "Margin floor and ceiling",
    description:
      "Give each repricing rule a minimum profit and a maximum price. Prices only move inside your limits.",
  },
  {
    icon: ClipboardCheck,
    title: "Approval queue",
    description:
      "Every suggested price change waits for your okay before it goes live.",
  },
  {
    icon: CircleDollarSign,
    title: "Unpriced protection",
    description:
      "Cards without a market price are never listed at $0.00.",
  },
  {
    icon: Copy,
    title: "Duplicate cleanup",
    description:
      "Find duplicate SKUs and merge them without losing quantity or history.",
  },
  {
    icon: RotateCcw,
    title: "Safe CSV import",
    description:
      "Preview changes before import. Roll back a bad file in one click.",
  },
] as const;

export function VaultSpecShowcase() {
  return (
    <section
      id="vault"
      className="relative overflow-hidden border-t border-white/[0.08] bg-black py-28 sm:py-36"
    >
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <Reveal className="mx-auto max-w-3xl text-center">
          <p className="font-mono text-xs uppercase tracking-[0.22em] text-sky-400">
            02 / Pricing &amp; Cleanup
          </p>
          <h2 className="mt-4 bg-gradient-to-b from-white via-white to-zinc-400 bg-clip-text text-4xl font-semibold tracking-[-0.035em] text-transparent sm:text-6xl sm:leading-[1.04]">
            Set the rules. Then relax.
          </h2>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-zinc-400 sm:text-lg">
            Margin floors, price ceilings, and manual locks keep your prices
            safe. Cleanup tools keep your stock and history accurate.
          </p>
        </Reveal>

        <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {GUARDRAILS.map((item, index) => (
            <Reveal key={item.title} delay={index * 70} className="h-full">
              <article className="group flex h-full flex-col rounded-3xl border border-white/[0.09] bg-[#050608] p-6 transition-all duration-300 hover:-translate-y-1 hover:border-sky-400/35 hover:bg-[#080A0F]">
                <div className="flex items-start justify-between gap-3">
                  <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-white/[0.1] bg-white/[0.04] text-sky-300 transition-colors duration-300 group-hover:border-sky-400/30 group-hover:bg-sky-400/10">
                    <item.icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="font-mono text-[11px] tracking-widest text-zinc-600">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                </div>
                <h3 className="mt-5 text-lg font-semibold tracking-tight text-white">
                  {item.title}
                </h3>
                <p className="mt-2.5 text-sm leading-relaxed text-zinc-400">
                  {item.description}
                </p>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}
