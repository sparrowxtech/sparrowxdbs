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
import { SparrowxCoinIcon } from "@/components/SparrowxCoinVisuals";
import {
  IntelXeonChipPinIcon,
  HardwarePinGridWatermark,
} from "@/components/ui/ProcessorChipPinIcons";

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
            <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-[#0071C5]/40 bg-[#0071C5]/10 px-3.5 py-1 text-xs font-semibold text-[#38BDF8]">
              <Cpu className="size-3.5 text-[#38BDF8]" aria-hidden="true" />
              <span>Intel® Xeon® Gold · Budget Game Hosting &amp; Enterprise Core</span>
              <span className="text-white/30">·</span>
              <span className="text-sky-200">
                {activeTab === "vds" ? "1:1 Pinned Physical Cores" : "Fair-Share Burst vCPUs"}
              </span>
            </div>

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
              Built for <strong className="font-semibold text-white">budget-friendly game server hosting</strong> (SA-MP, Minecraft SMP, Terraria, Valheim, Palworld, FiveM dev &amp; multi-server communities) as well as <strong className="font-semibold text-white">databases, Docker stacks, web apps, and 24/7 business workloads</strong> — delivering maximum ECC memory per dollar on KVM hardware virtualization across our{" "}
              <strong className="font-semibold text-white">Singapore and Sydney, Australia</strong> APAC infrastructure nodes.
            </p>

            {/* Budget Game Hosting & Tier Facts Strip */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 font-mono text-emerald-300">
                Save 25–30% for RAM-Heavy Budget Game Hosting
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
                  <span>VPS (Fair-Share vCPU)</span>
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
                  <span>VDS (1:1 Pinned Cores)</span>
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
            <span className="mt-1 font-mono text-[10px] uppercase tracking-widest text-sky-300/70">
              Drag to inspect 3D Xeon Gold silicon
            </span>
          </div>
        </div>

        {/* 4-Column Intel Xeon Gold Pricing Grid */}
        <div className="grid grid-cols-1 gap-6 pt-2 sm:grid-cols-2 lg:grid-cols-4">
          {visiblePlans.map((plan) => {
            const isHighlighted = Boolean(plan.featured || plan.badge);
            const usdPrice = computePlanPrice(plan, "USD", billingCycle);
            const inrPrice = computePlanPrice(plan, "INR", billingCycle);
            const primaryPrice = currency === "USD" ? usdPrice : inrPrice;
            const secondaryPrice = currency === "USD" ? inrPrice : usdPrice;

            const whatsappHref = buildWhatsAppSupportUrl(
              `Hi SparrowX, I want to deploy ${plan.name} (${plan.cpuModel} · ${plan.coresThreads} · ${plan.ram} · ${plan.storage} · ${plan.transferLabel} · ${regionMeta.name} · ${usdPrice.formattedMonthly} / ${inrPrice.formattedMonthly}/mo · ${billingCycle}).`,
            );

            return (
              <article
                key={plan.id}
                className={`group relative flex flex-col justify-between rounded-2xl border bg-gradient-to-b from-[#0A111D]/95 via-[#060A12]/95 to-[#030509] p-5 sm:p-6 backdrop-blur-xl transition-all duration-200 ${
                  isHighlighted
                    ? "border-sky-400/60 shadow-[0_14px_45px_-12px_rgba(2,132,199,0.38)]"
                    : "border-white/[0.09] hover:border-sky-400/45 hover:shadow-[0_14px_40px_-14px_rgba(56,189,248,0.22)]"
                }`}
              >
                <HardwarePinGridWatermark accent="blue" />

                <div className="relative z-10 flex flex-col">
                  {/* Status & Tier Strip */}
                  <div className="mb-4 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-sky-400/25 bg-sky-400/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                      Xeon Gold
                    </span>
                    <div className="flex items-center gap-1.5">
                      {plan.badge && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#0071C5] px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-white shadow-sm shadow-sky-600/30">
                          <Sparkles className="size-2.5" aria-hidden="true" />
                          <span>{plan.badge}</span>
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                        <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        <span>In Stock</span>
                      </span>
                    </div>
                  </div>

                  {/* Real Intel Xeon Processor Hardware Icon & Plan Identity */}
                  <div className="flex items-center gap-3.5">
                    <IntelXeonChipPinIcon className="size-14" />
                    <div className="min-w-0">
                      <h3 className="text-xl font-extrabold tracking-tight text-white group-hover:text-sky-300 transition-colors">
                        {plan.name}
                      </h3>
                      <p className="mt-0.5 font-mono text-[11px] text-sky-300/85 truncate">
                        {plan.cpuAllocation}
                      </p>
                      <span className="mt-1 inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-zinc-300">
                        {plan.dedicatedIpv4Included ? "1 Dedicated IPv4 Incl." : "IPv6 + NAT IPv4"}
                      </span>
                    </div>
                  </div>

                  {/* Dual USD / INR Pricing Band */}
                  <div className="mt-5 pb-4 border-b border-white/[0.08] tabular-nums">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="flex items-baseline gap-1">
                        <span className="text-3xl font-extrabold tracking-tight text-white">
                          {primaryPrice.formattedMonthly}
                        </span>
                        <span className="text-xs font-medium text-zinc-400">/mo</span>
                      </div>
                      <span className="font-mono text-xs font-semibold text-sky-300/90">
                        {secondaryPrice.formattedMonthly}/mo
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] font-mono">
                      <span className="inline-flex items-center gap-1 text-[#C7D2FE]">
                        <SparrowxCoinIcon className="size-3.5" size={14} lowPriority />
                        <span>{inrPrice.unitMonthly.toLocaleString("en-IN")} Coins/mo · 1 Coin = ₹1</span>
                      </span>
                      {primaryPrice.discountPct > 0 ? (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                          Save {primaryPrice.discountPct}%
                        </span>
                      ) : (
                        <span className="text-zinc-500">SG &amp; SYD same price</span>
                      )}
                    </div>
                  </div>

                  {/* Best For Workload Tag */}
                  <div className="mt-3.5 rounded-xl border border-sky-400/15 bg-sky-500/[0.06] px-3 py-2">
                    <span className="block font-mono text-[9px] uppercase tracking-widest text-sky-300/80">
                      Best For
                    </span>
                    <p className="mt-0.5 text-xs font-medium text-zinc-200 leading-snug">
                      {plan.bestFor}
                    </p>
                  </div>

                  {/* Precision 2x2 Hardware Spec Matrix */}
                  <div className="mt-3.5 grid grid-cols-2 gap-2.5 text-xs">
                    <div className="rounded-xl border border-white/[0.06] bg-[#04070D]/90 px-3 py-2.5">
                      <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                        <Cpu className="size-3 text-sky-400" aria-hidden="true" />
                        <span>{plan.isVds ? "Dedicated" : "vCPU"}</span>
                      </span>
                      <span className="mt-1 block font-mono text-xs font-semibold text-white">
                        {plan.coresThreads}
                      </span>
                    </div>
                    <div className="rounded-xl border border-white/[0.06] bg-[#04070D]/90 px-3 py-2.5">
                      <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                        <Server className="size-3 text-sky-400" aria-hidden="true" />
                        <span>Memory</span>
                      </span>
                      <span className="mt-1 block font-mono text-xs font-semibold text-white">
                        {plan.ram.replace(" (Unshared)", "")}
                      </span>
                    </div>
                    <div className="rounded-xl border border-white/[0.06] bg-[#04070D]/90 px-3 py-2.5">
                      <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                        <HardDrive className="size-3 text-sky-400" aria-hidden="true" />
                        <span>Storage</span>
                      </span>
                      <span className="mt-1 block font-mono text-xs font-semibold text-white">
                        {plan.storage}
                      </span>
                    </div>
                    <div className="rounded-xl border border-white/[0.06] bg-[#04070D]/90 px-3 py-2.5">
                      <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                        <Network className="size-3 text-sky-400" aria-hidden="true" />
                        <span>Transfer</span>
                      </span>
                      <span className="mt-1 block font-mono text-xs font-semibold text-white">
                        {plan.transferTb} TB / mo
                      </span>
                    </div>
                  </div>

                  {/* Honest Guarantee Mini-List */}
                  <ul className="mt-3.5 space-y-1.5 text-[11px] text-zinc-300">
                    <li className="flex items-center gap-2">
                      <Check className="size-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                      <span>{plan.portSpeed} · Soft 10 Mbps cap</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="size-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                      <span>
                        {plan.dedicatedIpv4Included
                          ? "1 Dedicated IPv4 + /64 IPv6 included"
                          : "Dedicated IPv4 add-on ₹299 / $3.50"}
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="size-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                      <span>KVM Root SSH, Custom ISO &amp; L3/L4 DDoS</span>
                    </li>
                  </ul>
                </div>

                {/* Actions */}
                <div className="relative z-10 mt-5 space-y-2">
                  <button
                    type="button"
                    onClick={() => onConfigurePlan?.(plan)}
                    className={`inline-flex w-full min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition-all duration-150 ${
                      isHighlighted
                        ? "bg-gradient-to-r from-[#0071C5] to-[#0284C7] text-white hover:from-[#0284C7] hover:to-[#0EA5E9] shadow-[0_6px_22px_rgba(0,113,197,0.4)]"
                        : "border border-sky-400/35 bg-sky-400/12 text-white hover:bg-sky-400 hover:text-black"
                    }`}
                  >
                    <span>Deploy {plan.name}</span>
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </button>
                  <div className="grid grid-cols-2 gap-2">
                    <a
                      href={DISCORD_SUPPORT_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#5865F2]/35 bg-[#5865F2]/10 px-2.5 py-2 text-xs font-medium text-indigo-200 transition-colors hover:border-[#5865F2]/65 hover:bg-[#5865F2]/25 hover:text-white"
                    >
                      <DiscordLogo className="size-3.5 text-[#8B95FF]" />
                      <span>Discord</span>
                    </a>
                    <a
                      href={whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.02] px-2.5 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-300"
                    >
                      <MessageCircle className="size-3.5" aria-hidden="true" />
                      <span>WhatsApp</span>
                    </a>
                  </div>
                </div>
              </article>
            );
          })}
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
