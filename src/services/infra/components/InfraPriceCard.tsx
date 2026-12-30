import React from "react";
import { ArrowRight } from "lucide-react";
import { InteractiveXeonProcessor } from "@/components/ui/ProcessorChipPinIcons";
import { RegionCountryFlag } from "@/components/ui/RegionCountryFlag";
import {
  computePlanPrice,
  type BillingCycle,
  type InfraRegionId,
  type InfraServerPlan,
} from "@/services/infra/lib/infra-plans";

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
  selectedRegion,
  onConfigure,
}: InfraPriceCardProps) {
  const usdPrice = computePlanPrice(plan, "USD", billingCycle);
  const inrPrice = computePlanPrice(plan, "INR", billingCycle);
  const primaryPrice = currency === "USD" ? usdPrice : inrPrice;
  const secondaryPrice = currency === "USD" ? inrPrice : usdPrice;

  return (
    <article
      className="group relative flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#050505] p-4 sm:p-5 transition-colors duration-150 hover:border-white/20"
    >
      {/* Top Row: Series Label + Flag + Stock */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex shrink-0 items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-sky-400">
          <span>CORE COMPUTE</span>
          <RegionCountryFlag regionId={selectedRegion} className="w-4 h-3 rounded-[2px]" />
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-emerald-400">
          <span className="size-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
          <span>In Stock</span>
        </span>
      </div>

      {/* Hardware Header: Plan Title + Price + Interactive Real Intel Xeon Processor */}
      <div className="mt-4 flex items-start justify-between gap-3 min-w-0">
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-bold tracking-tight text-white truncate">
            {plan.name}
          </h3>
          <p className="mt-0.5 text-xs text-zinc-400 truncate">
            {plan.cpuAllocation} · {plan.dedicatedIpv4Included ? "1 Dedicated IPv4" : "IPv6 + NAT IPv4"}
          </p>

          {/* Dual-Currency Price */}
          <div className="mt-3.5 tabular-nums min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
              <span className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                {primaryPrice.formattedMonthly}
              </span>
              <span className="text-sm font-medium text-zinc-400">/mo</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <p className="font-mono text-xs text-zinc-500 truncate">
                {secondaryPrice.formattedMonthly}/mo
              </p>
              {primaryPrice.discountPct > 0 ? (
                <span className="font-mono text-[11px] font-semibold text-emerald-400 whitespace-nowrap">
                  Save {primaryPrice.discountPct}%
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <InteractiveXeonProcessor
          size="md"
          label={`${plan.name} Interactive 3D Core Compute Node`}
        />
      </div>

      {/* Clean 2x2 Spec Matrix */}
      <div className="mt-4 mb-5 grid grid-cols-2 gap-2">
        <div className="min-w-0 rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-2.5 sm:px-3 py-2.5">
          <span className="block font-mono text-[10px] uppercase tracking-wider text-zinc-500 truncate">
            {plan.isVds ? "DEDICATED" : "VCPU"}
          </span>
          <span className="mt-0.5 block font-mono text-xs sm:text-sm font-semibold text-white tabular-nums truncate">
            {plan.coresThreads}
          </span>
        </div>
        <div className="min-w-0 rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-2.5 sm:px-3 py-2.5">
          <span className="block font-mono text-[10px] uppercase tracking-wider text-zinc-500 truncate">
            MEMORY
          </span>
          <span className="mt-0.5 block font-mono text-xs sm:text-sm font-semibold text-white tabular-nums truncate">
            {plan.ram.replace(" (Unshared)", "")}
          </span>
        </div>
        <div className="min-w-0 rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-2.5 sm:px-3 py-2.5">
          <span className="block font-mono text-[10px] uppercase tracking-wider text-zinc-500 truncate">
            STORAGE
          </span>
          <span className="mt-0.5 block font-mono text-xs sm:text-sm font-semibold text-white tabular-nums truncate">
            {plan.storage}
          </span>
        </div>
        <div className="min-w-0 rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-2.5 sm:px-3 py-2.5">
          <span className="block font-mono text-[10px] uppercase tracking-wider text-zinc-500 truncate">
            TRANSFER
          </span>
          <span className="mt-0.5 block font-mono text-xs sm:text-sm font-semibold text-white tabular-nums truncate">
            {plan.transferTb} TB/mo
          </span>
        </div>
      </div>

      {/* Primary Action pinned to bottom */}
      <div className="mt-auto pt-1">
        <button
          type="button"
          onClick={() => onConfigure(plan)}
          className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#0071C5] hover:bg-[#0284C7] px-4 py-2.5 text-sm font-semibold text-white transition-colors duration-150"
        >
          <span className="truncate">Deploy {plan.name}</span>
          <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
        </button>
      </div>
    </article>
  );
}
