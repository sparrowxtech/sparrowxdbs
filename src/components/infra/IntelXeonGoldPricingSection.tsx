import React, { useState } from "react";
import {
  ArrowRight,
  Check,
  Cpu,
  Database,
  Globe,
  HardDrive,
  MessageCircle,
  Network,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  computePlanPrice,
  DEDICATED_IPV4_ADDON_INR,
  DEDICATED_IPV4_ADDON_USD,
  INFRA_PLANS,
  INFRA_REGIONS,
  type BillingCycle,
  type InfraRegionId,
  type InfraServerPlan,
} from "@/lib/infra-plans";
import { buildWhatsAppSupportUrl, DISCORD_SUPPORT_URL } from "@/lib/whatsapp-support";
import { DiscordLogo } from "@/components/support/SupportChannelButtons";
import { Real3DProcessorChip } from "@/components/ui/Real3DProcessorChip";
import { PurchasePolicyNotice } from "@/components/PurchasePolicyNotice";
import { InfraPriceCard } from "@/components/infra/InfraPriceCard";

export const XEON_GOLD_PLANS: InfraServerPlan[] = INFRA_PLANS.filter(
  (p) => p.processorTier === "xeon-gold",
);

const XEON_GUARANTEES = [
  {
    id: "ecc",
    title: "High-RAM Budget Value",
    subtitle: "25–30% more ECC RAM per dollar for budget game servers, DBs & Docker",
    icon: Database,
  },
  {
    id: "soft-cap",
    title: "Soft-Cap Bandwidth",
    subtitle: "10 Mbps throttle after monthly quota — zero surprise overage bills",
    icon: Network,
  },
  {
    id: "ddos",
    title: "Always-On L3/L4 DDoS",
    subtitle: "Continuous volumetric game & app mitigation in Singapore & Sydney",
    icon: ShieldCheck,
  },
  {
    id: "parity",
    title: "Unified APAC Pricing",
    subtitle: "Exact same USD & INR pricing in Singapore & Sydney (0% surcharge)",
    icon: Globe,
  },
  {
    id: "refund",
    title: "7-Day Refund + Migration",
    subtitle: "First-time VPS refund window plus free initial data migration",
    icon: RefreshCw,
  },
] as const;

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
      className="relative scroll-mt-24 border-t border-[#0071C5]/30 bg-[#050811] px-4 py-14 text-[#F4F6FA] sm:px-6 sm:py-20"
    >
      {/* Subtle Intel Blue ambient glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_at_top,rgba(0,113,197,0.18),transparent_65%)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute right-0 top-24 size-96 rounded-full bg-[#0284C7]/[0.10] blur-3xl"
      />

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

            <p className="text-sm leading-relaxed text-[#F4F6FA]/80 sm:text-base max-w-2xl">
              Built for <strong className="font-semibold text-white">high-memory game servers</strong> (SA-MP, Minecraft SMP, Terraria, Valheim, Palworld, FiveM dev &amp; multi-server communities) as well as <strong className="font-semibold text-white">databases, Docker stacks, web apps, and 24/7 business workloads</strong> — delivering maximum ECC memory per dollar on KVM hardware virtualization across our{" "}
              <strong className="font-semibold text-white">Singapore and Sydney, Australia</strong> APAC infrastructure nodes.
            </p>

            {/* Tier Facts Strip */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 font-mono text-emerald-300">
                25–30% More ECC Memory Per Dollar
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/25 bg-sky-400/10 px-3 py-1 font-mono text-sky-200">
                {regionMeta.flag} {regionMeta.name} ({regionMeta.code}) · Unified APAC Price
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1 font-mono text-zinc-300">
                {activeTab === "vds"
                  ? "1 Dedicated IPv4 Included · Priority 1 Gbps Port"
                  : `IPv6 + NAT IPv4 · Dedicated IPv4 +₹${DEDICATED_IPV4_ADDON_INR} / $${DEDICATED_IPV4_ADDON_USD.toFixed(2)}/mo`}
              </span>
            </div>

            {/* Clean Tab Toggle when not controlled by parent */}
            {!forcedTier && (
              <div
                role="tablist"
                aria-label="Intel Xeon Gold server isolation tier"
                className="inline-flex flex-wrap rounded-2xl border border-[#0071C5]/40 bg-[#06101E]/90 p-1.5 backdrop-blur-md"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "vps"}
                  onClick={() => setInternalTab("vps")}
                  className={`spx-infra-tab inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
                    activeTab === "vps"
                      ? "bg-[#0071C5] text-white shadow-[0_0_24px_rgba(0,113,197,0.5)] font-bold"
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
                  className={`spx-infra-tab inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
                    activeTab === "vds"
                      ? "bg-[#0284C7] text-white shadow-[0_0_24px_rgba(2,132,199,0.5)] font-bold"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <Cpu className="size-4" aria-hidden="true" />
                  <span>Dedicated VDS</span>
                </button>
              </div>
            )}
          </div>

          {/* Right Column: Interactive 3D Floating Intel Xeon Processor (PRESERVED!) */}
          <div className="lg:col-span-4 flex flex-col items-center lg:items-end">
            <div className="relative w-full max-w-[280px] sm:max-w-[320px]">
              <div className="pointer-events-none absolute -inset-4 bg-gradient-to-r from-blue-600/20 via-sky-500/15 to-transparent blur-2xl rounded-3xl" />
              <Real3DProcessorChip
                variant="xeon"
                alt="Interactive 3D Intel Xeon Gold Enterprise Processor"
                size="md"
              />
            </div>
          </div>
        </div>

        {/* 4-Column Intel Xeon Gold Pricing Grid */}
        <div className="grid grid-cols-1 gap-6 gap-y-8 pt-4 items-stretch sm:grid-cols-2 lg:grid-cols-4">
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

        {/* 5-Column Included Features Bar */}
        <div className="mt-10 rounded-2xl border border-[#0071C5]/30 bg-[#08101C]/90 p-6 backdrop-blur-xl">
          <div className="mb-5 flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <div>
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-[#38BDF8]">
                Intel Xeon Gold Enterprise Standard
              </p>
              <h3 className="mt-1 text-lg font-bold text-[#F4F6FA]">
                Honest Resource Guarantees on Every Xeon Node
              </h3>
            </div>
            <span className="font-mono text-xs text-[#F4F6FA]/60">
              Singapore &amp; Sydney APAC Nodes · Zero Overage Traps
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {XEON_GUARANTEES.map((feat) => {
              const Icon = feat.icon;
              return (
                <div
                  key={feat.id}
                  className="flex flex-col items-start gap-3 rounded-xl border border-white/[0.08] bg-[#050811]/90 p-4 transition-colors hover:border-[#38BDF8]/45"
                >
                  <div className="flex size-10 items-center justify-center rounded-xl border border-[#38BDF8]/30 bg-gradient-to-br from-[#38BDF8]/15 via-[#08101C] to-[#0071C5]/20">
                    <Icon className="size-5 text-[#38BDF8]" aria-hidden="true" />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-[#F4F6FA]">
                      {feat.title}
                    </h4>
                    <p className="mt-0.5 text-xs leading-snug text-[#F4F6FA]/65">
                      {feat.subtitle}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
