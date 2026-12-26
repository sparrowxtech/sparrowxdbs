import React from "react";
import { ArrowRight } from "lucide-react";
import {
  computePlanPrice,
  type BillingCycle,
  type InfraRegionId,
  type InfraServerPlan,
} from "@/lib/infra-plans";

export interface InfraPriceCardProps {
  plan: InfraServerPlan;
  currency: "INR" | "USD";
  billingCycle: BillingCycle;
  selectedRegion: InfraRegionId;
  onConfigure: (plan: InfraServerPlan) => void;
}

export function InfraPriceCard({
  plan,
  currency,
  billingCycle,
  onConfigure,
}: InfraPriceCardProps) {
  const usdPrice = computePlanPrice(plan, "USD", billingCycle);
  const inrPrice = computePlanPrice(plan, "INR", billingCycle);
  const primaryPrice = currency === "USD" ? usdPrice : inrPrice;
  const secondaryPrice = currency === "USD" ? inrPrice : usdPrice;
  const isXeon = plan.processorTier === "xeon-gold";

  return (
    <article
      className="group relative flex h-full flex-col rounded-xl border border-white/10 bg-[#050505] p-5 transition-colors duration-150 hover:border-white/25"
    >
      {/* Top Row: Series Tag + Stock */}
      <div className="flex items-center justify-between gap-2 whitespace-nowrap">
        <span
          className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${
            isXeon
              ? "border-sky-400/30 bg-sky-500/10 text-sky-300"
              : "border-red-500/30 bg-red-500/10 text-red-400"
          }`}
        >
          {isXeon ? "CORE COMPUTE" : "PERFORMANCE"}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-emerald-400">
          <span className="size-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
          <span>In Stock</span>
        </span>
      </div>

      {/* Plan Title & Allocation */}
      <div className="mt-4 min-w-0">
        <h3 className="text-lg font-bold tracking-tight text-white truncate">
          {plan.name}
        </h3>
        <p className="mt-0.5 text-xs text-zinc-400 truncate">
          {plan.cpuAllocation} · {plan.dedicatedIpv4Included ? "1 Dedicated IPv4" : "IPv6 + NAT IPv4"}
        </p>
      </div>

      {/* Dual-Currency Price */}
      <div className="mt-4 tabular-nums">
        <div className="flex items-baseline gap-1.5">
          <span className="text-3xl font-extrabold tracking-tight text-white">
            {primaryPrice.formattedMonthly}
          </span>
          <span className="text-sm font-medium text-zinc-400">/mo</span>
          {primaryPrice.discountPct > 0 ? (
            <span className="ml-auto font-mono text-[11px] font-semibold text-emerald-400 whitespace-nowrap">
              Save {primaryPrice.discountPct}%
            </span>
          ) : null}
        </div>
        <p className="mt-1 font-mono text-xs text-zinc-500 truncate">
          {secondaryPrice.formattedMonthly}/mo
        </p>
      </div>

      {/* Clean 2x2 Spec Matrix */}
      <div className="mt-4 mb-5 grid grid-cols-2 gap-2">
        <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-3 py-2.5">
          <span className="block font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            {plan.isVds ? "DEDICATED" : "VCPU"}
          </span>
          <span className="mt-0.5 block font-mono text-sm font-semibold text-white tabular-nums">
            {plan.coresThreads}
          </span>
        </div>
        <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-3 py-2.5">
          <span className="block font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            MEMORY
          </span>
          <span className="mt-0.5 block font-mono text-sm font-semibold text-white tabular-nums">
            {plan.ram.replace(" (Unshared)", "")}
          </span>
        </div>
        <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-3 py-2.5">
          <span className="block font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            STORAGE
          </span>
          <span className="mt-0.5 block font-mono text-sm font-semibold text-white tabular-nums">
            {plan.storage}
          </span>
        </div>
        <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-3 py-2.5">
          <span className="block font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            TRANSFER
          </span>
          <span className="mt-0.5 block font-mono text-sm font-semibold text-white tabular-nums">
            {plan.transferTb} TB/mo
          </span>
        </div>
      </div>

      {/* Primary Action pinned to bottom */}
      <div className="mt-auto pt-1">
        <button
          type="button"
          onClick={() => onConfigure(plan)}
          className={`inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition-colors duration-150 whitespace-nowrap ${
            isXeon
              ? "bg-[#0071C5] hover:bg-[#0284C7]"
              : "bg-[#DC2626] hover:bg-[#EF4444]"
          }`}
        >
          <span>Deploy {plan.name}</span>
          <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
        </button>
      </div>
    </article>
  );
}
