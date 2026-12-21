import React, { useState } from "react";
import {
  ArrowRight,
  Check,
  Cpu,
  HardDrive,
  MessageCircle,
  Network,
  Server,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  computePlanPrice,
  INFRA_REGIONS,
  type BillingCycle,
  type InfraRegionId,
  type InfraServerPlan,
} from "@/lib/infra-plans";
import { buildWhatsAppSupportUrl, DISCORD_SUPPORT_URL } from "@/lib/whatsapp-support";
import { DiscordLogo } from "@/components/support/SupportChannelButtons";
import { SparrowxCoinIcon } from "@/components/SparrowxCoinVisuals";
import { HardwarePinGridWatermark } from "@/components/ui/ProcessorChipPinIcons";
import { Css3DMetallicProcessor } from "@/components/infra/Css3DMetallicProcessor";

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
  const [tilt, setTilt] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const usdPrice = computePlanPrice(plan, "USD", billingCycle);
  const inrPrice = computePlanPrice(plan, "INR", billingCycle);
  const primaryPrice = currency === "USD" ? usdPrice : inrPrice;
  const secondaryPrice = currency === "USD" ? inrPrice : usdPrice;
  const isXeon = plan.processorTier === "xeon-gold";
  const isHighlighted = Boolean(plan.featured || plan.badge);
  const regionMeta =
    INFRA_REGIONS.find((r) => r.id === selectedRegion) ?? INFRA_REGIONS[0]!;

  const whatsappHref = buildWhatsAppSupportUrl(
    `Hi SparrowX, I want to deploy ${plan.name} (${plan.cpuModel} · ${plan.coresThreads} · ${plan.ram} · ${plan.storage} · ${plan.transferLabel} · ${regionMeta.name} · ${usdPrice.formattedMonthly} / ${inrPrice.formattedMonthly}/mo · ${billingCycle}).`,
  );

  const handleMouseMove = (e: React.MouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({
      x: Number((-py * 20).toFixed(1)),
      y: Number((px * 22).toFixed(1)),
    });
  };

  const handleMouseLeave = () => {
    setTilt({ x: 0, y: 0 });
  };

  const networkLabel = plan.isVds ? "Priority 1 Gbps" : "1 Gbps Port";

  return (
    <article
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={`spx-infra-metal-card group relative flex h-full flex-col rounded-2xl p-5 sm:p-6 ${
        isXeon ? "spx-infra-metal-xeon" : "spx-infra-metal-ryzen"
      } ${isHighlighted ? "spx-infra-metal-featured" : ""}`}
    >
      {/* Floating centered badge on the top border (never shifts header rows) */}
      {plan.badge && (
        <span
          className={`absolute -top-3 left-1/2 z-20 -translate-x-1/2 inline-flex items-center gap-1 rounded-full border px-3 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white whitespace-nowrap shadow-lg ${
            isXeon
              ? "border-sky-300/60 bg-gradient-to-r from-[#0071C5] to-[#0284C7] shadow-sky-600/40"
              : "border-red-300/60 bg-gradient-to-r from-[#ED1C24] to-[#B91C1C] shadow-red-600/40"
          }`}
        >
          <Sparkles className="size-2.5 shrink-0" aria-hidden="true" />
          <span>{plan.badge}</span>
        </span>
      )}

      {/* Subtle diagonal metallic hover sheen */}
      <div className="spx-infra-metal-sheen pointer-events-none" aria-hidden="true" />
      <HardwarePinGridWatermark accent={isXeon ? "blue" : "red"} />

      <div className="relative z-10 flex flex-1 flex-col">
        {/* Strictly single-line top status & architecture strip */}
        <div className="mb-4 flex items-center justify-between gap-2 whitespace-nowrap">
          <span
            className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider whitespace-nowrap ${
              isXeon
                ? "border-sky-400/35 bg-sky-500/10 text-sky-300"
                : "border-red-500/35 bg-red-500/10 text-red-400"
            }`}
          >
            {isXeon ? "XEON GOLD" : "RYZEN 9 · 5.7 GHZ"}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 whitespace-nowrap">
            <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span>In Stock</span>
          </span>
        </div>

        {/* Pure CSS 3D Metallic Processor & Plan Identity */}
        <div className="flex items-center gap-3.5">
          <Css3DMetallicProcessor
            variant={isXeon ? "xeon" : "ryzen"}
            tiltX={tilt.x}
            tiltY={tilt.y}
          />
          <div className="min-w-0 flex-1">
            <h3
              className={`text-xl font-extrabold tracking-tight text-white transition-colors truncate ${
                isXeon ? "group-hover:text-sky-300" : "group-hover:text-red-400"
              }`}
            >
              {plan.name}
            </h3>
            <p
              className={`mt-0.5 font-mono text-[11px] truncate ${
                isXeon ? "text-sky-300/85" : "text-red-300/85"
              }`}
            >
              {plan.cpuAllocation}
            </p>
            <span className="mt-1 inline-flex items-center gap-1 rounded-md border border-blue-400/20 bg-[#0B1630]/80 px-2 py-0.5 font-mono text-[10px] text-slate-200 whitespace-nowrap">
              {plan.dedicatedIpv4Included ? "1 Dedicated IPv4 Incl." : "IPv6 + NAT IPv4"}
            </span>
          </div>
        </div>

        {/* Dual Currency Pricing Band */}
        <div className="mt-5 border-b border-white/[0.08] pb-4 tabular-nums">
          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1">
              <span className="text-3xl font-extrabold tracking-tight text-white">
                {primaryPrice.formattedMonthly}
              </span>
              <span className="text-xs font-medium text-zinc-400">/mo</span>
            </div>
            <span
              className={`font-mono text-xs font-semibold ${
                isXeon ? "text-sky-300/90" : "text-red-300/90"
              }`}
            >
              {secondaryPrice.formattedMonthly}/mo
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[11px]">
            <span className="inline-flex min-w-0 items-center gap-1 text-[#C7D2FE]">
              <SparrowxCoinIcon className="size-3.5 shrink-0" size={14} lowPriority />
              <span className="truncate">
                {inrPrice.unitMonthly.toLocaleString("en-IN")} Coins/mo · 1 Coin = ₹1
              </span>
            </span>
            {primaryPrice.discountPct > 0 ? (
              <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300 whitespace-nowrap">
                Save {primaryPrice.discountPct}%
              </span>
            ) : (
              <span className="shrink-0 text-zinc-400 whitespace-nowrap">SG &amp; SYD same price</span>
            )}
          </div>
        </div>

        {/* Prominent Dark-Blue Metallic 1 Gbps Network Highlight Bar */}
        <div className="spx-infra-netbar mt-3.5 flex items-center justify-between gap-2 rounded-xl px-3 py-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-sky-100 whitespace-nowrap">
            <span className="size-2 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)] animate-pulse" />
            <span>{networkLabel}</span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-md border border-blue-400/35 bg-blue-500/15 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-blue-200 whitespace-nowrap">
            <ShieldCheck className="size-2.5 shrink-0 text-cyan-300" aria-hidden="true" />
            <span>L3/L4 DDoS Shield</span>
          </span>
        </div>

        {/* Fixed min-height Best For box for horizontal alignment across 4-col rows */}
        <div
          className={`mt-3 min-h-[62px] rounded-xl border px-3 py-2 ${
            isXeon
              ? "border-sky-400/20 bg-[#0A152C]/80"
              : "border-red-500/25 bg-[#190D16]/75"
          }`}
        >
          <span
            className={`block font-mono text-[9px] uppercase tracking-widest ${
              isXeon ? "text-sky-300/85" : "text-red-300/85"
            }`}
          >
            Best For
          </span>
          <p className="mt-0.5 text-xs font-medium leading-snug text-zinc-200 line-clamp-2">
            {plan.bestFor}
          </p>
        </div>

        {/* Precision 2x2 Hardware Spec Matrix */}
        <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-xl border border-blue-300/[0.08] bg-[#040711]/90 px-3 py-2">
            <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">
              <Cpu
                className={`size-3 shrink-0 ${isXeon ? "text-sky-400" : "text-red-400"}`}
                aria-hidden="true"
              />
              <span>{plan.isVds ? "Dedicated" : "vCPU"}</span>
            </span>
            <span className="mt-1 block font-mono text-xs font-semibold text-white">
              {plan.coresThreads}
            </span>
          </div>
          <div className="rounded-xl border border-blue-300/[0.08] bg-[#040711]/90 px-3 py-2">
            <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">
              <Server
                className={`size-3 shrink-0 ${isXeon ? "text-sky-400" : "text-red-400"}`}
                aria-hidden="true"
              />
              <span>Memory</span>
            </span>
            <span className="mt-1 block font-mono text-xs font-semibold text-white">
              {plan.ram.replace(" (Unshared)", "")}
            </span>
          </div>
          <div className="rounded-xl border border-blue-300/[0.08] bg-[#040711]/90 px-3 py-2">
            <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">
              <HardDrive
                className={`size-3 shrink-0 ${isXeon ? "text-sky-400" : "text-red-400"}`}
                aria-hidden="true"
              />
              <span>Storage</span>
            </span>
            <span className="mt-1 block font-mono text-xs font-semibold text-white">
              {plan.storage}
            </span>
          </div>
          <div className="rounded-xl border border-blue-300/[0.08] bg-[#040711]/90 px-3 py-2">
            <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">
              <Network
                className={`size-3 shrink-0 ${isXeon ? "text-sky-400" : "text-red-400"}`}
                aria-hidden="true"
              />
              <span>Transfer</span>
            </span>
            <span className="mt-1 block font-mono text-xs font-semibold text-white">
              {plan.transferTb} TB / mo
            </span>
          </div>
        </div>

        {/* Honest Resource Checklist */}
        <ul className="mt-3 mb-5 space-y-1.5 text-[11px] text-zinc-300">
          <li className="flex items-center gap-2">
            <Check
              className={`size-3.5 shrink-0 ${isXeon ? "text-sky-400" : "text-red-400"}`}
              aria-hidden="true"
            />
            <span>{plan.portSpeed} · Soft 10 Mbps cap</span>
          </li>
          <li className="flex items-center gap-2">
            <Check
              className={`size-3.5 shrink-0 ${isXeon ? "text-sky-400" : "text-red-400"}`}
              aria-hidden="true"
            />
            <span>
              {plan.dedicatedIpv4Included
                ? "1 Dedicated IPv4 + /64 IPv6 included"
                : "Dedicated IPv4 add-on ₹299 / $3.50"}
            </span>
          </li>
          <li className="flex items-center gap-2">
            <Check
              className={`size-3.5 shrink-0 ${isXeon ? "text-sky-400" : "text-red-400"}`}
              aria-hidden="true"
            />
            <span>KVM Root SSH, Custom ISO &amp; L3/L4 DDoS</span>
          </li>
        </ul>

        {/* Actions pinned to card bottom for exact row alignment */}
        <div className="mt-auto space-y-2 pt-1">
          <button
            type="button"
            onClick={() => onConfigure(plan)}
            className={`inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold text-white transition-all duration-150 ${
              isXeon
                ? isHighlighted
                  ? "bg-gradient-to-r from-[#0071C5] to-[#0284C7] hover:from-[#0284C7] hover:to-[#0EA5E9] shadow-[0_6px_22px_rgba(0,113,197,0.45)]"
                  : "border border-sky-400/40 bg-gradient-to-r from-[#0A2548] to-[#005BA1] hover:from-[#0071C5] hover:to-[#0EA5E9] shadow-[0_4px_16px_rgba(2,132,199,0.28)]"
                : isHighlighted
                  ? "bg-gradient-to-r from-[#ED1C24] to-[#B91C1C] hover:from-red-500 hover:to-red-700 shadow-[0_6px_22px_rgba(237,28,36,0.42)]"
                  : "border border-red-500/40 bg-gradient-to-r from-[#450A13] to-[#B91C1C] hover:from-[#ED1C24] hover:to-red-700 shadow-[0_4px_16px_rgba(237,28,36,0.25)]"
            }`}
          >
            <span>Deploy {plan.name}</span>
            <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
          </button>
          <div className="grid grid-cols-2 gap-2">
            <a
              href={DISCORD_SUPPORT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#5865F2]/35 bg-[#5865F2]/10 px-2.5 py-2 text-xs font-medium text-indigo-200 transition-colors hover:border-[#5865F2]/65 hover:bg-[#5865F2]/25 hover:text-white"
            >
              <DiscordLogo className="size-3.5 shrink-0 text-[#8B95FF]" />
              <span>Discord</span>
            </a>
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.03] px-2.5 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-300"
            >
              <MessageCircle className="size-3.5 shrink-0" aria-hidden="true" />
              <span>WhatsApp</span>
            </a>
          </div>
        </div>
      </div>
    </article>
  );
}
