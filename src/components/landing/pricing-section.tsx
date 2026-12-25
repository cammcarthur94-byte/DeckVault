import Link from "next/link";
import { ArrowRight, Check, Sparkles } from "lucide-react";
import {
  ANNUAL_DISCOUNT_PERCENT,
  PLAN_DEFINITIONS,
  TEST_DRIVE_PACK,
  TOP_UP_PACKS,
  formatUsd,
} from "@/lib/billing/plans";
import {
  getPricingCardAction,
  shouldShowManageBilling,
  type PricingViewer,
} from "@/lib/billing/pricing-ui";
import { cn } from "@/lib/utils";

interface PricingSectionProps {
  isAuthenticated: boolean;
  currentPlanKey?: string | null;
  planStatus?: string | null;
}

export function PricingSection({
  isAuthenticated,
  currentPlanKey = null,
  planStatus = null,
}: PricingSectionProps) {
  const viewer: PricingViewer = { isAuthenticated, currentPlanKey, planStatus };

  return (
    <section
      id="pricing"
      className="relative overflow-hidden border-t border-white/[0.08] bg-black py-28 sm:py-36"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-72 max-w-4xl bg-[radial-gradient(ellipse_at_top,rgba(56,189,248,0.14),transparent_70%)]"
      />

      <div className="relative mx-auto max-w-7xl px-5 sm:px-8">
        <div className="mx-auto max-w-3xl text-center">
          <p className="font-mono text-xs uppercase tracking-[0.22em] text-sky-400">
            06 / Pricing
          </p>
          <h2 className="mt-4 bg-gradient-to-b from-white via-white to-zinc-400 bg-clip-text text-4xl font-semibold tracking-[-0.035em] text-transparent sm:text-6xl sm:leading-[1.04]">
            Plans that scale with your vault.
          </h2>
          <p className="mx-auto mt-5 max-w-xl text-base leading-relaxed text-zinc-400 sm:text-lg">
            Every plan includes all 12 TCGs and sports cards. Save{" "}
            {ANNUAL_DISCOUNT_PERCENT}% with annual billing. Every subscription
            starts with a 7-day trial that includes 50 high-accuracy scans.
          </p>
          {shouldShowManageBilling(viewer) && (
            <div className="mt-6 flex justify-center">
              <Link
                href="/settings?section=billing"
                className="inline-flex h-10 items-center justify-center rounded-full border border-white/15 bg-white/[0.04] px-5 text-sm font-normal text-zinc-200 transition-colors hover:border-white/30 hover:bg-white/[0.08] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
              >
                Manage Billing
              </Link>
            </div>
          )}
        </div>

        {/* Plan Cards */}
        <div className="mt-14 grid gap-5 lg:grid-cols-3">
          {PLAN_DEFINITIONS.map((plan) => {
            const action = getPricingCardAction(plan, viewer);
            return (
              <div
                key={plan.key}
                className={cn(
                  "relative flex min-w-0 flex-col rounded-3xl border bg-[#050608] p-7",
                  plan.popular
                    ? "border-sky-400/50 shadow-[0_0_0_1px_rgba(56,189,248,0.25),0_30px_80px_-30px_rgba(56,189,248,0.35)]"
                    : "border-white/[0.09]",
                  action.current && "border-sky-400/60"
                )}
              >
                {plan.popular && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-sky-400 px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-widest text-black">
                    Most Popular
                  </span>
                )}

                <div className="flex items-start justify-between gap-2">
                  <h3 className="min-w-0 break-words text-lg font-semibold tracking-tight text-white">
                    {plan.name}
                  </h3>
                  {action.current && (
                    <span className="shrink-0 rounded-full border border-sky-400/40 px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-sky-400">
                      Current
                    </span>
                  )}
                </div>
                <p className="mt-1.5 break-words text-sm leading-relaxed text-zinc-400">
                  {plan.tagline}
                </p>

                <div className="mt-6">
                  <p className="flex items-baseline gap-1.5">
                    <span className="text-4xl font-semibold tracking-tight text-white">
                      ${plan.monthlyPrice}
                    </span>
                    <span className="text-sm text-zinc-500">/mo</span>
                  </p>
                  <p className="mt-1.5 break-words text-xs text-zinc-400">
                    or{" "}
                    <span className="text-zinc-300">
                      ${plan.annualMonthlyPrice.toFixed(2)}/mo
                    </span>{" "}
                    billed annually ({formatUsd(plan.annualPrice)}/yr)
                  </p>
                </div>

                {action.disabled ? (
                  <span
                    aria-disabled="true"
                    className="mt-6 inline-flex h-11 items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-5 text-sm font-medium text-zinc-400"
                  >
                    <Check className="h-4 w-4 text-sky-400" />
                    {action.label}
                  </span>
                ) : (
                  <Link
                    href={action.href}
                    className={cn(
                      "mt-6 inline-flex h-11 items-center justify-center gap-2 rounded-full px-5 text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black",
                      plan.popular
                        ? "bg-white text-black hover:bg-zinc-200"
                        : "border border-white/15 bg-white/[0.04] text-white hover:border-white/30 hover:bg-white/[0.08]"
                    )}
                  >
                    {action.label}
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                )}

                <ul className="mt-7 space-y-2.5 border-t border-white/[0.07] pt-6">
                  {plan.features.map((feature) => (
                    <li
                      key={feature}
                      className="flex items-start gap-2.5 text-sm leading-relaxed text-zinc-400"
                    >
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                      <span className="min-w-0 break-words">{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>

        {/* Trial Callout Bar */}
        <div className="mt-10 grid gap-5 rounded-3xl border border-white/[0.09] bg-[#050608] p-7 md:grid-cols-[1.2fr_1fr]">
          <div className="min-w-0">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-sky-400">
              Try Before You Subscribe
            </p>
            <h3 className="mt-3 break-words text-2xl font-semibold tracking-tight text-white">
              Test your toughest cards first.
            </h3>
            <p className="mt-3 max-w-xl break-words text-sm leading-relaxed text-zinc-400">
              Every subscription starts with a 7-day trial (50 high-accuracy
              scans included) so you can test holos, vintage prints, and sports
              parallels before paying a dollar.
            </p>
          </div>
          <div className="flex min-w-0 flex-col justify-center gap-2 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-5">
            <div className="flex items-center gap-2 text-sm font-medium text-white">
              <Sparkles className="h-4 w-4 shrink-0 text-sky-400" />
              Prefer no recurring commitment?
            </div>
            <p className="break-words text-sm leading-relaxed text-zinc-400">
              Grab a ${TEST_DRIVE_PACK.price} Test Drive Pack — you get{" "}
              {TEST_DRIVE_PACK.scans} high-accuracy scans and full CSV export
              access for {TEST_DRIVE_PACK.durationDays} days. If you subscribe
              within {TEST_DRIVE_PACK.creditWindowDays} days, we credit the $
              {TEST_DRIVE_PACK.price} straight toward your first month.
            </p>
          </div>
        </div>

        {/* Top-Up Packs */}
        <div className="mt-10">
          <div className="max-w-2xl">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-sky-400">
              Top-Up Packs
            </p>
            <h3 className="mt-3 break-words text-2xl font-semibold tracking-tight text-white">
              Need extra scans for a big collection buy?
            </h3>
            <p className="mt-3 text-sm leading-relaxed text-zinc-400">
              Never upgrade your monthly plan just for one busy weekend. Add
              rollover scan packs to any paid plan whenever you need them.
            </p>
          </div>

          <div className="mt-7 overflow-hidden rounded-2xl border border-white/[0.09]">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-white/[0.03] font-mono text-[10px] uppercase tracking-widest text-zinc-500">
                    <th className="px-5 py-3.5 font-normal">Top-Up Pack</th>
                    <th className="px-5 py-3.5 font-normal">Price</th>
                    <th className="px-5 py-3.5 font-normal">Cost per 1,000 Scans</th>
                    <th className="px-5 py-3.5 font-normal">Rollover Policy</th>
                  </tr>
                </thead>
                <tbody>
                  {TOP_UP_PACKS.map((pack) => (
                    <tr key={pack.key} className="border-b border-white/[0.06] last:border-b-0">
                      <td className="px-5 py-4 font-medium text-white">{pack.name}</td>
                      <td className="px-5 py-4 tabular-nums text-zinc-300">
                        ${pack.price}
                      </td>
                      <td className="px-5 py-4 tabular-nums text-zinc-300">
                        ${pack.costPerThousand.toFixed(2)}
                      </td>
                      <td className="px-5 py-4 text-zinc-400">
                        {pack.rolloverPolicy}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
