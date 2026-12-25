import React, { useState } from "react";
import { Cpu, Server } from "lucide-react";
import {
  DEDICATED_IPV4_ADDON_INR,
  DEDICATED_IPV4_ADDON_USD,
  INFRA_PLANS,
  INFRA_REGIONS,
  type BillingCycle,
  type InfraRegionId,
  type InfraServerPlan,
} from "@/lib/infra-plans";
import { Real3DProcessorChip } from "@/components/ui/Real3DProcessorChip";
import { PurchasePolicyNotice } from "@/components/PurchasePolicyNotice";
import { InfraPriceCard } from "@/components/infra/InfraPriceCard";

export const XEON_GOLD_PLANS: InfraServerPlan[] = INFRA_PLANS.filter(
  (p) => p.processorTier === "xeon-gold",
);

export interface IntelXeonGoldPricingSectionProps {
  currency?: "INR" | "USD";
  billingCycle?: BillingCycle;
  selectedRegion?: InfraRegionId;
  forcedTier?: "vps" | "vds";
  onConfigurePlan?: (plan: InfraServerPlan) => void;
}

export function IntelXeonGoldPricingSection({
  currency = "INR",
  billingCycle = "monthly",
  selectedRegion = "sg-sin",
  forcedTier,
  onConfigurePlan,
}: IntelXeonGoldPricingSectionProps) {
  const [internalTab, setInternalTab] = useState<"vps" | "vds">("vps");
  const activeTab = forcedTier ?? internalTab;

  const visiblePlans = XEON_GOLD_PLANS.filter((p) => p.category === activeTab);
  const regionMeta =
    INFRA_REGIONS.find((r) => r.id === selectedRegion) ?? INFRA_REGIONS[0]!;

  return (
    <section
      id="xeon-gold-plans"
      aria-labelledby="xeon-gold-heading"
      className="relative scroll-mt-24 border-t border-white/10 bg-black px-4 py-14 text-[#F4F6FA] sm:px-6 sm:py-20"
    >
      <div className="relative mx-auto max-w-7xl">
        {/* Header with 3D Interactive WebGL Intel Xeon Gold Processor */}
        <div className="mb-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-8 space-y-4">
            <h2
              id="xeon-gold-heading"
              className="text-3xl font-extrabold tracking-tight text-[#F4F6FA] sm:text-4xl lg:text-5xl"
            >
              Intel Xeon Gold{" "}
              <span className="text-[#38BDF8]">
                {activeTab === "vds" ? "Dedicated VDS" : "Cloud VPS"}
              </span>
            </h2>

            <p className="text-sm leading-relaxed text-zinc-400 sm:text-base max-w-2xl">
              Built for <strong className="font-semibold text-white">high-memory game servers</strong> (SA-MP, Minecraft SMP, Terraria, Valheim, Palworld, FiveM dev &amp; multi-server communities) as well as <strong className="font-semibold text-white">databases, Docker stacks, web apps, and 24/7 business workloads</strong> — delivering maximum ECC memory per dollar on KVM hardware virtualization across{" "}
              <strong className="font-semibold text-white">Singapore, Mumbai, and Sydney</strong>.
            </p>

            {/* Tier Facts Strip */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#080808] px-3 py-1 font-mono text-zinc-200">
                {regionMeta.flag} {regionMeta.name} ({regionMeta.code})
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#080808] px-3 py-1 font-mono text-zinc-400">
                {activeTab === "vds"
                  ? "1 Dedicated IPv4 Included · Priority 1 Gbps Port"
                  : `IPv6 + NAT IPv4 · Dedicated IPv4 +₹${DEDICATED_IPV4_ADDON_INR} / $${DEDICATED_IPV4_ADDON_USD.toFixed(2)}/mo`}
              </span>
            </div>

            {!forcedTier && (
              <div
                role="tablist"
                aria-label="Intel Xeon Gold server isolation tier"
                className="inline-flex flex-wrap rounded-xl border border-white/15 bg-[#080808] p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "vps"}
                  onClick={() => setInternalTab("vps")}
                  className={`spx-infra-tab inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors duration-150 ${
                    activeTab === "vps"
                      ? "bg-[#0071C5] text-white font-bold"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <Server className="size-4" aria-hidden="true" />
                  <span>Cloud VPS</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "vds"}
                  onClick={() => setInternalTab("vds")}
                  className={`spx-infra-tab inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors duration-150 ${
                    activeTab === "vds"
                      ? "bg-[#0284C7] text-white font-bold"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <Cpu className="size-4" aria-hidden="true" />
                  <span>Dedicated VDS</span>
                </button>
              </div>
            )}
          </div>

          <div className="lg:col-span-4 flex flex-col items-center lg:items-end">
            <div className="relative w-full max-w-[260px] sm:max-w-[300px]">
              <Real3DProcessorChip
                variant="xeon"
                alt="Interactive 3D Intel Xeon Gold Enterprise Processor"
                size="md"
              />
            </div>
          </div>
        </div>

        {/* 4-Column Intel Xeon Gold Pricing Grid */}
        <div className="grid grid-cols-1 gap-5 pt-2 items-stretch sm:grid-cols-2 lg:grid-cols-4">
          {visiblePlans.map((plan) => (
            <InfraPriceCard
              key={plan.id}
              plan={plan}
              currency={currency}
              billingCycle={billingCycle}
              selectedRegion={selectedRegion}
              onConfigure={(p) => onConfigurePlan?.(p)}
            />
          ))}
        </div>

        <PurchasePolicyNotice className="mt-6 max-w-2xl mx-auto" />
      </div>
    </section>
  );
}
